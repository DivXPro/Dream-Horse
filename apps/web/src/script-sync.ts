import type { DramaSession, DramaStore, PersistenceHandle, PersistenceStatus, UpdateRow } from '@dreamloom/script-core'

const FLUSH_DEBOUNCE_MS = 500

export function attachScriptSync(
  session: DramaSession,
  store: Pick<DramaStore, 'appendUpdates' | 'readUpdates'>,
  lastSequence: number,
  onImport: () => void,
  recoveryUpdate?: Uint8Array,
): PersistenceHandle & { pull(): Promise<void> } {
  const dramaId = session.dramaId
  const pending: UpdateRow[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let flushChain = Promise.resolve()
  let pullChain = Promise.resolve()
  let status: PersistenceStatus = { state: 'idle' }
  let disposed = false

  function flush(): Promise<void> {
    clearTimeout(timer)
    timer = undefined
    flushChain = flushChain.then(async () => {
      const batch = pending.slice()
      if (batch.length === 0) return
      try {
        await store.appendUpdates(dramaId, batch)
        pending.splice(0, batch.length)
        status = { state: 'idle' }
      } catch {
        status = { state: 'error', code: 'WRITE_FAILED' }
      }
    })
    return flushChain
  }

  function enqueue(bytes: Uint8Array): void {
    pending.push({ dramaId, sequence: 0, bytes, createdAt: Date.now() })
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), FLUSH_DEBOUNCE_MS)
  }

  if (recoveryUpdate) enqueue(recoveryUpdate)
  const unsubscribe = session.subscribeLocalUpdates(enqueue)

  return {
    flush,
    getStatus: () => status,
    pull() {
      const next = pullChain.then(async () => {
        if (disposed) return
        const updates = await store.readUpdates(dramaId, lastSequence)
        const last = updates.at(-1)
        if (disposed || !last) return
        session.importBatch(updates.map(({ bytes }) => bytes))
        lastSequence = last.sequence
        onImport()
      })
      pullChain = next.catch(() => {})
      return next
    },
    dispose() {
      if (disposed) return
      disposed = true
      unsubscribe()
      void flush()
    },
  }
}
