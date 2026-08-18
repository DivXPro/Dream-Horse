import type { WriteLease } from '../types.js'

/**
 * Compute whether the current user may write from a passed lease.
 *
 * - `undefined` lease: local-first single-user mode, always editable.
 * - `null` lease: the scene is unleased, so it is read-only.
 * - a lease that has expired: read-only until renewed.
 */
export function useWriteLease(lease: WriteLease | null | undefined, now?: number): boolean {
  if (lease === undefined) return true
  if (lease === null) return false
  return (now ?? Date.now()) < lease.expiresAt
}
