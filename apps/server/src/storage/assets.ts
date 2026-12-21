import { createHash } from 'node:crypto'
import { imageSize } from 'image-size'
import { eq } from 'drizzle-orm'
import { serialByKey } from '@dreamloom/agent-runtime/serial-by-key'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { assets } from '../db/schema.js'
import type { ObjectStorage } from './types.js'

const withAssetObject = serialByKey()

export const ASSET_TYPES = assets.type.enumValues
export type AssetType = (typeof ASSET_TYPES)[number]
/** Seedance 2.5 accepts up to 15 MB per reference audio. */
export const REFERENCE_AUDIO_MAX_BYTES = 15 * 1024 * 1024
export const PRODUCTION_VIDEO_MAX_BYTES = 100 * 1024 * 1024

export function isAssetType(value: unknown): value is AssetType {
  return typeof value === 'string' && (ASSET_TYPES as readonly string[]).includes(value)
}

export function cameraExportDimensions(kind: 'image' | 'video', mimeType: string, data: Buffer) {
  if (kind === 'image') {
    if (mimeType !== 'image/png') return null
    try {
      const { type, width, height } = imageSize(data)
      return type === 'png' && width > 0 && height > 0 ? { width, height } : null
    } catch {
      return null
    }
  }
  const webm = mimeType === 'video/webm' && data.length >= 4 && data.readUInt32BE() === 0x1a45dfa3
  const mp4 = mimeType === 'video/mp4' && data.length >= 12 && data.toString('latin1', 4, 8) === 'ftyp'
  return webm || mp4 ? { width: null, height: null } : null
}

/**
 * Store one image under a fresh asset id and record its row. The object key is
 * the asset id itself. Shared by the upload route and the image-generation
 * finalizer so both paths mine dimensions and write row+object identically.
 */
export async function storeAsset(
  deps: { db: Db; storage: ObjectStorage },
  input: { dramaId: string; type: AssetType; buffer: Buffer; mimeType: string; assetId?: string; sourceVideoAssetId?: string },
): Promise<{ assetId: string; width: number | null; height: number | null }> {
  const { db, storage } = deps
  const { dramaId, type, buffer, mimeType } = input
  const assetId = input.assetId ?? createId('asset')

  let width: number | null = null
  let height: number | null = null
  try {
    const size = imageSize(new Uint8Array(buffer))
    width = size.width ?? null
    height = size.height ?? null
  } catch {
    // Not a decodable image; store without dimensions.
  }

  await withAssetObject(assetId, async () => {
    await storage.put(assetId, buffer, mimeType)
    const insert = db.insert(assets).values({
      id: assetId,
      dramaId,
      type,
      mimeType,
      width,
      height,
      sourceVideoAssetId: input.sourceVideoAssetId,
      createdAt: Date.now(),
    })
    if (input.assetId) await insert.onConflictDoNothing()
    else await insert
  })
  return { assetId, width, height }
}

export function deleteReleasedObject(db: Db, storage: ObjectStorage, assetId: string) {
  // Reimporting shared media can recreate the same object key after row deletion.
  return withAssetObject(assetId, async () => {
    const [current] = await db.select({ id: assets.id }).from(assets).where(eq(assets.id, assetId))
    if (current) return false
    await storage.delete(assetId)
    return true
  })
}

export function derivedAssetId(jobId: string, slot: string): string {
  return `asset_${createHash('sha256').update(`${jobId}:${slot}`).digest('hex').slice(0, 12)}`
}

export function videoPreviewFrameAssetId(videoAssetId: string, position: number): string {
  return derivedAssetId(videoAssetId, `timeline-frame:${position}`)
}
