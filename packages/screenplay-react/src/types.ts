/**
 * Collaboration lease types consumed by the React UI. The canonical
 * definitions live in `@dreamloom/screenplay-core/sync` (Task 9); these mirror
 * them so the UI compiles before the sync boundary lands, and are replaced by
 * the core types in Task 9.
 */

export type LockScope =
  | { kind: 'episode'; id: string }
  | { kind: 'scene'; id: string }
  | { kind: 'block'; id: string }
  | { kind: 'entity'; id: string }

export type WriteLease = {
  scope: LockScope
  holderId: string
  leaseId: string
  expiresAt: number
}
