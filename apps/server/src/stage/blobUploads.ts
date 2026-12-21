import { createHash } from 'node:crypto'
import type { ObjectStorage } from '../storage/types.js'
import { storeStageBlob, type StageDb } from './blobs.js'

export const maxStageUploadBytes = 128 * 1024 * 1024
export const maxStageUploadChunkBytes = 8 * 1024 * 1024
export const minStageUploadChunkBytes = 256 * 1024
export const defaultStageUploadChunkBytes = 4 * 1024 * 1024
export const stageUploadTtlMs = 60 * 60 * 1000

export class StageUploadError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

type UploadManifest = {
  version: 1
  id: string
  dramaId: string
  userId: string
  sizeBytes: number
  chunkSize: number
  chunkCount: number
  sha256: string
  mimeType: string
  createdAt: number
  expiresAt: number
  blobId?: string
}

type Owner = { dramaId: string; userId: string }
const prefix = (id: string) => `stage/uploads/${id}`
const manifestKey = (id: string) => `${prefix(id)}/manifest.json`
const chunkKey = (id: string, index: number) => `${prefix(id)}/chunk-${index}`
const sha256Pattern = /^[a-f0-9]{64}$/

async function writeManifest(storage: ObjectStorage, manifest: UploadManifest) {
  await storage.put(
    manifestKey(manifest.id),
    Buffer.from(JSON.stringify(manifest)),
    'application/json',
  )
}

async function removeUpload(storage: ObjectStorage, manifest: UploadManifest) {
  for (let index = 0; index < manifest.chunkCount; index++) {
    await storage.delete(chunkKey(manifest.id, index))
  }
  await storage.delete(manifestKey(manifest.id))
}

async function readManifest(
  storage: ObjectStorage,
  id: string,
  owner: Owner,
  now = Date.now(),
) {
  if (!/^[a-f0-9-]{36}$/.test(id)) {
    throw new StageUploadError(404, 'UPLOAD_NOT_FOUND', 'upload session not found')
  }
  const raw = await storage.get(manifestKey(id))
  if (!raw) {
    throw new StageUploadError(404, 'UPLOAD_NOT_FOUND', 'upload session not found')
  }
  let manifest: UploadManifest
  try {
    manifest = JSON.parse(raw.toString('utf8')) as UploadManifest
  } catch {
    throw new StageUploadError(409, 'UPLOAD_CORRUPT', 'upload manifest is unreadable')
  }
  if (
    manifest.version !== 1 ||
    manifest.id !== id ||
    manifest.dramaId !== owner.dramaId ||
    manifest.userId !== owner.userId
  ) {
    throw new StageUploadError(404, 'UPLOAD_NOT_FOUND', 'upload session not found')
  }
  if (manifest.expiresAt <= now && !manifest.blobId) {
    await removeUpload(storage, manifest)
    throw new StageUploadError(410, 'UPLOAD_EXPIRED', 'upload session has expired')
  }
  return manifest
}

function publicStatus(manifest: UploadManifest) {
  return {
    uploadId: manifest.id,
    chunkSize: manifest.chunkSize,
    chunkCount: manifest.chunkCount,
    sizeBytes: manifest.sizeBytes,
    expiresAt: manifest.expiresAt,
    ...(manifest.blobId ? { blobId: manifest.blobId, completed: true } : { completed: false }),
  }
}

export async function createStageUpload(
  { storage }: { storage: ObjectStorage },
  input: Owner & {
    sizeBytes: number
    sha256: string
    mimeType: string
    chunkSize?: number
  },
  now = Date.now(),
) {
  const { sizeBytes, sha256, mimeType } = input
  const chunkSize = input.chunkSize ?? defaultStageUploadChunkBytes
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxStageUploadBytes) {
    throw new StageUploadError(422, 'INVALID_UPLOAD', 'upload size is outside the allowed range')
  }
  if (typeof sha256 !== 'string' || !sha256Pattern.test(sha256)) {
    throw new StageUploadError(422, 'INVALID_UPLOAD', 'expected a lowercase SHA-256 digest')
  }
  if (typeof mimeType !== 'string' || !mimeType.trim() || mimeType.length > 256) {
    throw new StageUploadError(422, 'INVALID_UPLOAD', 'expected a MIME type')
  }
  if (
    !Number.isSafeInteger(chunkSize) ||
    chunkSize < minStageUploadChunkBytes ||
    chunkSize > maxStageUploadChunkBytes ||
    sizeBytes < chunkSize
  ) {
    throw new StageUploadError(422, 'INVALID_UPLOAD', 'upload chunk size is outside the allowed range')
  }
  const chunkCount = Math.ceil(sizeBytes / chunkSize)
  if (chunkCount > 256) {
    throw new StageUploadError(422, 'INVALID_UPLOAD', 'upload requires too many chunks')
  }
  const id = crypto.randomUUID()
  const manifest: UploadManifest = {
    version: 1,
    id,
    dramaId: input.dramaId,
    userId: input.userId,
    sizeBytes,
    chunkSize,
    chunkCount,
    sha256,
    mimeType,
    createdAt: now,
    expiresAt: now + stageUploadTtlMs,
  }
  await writeManifest(storage, manifest)
  return publicStatus(manifest)
}

