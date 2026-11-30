import { createHash } from 'node:crypto'
import { describe, expect, test, vi } from 'vitest'
import { publishLibTVMedia } from '../src/libtv/publisher.js'

const projectId = '95336c8227484b99a408e3a32341c9ff'
const uploadUrl = 'https://test.oss-cn-beijing.aliyuncs.com/media?partNumber=1'
const publicUrl = 'https://libtv-res.liblib.art/references/dreamloom.mp4'
const media = { mimeType: 'video/mp4', data: Buffer.from('reference video bytes') }

function fixture(overrides: { inspected?: Record<string, unknown> } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const session = {
    call: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args })
      if (name === 'upload_ticket') {
        return { originAllowed: true, path: 'media/reference.mp4', uploadId: 'upload-1', parts: [
          { partNumber: 1, url: uploadUrl },
        ] }
      }
      if (name === 'upload_complete') return { file_ref: 'file-reference-1' }
      if (name === 'inspect_media') {
        return overrides.inspected ?? { url: publicUrl, fileName: 'reference.mp4', fileSize: media.data.length }
      }
      throw new Error(`Unexpected LibTV tool ${name}`)
    }),
  }
  const client = { uploadPart: vi.fn(async () => undefined) }
  return { calls, session, client }
}

describe('LibTV reference media publishing', () => {
  test('uploads bytes and returns the public URL from inspect_media', async () => {
    const { calls, session, client } = fixture()
    await expect(publishLibTVMedia(client, session, media, projectId, AbortSignal.timeout(1_000)))
      .resolves.toBe(publicUrl)

    expect(client.uploadPart).toHaveBeenCalledWith(uploadUrl, media.data, expect.any(AbortSignal))
    expect(calls).toEqual([
      {
        name: 'upload_ticket',
        args: expect.objectContaining({
          projectId,
          file_size: media.data.length,
          part_size: 5 * 1024 * 1024,
          sha1_hex: createHash('sha1').update(media.data).digest('hex'),
          file_name: expect.stringMatching(/^dreamloom-reference-.+\.mp4$/),
        }),
      },
      { name: 'upload_complete', args: { path: 'media/reference.mp4', upload_id: 'upload-1' } },
      { name: 'inspect_media', args: { fileRef: 'file-reference-1' } },
    ])
  })

  test('rejects an upload result that is not a public LibTV HTTPS URL', async () => {
    const { session, client } = fixture({ inspected: { url: 'http://libtv-res.liblib.art/private.mp4' } })
    await expect(publishLibTVMedia(client, session, media, projectId, AbortSignal.timeout(1_000)))
      .rejects.toThrow(/public URL/)
  })
})
