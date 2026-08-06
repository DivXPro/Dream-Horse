/**
 * Collaboration lease types consumed by the React UI. The canonical
 * definitions live in `@dreamloom/screenplay-core` (the sync boundary); these
 * re-export them so the UI surface stays in sync with the core policy.
 */
export type { LockScope, UserId, WriteLease } from '@dreamloom/screenplay-core'