export async function stageUploadStatus(
  { storage }: { storage: ObjectStorage },
  owner: Owner & { uploadId: string; verifyChunks?: boolean },
  now = Date.now(),
) {
  const manifest = await readManifest(storage, owner.uploadId, owner, now)
  if (!owner.verifyChunks) return publicStatus(manifest)
  const chunks: (string | null)[] = []
  if (!manifest.blobId) {
    for (let index = 0; index < manifest.chunkCount; index++) {
      const bytes = await storage.get(chunkKey(manifest.id, index))
      chunks.push(bytes ? createHash('sha256').update(bytes).digest('hex') : null)
    }
  }
  return { ...publicStatus(manifest), chunks, sha256: manifest.sha256, mimeType: manifest.mimeType }
}

export async function putStageUploadChunk(
  { storage }: { storage: ObjectStorage },
  owner: Owner & {
    uploadId: string
    index: number
    data: Buffer
    sha256?: string
  },
  now = Date.now(),
) {
  const manifest = await readManifest(storage, owner.uploadId, owner, now)
  if (manifest.blobId) {
    throw new StageUploadError(409, 'UPLOAD_COMPLETED', 'upload session is already complete')
  }
  if (!Number.isSafeInteger(owner.index) || owner.index < 0 || owner.index >= manifest.chunkCount) {
    throw new StageUploadError(422, 'INVALID_CHUNK', 'chunk index is outside the upload range')
  }
  const offset = owner.index * manifest.chunkSize
  const expected = Math.min(manifest.chunkSize, manifest.sizeBytes - offset)
  if (owner.data.byteLength !== expected) {
    throw new StageUploadError(422, 'INVALID_CHUNK', 'chunk length does not match the declared size')
  }
  const digest = createHash('sha256').update(owner.data).digest('hex')
  if (owner.sha256 !== undefined && owner.sha256 !== digest) {
    throw new StageUploadError(422, 'CHUNK_CHECKSUM_MISMATCH', 'chunk checksum does not match')
  }
  await storage.put(chunkKey(manifest.id, owner.index), owner.data, 'application/octet-stream')
  return { uploadId: manifest.id, index: owner.index, sizeBytes: expected, sha256: digest }
}

export async function completeStageUpload(
  { db, storage }: { db: StageDb; storage: ObjectStorage },
  owner: Owner & { uploadId: string },
  now = Date.now(),
) {
  const manifest = await readManifest(storage, owner.uploadId, owner, now)
  if (manifest.blobId) return { blobId: manifest.blobId, completed: true }
  const chunks: Buffer[] = []
  const missing: number[] = []
  for (let index = 0; index < manifest.chunkCount; index++) {
    const chunk = await storage.get(chunkKey(manifest.id, index))
    if (!chunk) missing.push(index)
    else chunks.push(chunk)
  }
  if (missing.length) {
    throw new StageUploadError(409, 'UPLOAD_INCOMPLETE', 'upload is missing chunks', { missing })
  }
  const buffer = Buffer.concat(chunks, manifest.sizeBytes)
  if (buffer.byteLength !== manifest.sizeBytes) {
    throw new StageUploadError(409, 'UPLOAD_INCOMPLETE', 'upload size does not match the manifest')
  }
  const digest = createHash('sha256').update(buffer).digest('hex')
  if (digest !== manifest.sha256) {
    throw new StageUploadError(422, 'UPLOAD_CHECKSUM_MISMATCH', 'upload checksum does not match')
  }
  const { blobId } = await storeStageBlob(
    { db, storage },
    {
      dramaId: manifest.dramaId,
      buffer,
      mimeType: manifest.mimeType,
      userId: manifest.userId,
    },
  )
  const completed = {...manifest, blobId}
  await writeManifest(storage, completed)
  for (let index = 0; index < manifest.chunkCount; index++) {
    await storage.delete(chunkKey(manifest.id, index))
  }
  return { blobId, completed: true }
}

export async function cancelStageUpload(
  { storage }: { storage: ObjectStorage },
  owner: Owner & { uploadId: string },
  now = Date.now(),
) {
  if (!/^[a-f0-9-]{36}$/.test(owner.uploadId)) return { cancelled: true }
  const raw = await storage.get(manifestKey(owner.uploadId))
  if (!raw) return { cancelled: true }
  let manifest: UploadManifest
  try {
    manifest = JSON.parse(raw.toString('utf8')) as UploadManifest
  } catch {
    await storage.delete(manifestKey(owner.uploadId))
    return { cancelled: true }
  }
  if (manifest.dramaId !== owner.dramaId || manifest.userId !== owner.userId) {
    throw new StageUploadError(404, 'UPLOAD_NOT_FOUND', 'upload session not found')
  }
  if (manifest.blobId) {
    await storage.delete(manifestKey(manifest.id))
    return { cancelled: true }
  }
  if (manifest.expiresAt <= now) {
    await removeUpload(storage, manifest)
    return { cancelled: true }
  }
  await removeUpload(storage, manifest)
  return { cancelled: true }
}
