import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'
import { createVisionEngine } from '@dreamloom/agent-runtime/agent/attachments/ocr/vision'

function fakeSpawn(output: string, code = 0) {
  return vi.fn(() => {
    const child = new EventEmitter() as never as import('node:child_process').ChildProcess
    const stdin = Object.assign(new EventEmitter(), { end: () => setImmediate(() => {
      ;(child as unknown as { stdout: EventEmitter }).stdout.emit('data', output)
      child.emit('close', code)
    }) })
    ;(child as unknown as { stdin: typeof stdin }).stdin = stdin
    ;(child as unknown as { stdout: EventEmitter }).stdout = Object.assign(new EventEmitter(), { setEncoding() {} })
    return child
  })
}

test('passes the PNG on stdin and returns stdout text', async () => {
  const spawnImpl = fakeSpawn('内景 火车车厢\n')
  const engine = createVisionEngine({ command: '/app/native/vision-ocr', langs: ['zh-Hans', 'en-US'], spawnImpl: spawnImpl as never })
  const [text] = await engine.recognize([{ pageNumber: 1, png: Buffer.from('png') }])
  expect(text?.trim()).toBe('内景 火车车厢')
  expect(spawnImpl).toHaveBeenCalledWith('/app/native/vision-ocr', ['--langs', 'zh-Hans,en-US'], expect.objectContaining({ timeout: 60_000 }))
})

test('returns null for a non-zero exit and rejects on ENOENT', async () => {
  const failing = createVisionEngine({ command: '/missing', spawnImpl: fakeSpawn('', 2) as never })
  expect((await failing.recognize([{ pageNumber: 1, png: Buffer.from('x') }]))[0]).toBeNull()

  const missingSpawn = vi.fn(() => {
    const child = new EventEmitter() as never as import('node:child_process').ChildProcess
    ;(child as unknown as { stdin: EventEmitter }).stdin = Object.assign(new EventEmitter(), { end() {} })
    setImmediate(() => child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })))
    return child
  })
  const missing = createVisionEngine({ command: '/missing', spawnImpl: missingSpawn as never })
  await expect(missing.recognize([{ pageNumber: 1, png: Buffer.from('x') }])).rejects.toThrow('spawn ENOENT')
})

test('cancels a Vision helper that has already started', async () => {
  const controller = new AbortController()
  const engine = createVisionEngine({
    command: process.execPath,
    spawnImpl: ((_command: string, _args: string[], options: import('node:child_process').SpawnOptions) => {
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => console.log("too late"), 600)'], options)
      child.once('spawn', () => controller.abort())
      return child
    }) as typeof spawn,
  })
  await expect(engine.recognize([{ pageNumber: 1, png: Buffer.from('png') }], controller.signal))
    .rejects.toMatchObject({ name: 'AbortError' })
})
