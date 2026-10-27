import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { ObjectStorage, PresignedDownloadOptions } from './types.js'

export type S3ObjectStorageOptions = {
  bucket: string
  /** Optional key prefix, e.g. "assets". Normalized so it never yields `//`. */
  prefix?: string
  /** Fully-built client; the factory supplies it from env, tests inject a stub. */
  client: S3Client
}

type SdkBody = Uint8Array & { transformToByteArray?: () => Promise<Uint8Array> }

export function createS3ObjectStorage(opts: S3ObjectStorageOptions): ObjectStorage {
  const { bucket, client } = opts
  const root = opts.prefix ? opts.prefix.replace(/\/+$/, '') + '/' : ''
  const keyOf = (key: string) => root + key

  return {
    async put(key, data, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: keyOf(key), Body: data, ContentType: contentType }),
      )
    },
    async get(key) {
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: keyOf(key) }))
        const body = res.Body as unknown as SdkBody | undefined
        if (!body) return null
        // Real SDK responses stream a Uint8Array with transformToByteArray();
        // accept a plain Uint8Array too so offline tests can stub the body.
        const bytes =
          typeof body.transformToByteArray === 'function' ? await body.transformToByteArray() : body
        return Buffer.from(bytes)
      } catch (err) {
        if ((err as { name?: string }).name === 'NoSuchKey') return null
        throw err
      }
    },
    async delete(key) {
      // DeleteObject is idempotent on AWS (204 even for a missing key).
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: keyOf(key) }))
    },
    async presignedGetUrl(key, expiresInSeconds, options) {
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: bucket,
          Key: keyOf(key),
          ...(options?.contentType ? { ResponseContentType: options.contentType } : {}),
          ...(options?.contentDisposition ? { ResponseContentDisposition: options.contentDisposition } : {}),
        }),
        {
          expiresIn: expiresInSeconds,
        },
      )
    },
  }
}
