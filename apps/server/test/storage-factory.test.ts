import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  createObjectStorageFromEnv,
  DEFAULT_PRESIGN_TTL_SECONDS,
} from '../src/storage/index.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

let dirs: string[] = []
function tmpDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-storage-factory-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  dirs = []
})

describe('createObjectStorageFromEnv', () => {
  test('defaults to local storage under the default dir', async () => {
    const dir = tmpDir()
    const { storage, presignTtlSeconds } = createObjectStorageFromEnv({ env: {}, defaultLocalDir: dir })
    expect(presignTtlSeconds).toBe(DEFAULT_PRESIGN_TTL_SECONDS)
    await storage.put('k', Buffer.from('x'), 'text/plain')
    expect(await storage.get('k')).toEqual(Buffer.from('x'))
    expect(await storage.presignedGetUrl('k', 60)).toBeNull()
  })

  test('local backend honors ASSET_DIR over the default', async () => {
    const assetDir = join(tmpDir(), 'custom')
    const defaultDir = join(tmpDir(), 'default')
    const { storage } = createObjectStorageFromEnv({
      env: { ASSET_STORAGE: 'local', ASSET_DIR: assetDir },
      defaultLocalDir: defaultDir,
    })
    await storage.put('k', Buffer.from('hi'), 'text/plain')
    expect(readFileSync(join(assetDir, 'k')).toString()).toBe('hi')
  })

  test('s3 without S3_BUCKET throws a clear error', () => {
    expect(() =>
      createObjectStorageFromEnv({ env: { ASSET_STORAGE: 's3' }, defaultLocalDir: tmpDir() }),
    ).toThrow(/ASSET_STORAGE=s3 requires S3_BUCKET/)
  })

  test('s3 with a bucket builds a storage with the configured TTL', async () => {
    const { storage, presignTtlSeconds } = createObjectStorageFromEnv({
      env: { ASSET_STORAGE: 's3', S3_BUCKET: 'b', S3_PRESIGN_TTL_SECONDS: '120' },
      defaultLocalDir: tmpDir(),
    })
    expect(presignTtlSeconds).toBe(120)
    // Local sanity only: building the client must not touch the network.
    expect(typeof storage.put).toBe('function')
  })

  test('unknown backend throws', () => {
    expect(() =>
      createObjectStorageFromEnv({ env: { ASSET_STORAGE: 'ftp' }, defaultLocalDir: tmpDir() }),
    ).toThrow(/unknown ASSET_STORAGE/)
  })

  test('a non-numeric TTL falls back to the default', () => {
    const { presignTtlSeconds } = createObjectStorageFromEnv({
      env: { S3_PRESIGN_TTL_SECONDS: 'bogus' },
      defaultLocalDir: tmpDir(),
    })
    expect(presignTtlSeconds).toBe(DEFAULT_PRESIGN_TTL_SECONDS)
  })

  test('local factory equals a direct createLocalObjectStorage', async () => {
    const dir = tmpDir()
    const { storage } = createObjectStorageFromEnv({ env: { ASSET_STORAGE: 'local' }, defaultLocalDir: dir })
    const direct = createLocalObjectStorage(dir)
    await storage.put('k', Buffer.from('a'), 'text/plain')
    expect(await direct.get('k')).toEqual(Buffer.from('a'))
  })
})
