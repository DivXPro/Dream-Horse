import { createHash } from 'node:crypto'
import type { CharacterLookAssetRole } from '../db/schema.js'

export type LookAssetLike = {
  assetId: string
  role: CharacterLookAssetRole
  sortOrder: number
}

/**
 * Deterministic JSON: object keys sorted recursively, so a fingerprint never
 * depends on property insertion order.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
  return `{${entries.join(',')}}`
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/**
 * Identity image + look images, in registration order. Only visual inputs are
 * included: names, bios, occupations and voices must not invalidate a subject.
 */
export function computeSourceRevision(input: {
  frontalAssetId: string
  referAssetIds: string[]
}): string {
  return sha256Hex(
    canonicalJson({
      frontalAssetId: input.frontalAssetId,
      referAssetIds: input.referAssetIds,
    }),
  )
}

/**
 * Invertible only in the sense that the credential is hashed first; the result
 * identifies a key/region combination without persisting the secret.
 */
export function computeProviderConfigHash(input: {
  providerId: string
  baseUrl: string
  credential: string
}): string {
  return sha256Hex(
    canonicalJson({
      providerId: input.providerId,
      baseUrl: input.baseUrl.replace(/\/+$/, ''),
      credential: sha256Hex(input.credential),
    }),
  )
}

export type SubjectImageSelection =
  | { ok: true; frontalAssetId: string; referAssetIds: string[] }
  | { ok: false; reason: 'no_images' | 'needs_two_images' }

/**
 * Kling subject creation uses exactly two visual sources: the character
 * portrait as the frontal image and the three-view sheet as the single refer
 * image. Legacy styling/frontal look assets are intentionally ignored.
 */
export function selectSubjectImages(input: {
  avatarAssetId?: string | null
  lookAssets: LookAssetLike[]
}): SubjectImageSelection {
  const ordered = [...input.lookAssets].sort((a, b) => a.sortOrder - b.sortOrder)
  const threeViewAssetId = ordered.find((asset) => asset.role === 'three_view')?.assetId
  const avatarAssetId = input.avatarAssetId ?? undefined
  if (!avatarAssetId && !threeViewAssetId) return { ok: false, reason: 'no_images' }
  if (!avatarAssetId || !threeViewAssetId || avatarAssetId === threeViewAssetId) {
    return { ok: false, reason: 'needs_two_images' }
  }
  return { ok: true, frontalAssetId: avatarAssetId, referAssetIds: [threeViewAssetId] }
}
