import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { afterEach, describe, expect, test } from 'vitest'
import { createLocalObjectStorage } from '../src/storage/local.js'

let dirs: string[] = []
function tmpDir() {
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-storage-local-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  dirs = []
})

describe('local object storage', () => {
  test('large model reads and writes yield to the event loop', async () => {
    const storage = createLocalObjectStorage(tmpDir())
    const model = Buffer.alloc(8 * 1024 * 1024, 42)
    const write = storage.put('stage/model', model, 'model/gltf-binary')
    const firstWrite = await Promise.race([write.then(() => 'write'), setImmediate('tick')])
    await write
    const read = storage.get('stage/model')
    const firstRead = await Promise.race([read.then(() => 'read'), setImmediate('tick')])
    expect((await read)?.equals(model)).toBe(true)
    expect([firstWrite, firstRead]).toEqual(['tick', 'tick'])
  })

  test('overlapping writes, reads and deletion of one object preserve call order', async () => {
    const storage = createLocalObjectStorage(tmpDir())
    const model = Buffer.alloc(2 * 1024 * 1024, 42)
    const replacement = Buffer.from('replacement')
    const [, first, , second, , deleted] = await Promise.all([
      storage.put('stage/model', model, 'model/gltf-binary'),
      storage.get('stage/model'),
      storage.put('stage/model', replacement, 'model/gltf-binary'),
      storage.get('stage/model'),
      storage.delete('stage/model'),
      storage.get('stage/model'),
    ])
    expect(first?.equals(model)).toBe(true)
    expect(second).toEqual(replacement)
    expect(deleted).toBeNull()
  })

  test('an offline primary is not recreated and a failed write still allows fallback reads', async () => {
    const offline = join(tmpDir(), 'offline')
    const previous = tmpDir()
    await createLocalObjectStorage(previous).put('legacy', Buffer.from('old'), 'text/plain')
    const storage = createLocalObjectStorage(() => [offline, previous])
    await expect(storage.put('legacy', Buffer.from('new'), 'text/plain')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await storage.get('legacy')).toEqual(Buffer.from('old'))
    await storage.delete('legacy')
    expect(await storage.get('legacy')).toBeNull()
  })

  test('put/get round-trips bytes at <dir>/<key>', async () => {
    const dir = tmpDir()
    const storage = createLocalObjectStorage(dir)
    await storage.put('k1', Buffer.from('hello'), 'text/plain')
    expect(await storage.get('k1')).toEqual(Buffer.from('hello'))
    expect(readFileSync(join(dir, 'k1')).toString()).toBe('hello')
  })

  test('get of a missing key returns null', async () => {
    const storage = createLocalObjectStorage(tmpDir())
    expect(await storage.get('nope')).toBeNull()
  })

  test('put creates a missing directory tree', async () => {
    const dir = join(tmpDir(), 'nested', 'deeper')
    const storage = createLocalObjectStorage(dir)
    await storage.put('k', Buffer.from('x'), 'text/plain')
    expect(readFileSync(join(dir, 'k')).toString()).toBe('x')
  })

  test('delete removes the object and is idempotent', async () => {
    const dir = tmpDir()
    const storage = createLocalObjectStorage(dir)
    await storage.put('k', Buffer.from('x'), 'text/plain')
    await storage.delete('k')
    expect(await storage.get('k')).toBeNull()
    expect(existsIn(dir, 'k')).toBe(false)
    await expect(storage.delete('k')).resolves.toBeUndefined()
  })

  test('local cannot sign URLs', async () => {
    const storage = createLocalObjectStorage(tmpDir())
    expect(await storage.presignedGetUrl('k', 900)).toBeNull()
  })
})

function existsIn(dir: string, key: string) {
  try {
    readFileSync(join(dir, key))
    return true
  } catch {
    return false
  }
}
