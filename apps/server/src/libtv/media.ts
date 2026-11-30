import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { isTransientJobError } from '../job-execution.js'
import { record, text, type LibTVClient, type LibTVSession } from './client.js'

export const LIBTV_PART_SIZE = 5 * 1024 * 1024
export const LIBTV_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const LIBTV_VIDEO_TYPES = ['video/mp4', 'video/quicktime']
export const LIBTV_FILE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/quicktime': 'mov',
}

export type LibTVReference = { kind: 'image' | 'video'; mimeType: string; data: Buffer; label: string }

export async function recoverableWrite(
  session: LibTVSession, tool: string, args: Record<string, unknown>, signal: AbortSignal,
) {
  try {
    return await session.call(tool, args)
  } catch (error) {
    if (signal.aborted || !isTransientJobError(error)) throw error
    return session.call(tool, args)
  }
}

export async function uploadLibTVReference(
  client: LibTVClient, session: LibTVSession, projectId: string,
  media: LibTVReference, key: string, signal: AbortSignal,
): Promise<string> {
  const extension = LIBTV_FILE_EXTENSIONS[media.mimeType]
  const expectedTypes = media.kind === 'image' ? LIBTV_IMAGE_TYPES : LIBTV_VIDEO_TYPES
  if (!extension || !expectedTypes.includes(media.mimeType) || !media.data.length) {
    throw new Error(`Invalid LibTV ${media.kind} reference`)
  }
  const ticket = await session.call('upload_ticket', {
    projectId,
    file_name: `${key}.${extension}`,
    file_size: media.data.length,
    part_size: LIBTV_PART_SIZE,
    sha1_hex: createHash('sha1').update(media.data).digest('hex'),
  })
  const path = text(ticket['path'])
  const uploadId = text(ticket['uploadId'])
  const parts = Array.isArray(ticket['parts']) ? ticket['parts'].map(record) : []
  const partCount = Math.ceil(media.data.length / LIBTV_PART_SIZE)
  if (ticket['originAllowed'] !== true || !path || !uploadId || parts.length !== partCount) {
    throw new Error('LibTV did not return an authorized multipart upload ticket')
  }
  for (const [index, part] of parts.entries()) {
    if (part['partNumber'] !== index + 1) throw new Error('LibTV returned an invalid multipart upload sequence')
    await client.uploadPart(
      part['url'],
      media.data.subarray(index * LIBTV_PART_SIZE, (index + 1) * LIBTV_PART_SIZE),
      signal,
    )
  }
  const completed = await recoverableWrite(session, 'upload_complete', { path, upload_id: uploadId }, signal)
  const fileRef = text(completed['file_ref'])
  if (!fileRef) throw new Error('LibTV did not confirm the reference upload')
  const args = { projectId, name: media.label, fileRef, mediaType: media.kind, idempotencyKey: key }
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await recoverableWrite(session, 'upload_media', args, signal)
    const nodeId = text(response['nodeId'])
    if (response['status'] === 'completed' && nodeId) return nodeId
    if (!['pending', 'pending_review', 'review_pending', 'processing', 'unknown'].includes(String(response['status']))) {
      throw new Error(`LibTV did not attach the reference (${text(response['errorCode']) ?? text(response['status']) ?? 'missing status'})`)
    }
    await delay(750, undefined, { signal })
  }
  throw new Error('LibTV reference review did not finish before submission')
}

export function libtvTaskIdentifier(response: Record<string, unknown>) {
  const generation = record(response['generation'])
  const task = text(response['task_id']) ?? text(response['taskId']) ?? text(generation['task_id']) ?? text(generation['taskId'])
  if (!task || task.startsWith('cop_')) {
    throw new Error(`LibTV did not acknowledge a generation task (${text(response['errorCode']) ?? text(response['status']) ?? 'missing task ID'})`)
  }
  return task
}
