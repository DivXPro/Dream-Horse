import type { WorkspaceId } from '../schema.js'
import type { WorkspaceSession } from '../workspace.js'

/**
 * Transport contract for the collaboration boundary. The first release only
 * implements the local transport; a future `WebSocketTransport` transmits Loro
 * updates and ephemeral presence without interpreting screenplay semantics.
 */
export interface ScriptSyncTransport {
  connect(workspaceId: WorkspaceId): Promise<void>
  sendUpdate(update: Uint8Array): void
  onUpdate(listener: (update: Uint8Array) => void): () => void
  disconnect(): void
}

/**
 * Default transport for the Web-only, offline-first release: it never opens a
 * network connection and never sends anything.
 */
export class LocalOnlyTransport implements ScriptSyncTransport {
  private listeners = new Set<(update: Uint8Array) => void>()

  async connect(_workspaceId: WorkspaceId): Promise<void> {
    // Deliberately no network connection.
  }

  sendUpdate(_update: Uint8Array): void {
    // Local only: nothing is sent anywhere.
  }

  onUpdate(listener: (update: Uint8Array) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  disconnect(): void {
    this.listeners.clear()
  }
}

/**
 * In-memory update bus for demonstrations and simulations. It queues local
 * updates from attached sessions and can deliver them in reverse order or
 * duplicated, proving that CRDT convergence is order- and duplicate-insensitive.
 */
export class InMemoryUpdateBus {
  private sessions = new Set<WorkspaceSession>()
  private queued: { target: WorkspaceSession; update: Uint8Array }[] = []
  private unsubscribes = new Map<WorkspaceSession, () => void>()

  attach(session: WorkspaceSession): void {
    this.sessions.add(session)
    const unsubscribe = session.subscribeLocalUpdates((bytes) => {
      this.queued.push({ target: session, update: bytes })
    })
    this.unsubscribes.set(session, unsubscribe)
  }

  detach(session: WorkspaceSession): void {
    this.unsubscribes.get(session)?.()
    this.unsubscribes.delete(session)
    this.sessions.delete(session)
  }

  flush(options?: { order?: 'forward' | 'reverse'; duplicate?: boolean }): void {
    const order = options?.order ?? 'forward'
    const duplicate = options?.duplicate ?? false
    const pending = this.queued
    this.queued = []
    const list = order === 'reverse' ? [...pending].reverse() : pending
    const deliveries = duplicate ? list.flatMap((entry) => [entry, entry]) : list
    for (const { target, update } of deliveries) {
      for (const session of this.sessions) {
        if (session === target) continue
        session.importUpdate(update)
      }
    }
  }
}
