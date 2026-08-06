import type { BlockId, EntityId, EpisodeId, SceneId, WorkspaceId } from '../schema.js'
import { createId } from '../schema.js'
import { WorkspaceSession } from '../workspace.js'

/**
 * Write-lease scopes. The first collaboration policy uses exclusive scene
 * leases; the scope union already allows narrowing to block-level leases later
 * without any document migration.
 */
export type LockScope =
  | { kind: 'episode'; id: EpisodeId }
  | { kind: 'scene'; id: SceneId }
  | { kind: 'block'; id: BlockId }
  | { kind: 'entity'; id: EntityId }

export type UserId = string

export type WriteLease = {
  scope: LockScope
  holderId: UserId
  leaseId: string
  expiresAt: number
}

export type AcquireResult = { ok: true; lease: WriteLease } | { ok: false; reason: 'CONFLICT' }

function scopeKey(scope: LockScope): string {
  return `${scope.kind}:${scope.id}`
}

/**
 * In-memory lease simulator. The real service will issue leases; this
 * simulator exists so the collaboration policy can be demonstrated and tested
 * without a collaboration backend.
 */
export class LeaseManager {
  private held = new Map<string, WriteLease>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  acquire(scope: LockScope, holderId: UserId, ttlMs: number): AcquireResult {
    if (this.findConflict(scope, holderId)) {
      return { ok: false, reason: 'CONFLICT' }
    }
    const lease: WriteLease = {
      scope,
      holderId,
      leaseId: createId('lease'),
      expiresAt: this.now() + ttlMs,
    }
    this.held.set(scopeKey(scope), lease)
    return { ok: true, lease }
  }

  release(scope: LockScope, holderId: UserId): void {
    const lease = this.held.get(scopeKey(scope))
    if (lease && lease.holderId === holderId) {
      this.held.delete(scopeKey(scope))
    }
  }

  isHeldBy(holderId: UserId, scope: LockScope): boolean {
    const lease = this.held.get(scopeKey(scope))
    return Boolean(lease && lease.holderId === holderId && lease.expiresAt > this.now())
  }

  get(scope: LockScope): WriteLease | undefined {
    const lease = this.held.get(scopeKey(scope))
    if (lease && lease.expiresAt <= this.now()) {
      this.held.delete(scopeKey(scope))
      return undefined
    }
    return lease
  }

  /** Reject an equal or enclosing currently leased scope owned by a different user. */
  private findConflict(scope: LockScope, holderId: UserId): WriteLease | undefined {
    for (const lease of this.held.values()) {
      if (lease.expiresAt <= this.now()) continue
      if (lease.holderId === holderId) continue
      if (scopesOverlap(scope, lease.scope)) return lease
    }
    return undefined
  }
}

/**
 * Two scopes conflict when they are equal or one encloses the other. With flat
 * IDs this is equality; the structure exists so episode/entity-level scopes can
 * enclose child scopes later without changing the policy shape.
 */
function scopesOverlap(a: LockScope, b: LockScope): boolean {
  if (a.kind !== b.kind) return false
  return a.id === b.id
}

/**
 * Moving a block requires exclusive leases on both the source and destination
 * scenes (and, in the future, the enclosing episode).
 */
export function assertCanMoveBlock(
  leases: LeaseManager,
  holderId: UserId,
  from: Extract<LockScope, { kind: 'scene' }>,
  to: Extract<LockScope, { kind: 'scene' }>,
): boolean {
  return leases.isHeldBy(holderId, from) && leases.isHeldBy(holderId, to)
}

/**
 * Copy a session's rejected local updates into a named, local-only recovery
 * workspace and return it. The shared replica must never silently merge those
 * updates.
 */
export function createRecoveryDraft(session: WorkspaceSession, name: string): WorkspaceSession {
  const draft = new WorkspaceSession(undefined, name as WorkspaceId)
  draft.importUpdate(session.exportUpdate())
  return draft
}
