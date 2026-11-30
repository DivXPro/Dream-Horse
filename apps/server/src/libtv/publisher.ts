import { createHash, randomUUID } from 'node:crypto'
import type { MediaPublisher } from '../storage/media-publisher.js'
import { LibTVClient, record, text, type LibTVSession } from './client.js'
import {
  LIBTV_FILE_EXTENSIONS,
  LIBTV_IMAGE_TYPES,
  LIBTV_PART_SIZE,
  LIBTV_VIDEO_TYPES,
  recoverableWrite,
} from './media.js'

type LibTVUploader = Pick<LibTVClient, 'uploadPart'>
type LibTVPublisherSession = Pick<LibTVSession, 'call'>

const publicHosts = ['liblib.art', 'liblib.tv', 'liblib.cloud', 'aliyuncs.com']

function publicMediaUrl(value: string | undefined): string {
  const parsed = value && URL.canParse(value) ? new URL(value) : undefined
  if (
    !parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port ||
    !publicHosts.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`))
  ) {
    throw new Error('LibTV did not return a public URL for the uploaded reference')
  }
  return parsed.href
}

export async function publishLibTVMedia(
  client: LibTVUploader,
  session: LibTVPublisherSession,
  media: { mimeType: string; data: Buffer },
  projectId: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  const extension = LIBTV_FILE_EXTENSIONS[media.mimeType]
  if (
    !extension || ![...LIBTV_IMAGE_TYPES, ...LIBTV_VIDEO_TYPES].includes(media.mimeType) ||
    media.data.length === 0
  ) {
    throw new Error(`LibTV cannot publish ${media.mimeType}`)
  }
  const ticket = await session.call('upload_ticket', {
    file_name: `dreamloom-reference-${randomUUID()}.${extension}`,
    file_size: media.data.length,
    part_size: LIBTV_PART_SIZE,
    sha1_hex: createHash('sha1').update(media.data).digest('hex'),
    ...(projectId ? { projectId } : {}),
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
  const inspected = await session.call('inspect_media', { fileRef })
  return publicMediaUrl(text(inspected['url']) ?? text(inspected['URL']))
}

export function createLibTVMediaPublisher(client: LibTVClient, projectId?: string): MediaPublisher {
  return {
    async publish(media, signal = AbortSignal.timeout(120_000)) {
      const session = await client.connect(signal)
      return publishLibTVMedia(client, session, media, projectId, signal)
    },
  }
}
