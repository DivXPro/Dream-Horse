import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
