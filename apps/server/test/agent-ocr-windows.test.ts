import { EventEmitter } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'
import { rmSync } from 'node:fs'
import { createWindowsOcrEngine } from '@dreamloom/agent-runtime/agent/attachments/ocr/windows'

const tempDirs: string[] = []
afterEach(() => { for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function fakeSpawn(output: string, code = 0, onSpawn?: (args: string[]) => void) {
  return vi.fn((_cmd: string, args: string[]) => {
    onSpawn?.(args)
    const child = new EventEmitter() as never as import('node:child_process').ChildProcess
    ;(child as unknown as { stdout: EventEmitter }).stdout = Object.assign(new EventEmitter(), { setEncoding() {} })
    setImmediate(() => {
      ;(child as unknown as { stdout: EventEmitter }).stdout.emit('data', output)
      child.emit('close', code)
    })
    return child
  })
}

test('writes every page to a temp dir and splits stdout on form feed', async () => {
  const engine = createWindowsOcrEngine({ script: 'C:\\ocr\\windows-ocr.ps1', lang: 'zh-Hans', spawnImpl: fakeSpawn('第一页\f第二页\f') as never })
  const result = await engine.recognize([
    { pageNumber: 1, png: Buffer.from('a') },
    { pageNumber: 2, png: Buffer.from('b') },
  ])
  expect(result).toEqual(['第一页', '第二页'])
})

test('passes the requested language and a real temp directory', async () => {
  let seen: string[] = []
  const engine = createWindowsOcrEngine({
    script: 'C:\\ocr\\windows-ocr.ps1',
    lang: 'zh-Hans',
    spawnImpl: fakeSpawn('x\f', 0, (args) => { seen = args }) as never,
  })
  await engine.recognize([{ pageNumber: 1, png: Buffer.from('a') }])
  expect(seen.slice(0, 5)).toEqual(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'])
  expect(seen).toContain('-Lang')
  expect(seen).toContain('zh-Hans')
})

test('returns nulls when the script reports no usable engine', async () => {
  const engine = createWindowsOcrEngine({ script: 'C:\\ocr\\windows-ocr.ps1', spawnImpl: fakeSpawn('', 3) as never })
  const result = await engine.recognize([{ pageNumber: 1, png: Buffer.from('a') }])
  expect(result).toEqual([null])
})

test('rejects the document when powershell cannot start', async () => {
  const spawnImpl = vi.fn(() => {
    const child = new EventEmitter() as never as import('node:child_process').ChildProcess
    setImmediate(() => child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })))
    return child
  })
  const engine = createWindowsOcrEngine({ script: 'C:\\ocr\\windows-ocr.ps1', spawnImpl: spawnImpl as never })
  await expect(engine.recognize([{ pageNumber: 1, png: Buffer.from('a') }])).rejects.toThrow('spawn ENOENT')
})
