import {
  artStyleDisplayName, artStylePrompt, BUILT_IN_ART_STYLES, DramaSnapshotInvalidError, findArtStyle,
  type ArtStyle, type ArtStyleInput, type ArtStylePatch, type DramaContentLanguage,
} from '@dreamloom/script-core'
import { and, asc, eq } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import type { Db } from './db/index.js'
import { artStyles, dramas } from './db/schema.js'
import { readDramaSession } from './storage/script.js'

const CATALOG_SCOPE = 'global'
const builtInOrder = new Map(BUILT_IN_ART_STYLES.map(({ id }, index) => [id, index]))

function catalogScope(userId: string) {
  return and(eq(artStyles.dramaId, CATALOG_SCOPE), eq(artStyles.userId, userId))
}

function serializeStyle(row: typeof artStyles.$inferSelect): ArtStyle {
  const { id, name, description, film, imagePrompt, videoPrompt, referenceImage, archived } = row
  return { id, name, description, film, imagePrompt, videoPrompt, referenceImage, archived }
}

export async function listArtStyles(db: Db, userId: string): Promise<ArtStyle[]> {
  const read = () => db.select().from(artStyles).where(catalogScope(userId))
    .orderBy(asc(artStyles.createdAt), asc(artStyles.id))
  let rows = await read()
  const existing = new Set(rows.map(({ id }) => id))
  const missing = BUILT_IN_ART_STYLES.filter(({ id }) => !existing.has(id))
  if (missing.length > 0) {
    await db.insert(artStyles).values(missing.map((style) => ({
      ...style, dramaId: CATALOG_SCOPE, userId, createdAt: Date.now(),
    }))).onConflictDoNothing({ target: [artStyles.dramaId, artStyles.userId, artStyles.id] })
    rows = await read()
  }
  return rows.map(serializeStyle).sort((left, right) =>
    (builtInOrder.get(left.id) ?? Infinity) - (builtInOrder.get(right.id) ?? Infinity),
  )
}

export async function listDramaArtStyles(db: Db, dramaId: string): Promise<ArtStyle[]> {
  const [owner] = await db.select({ userId: dramas.userId }).from(dramas).where(eq(dramas.id, dramaId))
  return owner ? await listArtStyles(db, owner.userId) : []
}

export async function createArtStyle(db: Db, userId: string, input: ArtStyleInput): Promise<ArtStyle> {
  const style = { ...input, id: `style-${randomUUID()}`, archived: false }
  await db.insert(artStyles).values({ ...style, userId, dramaId: CATALOG_SCOPE, createdAt: Date.now() })
  return style
}

export async function updateArtStyle(db: Db, userId: string, id: string, patch: ArtStylePatch) {
  await listArtStyles(db, userId)
  const [row] = await db.update(artStyles).set(patch)
    .where(and(catalogScope(userId), eq(artStyles.id, id))).returning()
  return row && serializeStyle(row)
}

export type ResolvedArtStyle = { value: string; name: string; prompt?: string }

export async function resolveGenerationArtStyle(
  db: Db,
  dramaId: string,
  medium: 'image' | 'video',
  options: {
    value?: string | undefined
    rollId?: string | undefined
    productionShotId?: string | undefined
    language?: DramaContentLanguage | undefined
  },
): Promise<ResolvedArtStyle | undefined> {
  let value = options.value
  if (value === undefined) {
    try {
      const session = await readDramaSession(db, dramaId)
      const rollId = options.rollId ?? (options.productionShotId
        ? session.getProductionShot(options.productionShotId)?.rollId
        : undefined)
      const roll = rollId ? session.getProductionRoll(rollId) : undefined
      value = roll?.artStyle ?? session.getProductionSettings().artStyle
    } catch (error) {
      if (!(error instanceof DramaSnapshotInvalidError)) throw error
    }
  }
  if (!value) return undefined
  const style = findArtStyle(await listDramaArtStyles(db, dramaId), value)
  if (!style) return { value, name: value }
  const language = options.language ?? 'zh-CN'
  return {
    value,
    name: artStyleDisplayName(style, language),
    prompt: artStylePrompt(style, medium, language),
  }
}
