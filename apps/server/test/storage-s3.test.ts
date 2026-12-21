import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3'
import { describe, expect, test } from 'vitest'
import { createS3ObjectStorage } from '../src/storage/s3.js'

const CLIENT_CONFIG: S3ClientConfig = {
  region: 'us-east-1',
  // Static creds keep signing fully offline (no STS/network).
  credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'SECRETKEY' },
  endpoint: 'http://localhost:4566',
  forcePathStyle: true,
}

function stubClient() {
  const client = new S3Client(CLIENT_CONFIG)
  const calls: { command: unknown }[] = []
  // Overriding the instance method bypasses the real middleware stack; the
  // storage impl only ever talks through client.send(command).
  let respond: (command: unknown) => unknown = () => ({})
  ;(client as { send: (c: unknown) => Promise<unknown> }).send = async (command) => {
    calls.push({ command })
    return respond(command)
  }
  return { client, calls, setRespond: (fn: (command: unknown) => unknown) => (respond = fn) }
}

describe('s3 object storage (offline, stubbed client)', () => {
  test('put sends PutObject with bucket, prefixed key, body and content type', async () => {
    const { client, calls } = stubClient()
    const storage = createS3ObjectStorage({ bucket: 'my-bucket', prefix: 'assets/', client })
    const body = Buffer.from('img')
    await storage.put('k1', body, 'image/png')
    const command = calls[0]!.command as PutObjectCommand
    expect(command).toBeInstanceOf(PutObjectCommand)
    expect(command.input.Bucket).toBe('my-bucket')
    // Trailing slash on the prefix is normalized away — no `assets//k1`.
    expect(command.input.Key).toBe('assets/k1')
    expect(command.input.Body).toBe(body)
    expect(command.input.ContentType).toBe('image/png')
  })

  test('put without a prefix keeps the key bare', async () => {
    const { client, calls } = stubClient()
    const storage = createS3ObjectStorage({ bucket: 'b', client })
    await storage.put('k1', Buffer.from('x'), 'text/plain')
    expect((calls[0]!.command as PutObjectCommand).input.Key).toBe('k1')
  })

  test('get decodes a streamed SDK body', async () => {
    const { client, setRespond } = stubClient()
    const storage = createS3ObjectStorage({ bucket: 'b', client })
    setRespond(() => ({ Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) } }))
    expect(await storage.get('k1')).toEqual(Buffer.from([1, 2, 3]))
  })

  test('get accepts a plain Uint8Array body (test stubs)', async () => {
    const { client, setRespond } = stubClient()
    const storage = createS3ObjectStorage({ bucket: 'b', client })
    setRespond(() => ({ Body: new Uint8Array([4, 5]) }))
    expect(await storage.get('k1')).toEqual(Buffer.from([4, 5]))
  })

  test('get maps NoSuchKey to null', async () => {
    const { client, setRespond } = stubClient()
    const storage = createS3ObjectStorage({ bucket: 'b', client })
    setRespond(() => {
      throw Object.assign(new Error('key does not exist'), { name: 'NoSuchKey' })
    })
    expect(await storage.get('k1')).toBeNull()
  })

  test('delete sends DeleteObject and is idempotent', async () => {
    const { client, calls } = stubClient()
    const storage = createS3ObjectStorage({ bucket: 'b', client })
    await storage.delete('k1')
    const command = calls[0]!.command as DeleteObjectCommand
    expect(command).toBeInstanceOf(DeleteObjectCommand)
    expect(command.input.Bucket).toBe('b')
    expect(command.input.Key).toBe('k1')
    await expect(storage.delete('k1')).resolves.toBeUndefined()
  })

  test('presignedGetUrl signs an offline URL with the requested expiry', async () => {
    // Fresh, un-stubbed client: presigning must not go through the mock send.
    const storage = createS3ObjectStorage({
      bucket: 'my-bucket',
      prefix: 'assets',
      client: new S3Client(CLIENT_CONFIG),
    })
    const url = await storage.presignedGetUrl('k1', 900)
    expect(url).not.toBeNull()
    expect(url).toMatch(/^http:\/\/localhost:4566/)
    expect(url).toContain('X-Amz-Expires=900')
    expect(url).toContain('X-Amz-Signature=')
    expect(url).toContain('k1')
  })

  test('presignedGetUrl includes safe download response overrides', async () => {
    const storage = createS3ObjectStorage({ bucket: 'b', client: new S3Client(CLIENT_CONFIG) })
    const url = await storage.presignedGetUrl('private/key', 60, {
      contentType: 'text/plain',
      contentDisposition: "attachment; filename*=UTF-8''a.txt",
    })
    const parsed = new URL(url!)
    expect(parsed.searchParams.get('response-content-type')).toBe('text/plain')
    expect(parsed.searchParams.get('response-content-disposition')).toContain('attachment')
  })
})
