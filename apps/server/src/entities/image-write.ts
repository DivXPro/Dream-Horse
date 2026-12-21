import type { Db } from '../db/index.js'

const pendingWrites = new WeakMap<Db, Map<string, Promise<void>>>()

/** Keep changes to one card and its saved versions together across local request handlers and workers. */
export async function withEntityImageWrite<T>(
  db: Db, dramaId: string, kind: 'character' | 'set' | 'prop', entityId: string, write: () => Promise<T>,
): Promise<T> {
  let queue = pendingWrites.get(db)
  if (!queue) {
    queue = new Map()
    pendingWrites.set(db, queue)
  }
  const key = JSON.stringify([dramaId, kind, entityId])
  const previous = queue.get(key)
  let release!: () => void
  const current = new Promise<void>(resolve => { release = resolve })
  queue.set(key, current)
  try {
    await previous
    return await write()
  } finally {
    release()
    if (queue.get(key) === current) queue.delete(key)
  }
}
