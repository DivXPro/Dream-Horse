import type { UIMessage } from 'ai'
import { isDeepStrictEqual } from 'node:util'

export function createSteerInbox() {
  let closed = false
  type Entry = { message: UIMessage; finish: (accepted: boolean) => void }
  let entries: Entry[] = []
  const outstanding = new Set<Entry>()
  const submissions = new Map<string, { message: UIMessage; result: Promise<boolean> }>()

  function take() {
    const pending = entries
    entries = []
    return pending
  }

  return {
    enqueue(message: UIMessage) {
      if (closed) return false
      entries.push({ message, finish: () => {} })
      return true
    },
    drain() {
      return take().map(({ message }) => message)
    },
    submit(message: UIMessage) {
      const existing = submissions.get(message.id)
      if (existing) return isDeepStrictEqual(existing.message, message) ? existing.result : Promise.resolve(false)
      if (closed) return Promise.resolve(false)
      const result = new Promise<boolean>((resolve) => {
        const entry: Entry = {
          message,
          finish: (accepted) => {
            outstanding.delete(entry)
            resolve(accepted)
          },
        }
        outstanding.add(entry)
        entries.push(entry)
      })
      submissions.set(message.id, { message, result })
      return result
    },
    take,
    close() {
      closed = true
      entries = []
      for (const entry of outstanding) entry.finish(false)
    },
    closeIfEmpty() {
      if (entries.length > 0) return false
      closed = true
      return true
    },
  }
}
