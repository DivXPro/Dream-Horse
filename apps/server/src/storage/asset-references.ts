import { asc } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { dramas, dramaSnapshot, dramaUpdates } from '../db/schema.js'
import { readDramaSession, withDramaScriptLock } from './script.js'

function collectReferences(value: unknown, references: Set<string>, field: string): void {
  if (Array.isArray(value)) {
    for (const item of value) collectReferences(item, references, field)
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) collectReferences(child, references, key)
    return
  }
  if (typeof value !== 'string' || !/(?:assetIds?|imageRef)$/i.test(field)) return
  references.add(value)
  const scoped = /^drama-asset:[^/]+\/([^/]+)$/.exec(value)
  if (scoped) {
    try {
      references.add(decodeURIComponent(scoped[1]!))
    } catch {
      // The web client treats a malformed scoped reference as a local ID.
    }
  }
}

export async function withDocumentReferences(db: Db, operation: (references: Set<string>) => Promise<void>) {
  // Interactive projects can point directly into another drama. Lock in a stable order through row deletion.
  const projects = await db.select({ id: dramas.id }).from(dramas).orderBy(asc(dramas.id))
  async function visit(index: number): Promise<void> {
    const project = projects[index]
    if (project) return withDramaScriptLock(project.id, () => visit(index + 1))

    const documents = await db.select({ id: dramaSnapshot.dramaId }).from(dramaSnapshot)
      .union(db.select({ id: dramaUpdates.dramaId }).from(dramaUpdates))
    const references = new Set<string>()
    for (const { id } of documents) {
      const session = await readDramaSession(db, id)
      if (session.hasPendingUpdates || session.restoreWarnings.some(({ code }) => code === 'INVALID_UPDATE')) {
        throw new Error('Incomplete drama updates')
      }
      collectReferences(session.exportSnapshot(), references, '')
    }
    await operation(references)
  }
  await visit(0)
}
