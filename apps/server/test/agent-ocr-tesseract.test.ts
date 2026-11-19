import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import {
  commonTesseractCandidates,
  findExecutable,
  resolveTesseractLang,
} from '@dreamloom/agent-runtime/agent/attachments/ocr/discovery'
import { createTesseractEngine, tesseractEnv, tesseractLanguages } from '@dreamloom/agent-runtime/agent/attachments/ocr/tesseract'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function fakeBinary(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'ocr-bin-'))
  dirs.push(dir)
  const file = join(dir, name)
  writeFileSync(file, '#!/bin/sh\ncat >/dev/null\nprintf "recognized\\n"\n', 'utf8')
  chmodSync(file, 0o755)
  return file
}

test('finds an executable on PATH and skips missing candidates', () => {
  const bin = fakeBinary('tesseract')
  const found = findExecutable('tesseract', join(bin, '..'), [], 'darwin')
  expect(found).toBe(bin)
})

test('falls back to common candidates when the binary is not on PATH', () => {
  const bin = fakeBinary('tesseract')
  const emptyPathDir = mkdtempSync(join(tmpdir(), 'ocr-path-'))
  dirs.push(emptyPathDir)
  expect(findExecutable('tesseract', emptyPathDir, [bin], 'darwin')).toBe(bin)
})

test('prefers PATH over common candidates', () => {
  const pathBin = fakeBinary('tesseract')
  const candidateBin = fakeBinary('tesseract')
  expect(findExecutable('tesseract', join(pathBin, '..'), [candidateBin], 'darwin')).toBe(pathBin)
})

test('returns null when nothing is found', () => {
  expect(findExecutable('tesseract', '/nonexistent', ['/also/missing'], 'darwin')).toBeNull()
})

test('resolves languages: explicit wins, then chi_sim, then eng', () => {
  expect(resolveTesseractLang(['eng', 'chi_sim'], 'eng')).toBe('eng')
  expect(resolveTesseractLang(['eng', 'chi_sim'])).toBe('chi_sim')
  expect(resolveTesseractLang(['eng'])).toBe('eng')
  expect(resolveTesseractLang(['osd'])).toBeNull()
  expect(resolveTesseractLang(['eng'], 'chi_sim')).toBeNull()
})

test('exposes platform-specific common sets', () => {
  expect(commonTesseractCandidates('darwin')).toContain('/opt/homebrew/bin/tesseract')
  expect(commonTesseractCandidates('win32').some((p) => p.endsWith('tesseract.exe'))).toBe(true)
})

test('spawns the binary per page and returns text; failures become null', async () => {
  const spawnImpl = vi.fn((_cmd: string, _args: string[], _opts: object) => {
    const { EventEmitter } = require('node:events') as typeof import('node:events')
    const child = new EventEmitter() as never as import('node:child_process').ChildProcess
    const stdin = new EventEmitter() as never as import('node:stream').Writable
    ;(child as unknown as { stdin: typeof stdin }).stdin = stdin
    ;(child as unknown as { stdout: InstanceType<typeof EventEmitter> }).stdout = Object.assign(new EventEmitter(), { setEncoding() {} })
    ;(stdin as unknown as { end: () => void }).end = () => {
      setImmediate(() => {
        ;(child as unknown as { stdout: InstanceType<typeof EventEmitter> }).stdout.emit('data', 'line one\n')
        child.emit('close', 0)
      })
    }
    return child
  })
  const engine = createTesseractEngine({
    install: { bin: '/fake/tesseract' },
    lang: 'chi_sim',
    spawnImpl: spawnImpl as never,
  })
  const [text] = await engine.recognize([{ pageNumber: 1, png: Buffer.from('x') }])
  expect(text?.trim()).toBe('line one')
  expect(spawnImpl).toHaveBeenCalledWith('/fake/tesseract', ['stdin', 'stdout', '-l', 'chi_sim'], expect.objectContaining({ timeout: 30_000 }))
})

test.skipIf(process.platform === 'win32')('kills a hung --list-langs probe after the timeout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ocr-bin-'))
  dirs.push(dir)
  const bin = join(dir, 'tesseract')
  writeFileSync(bin, '#!/bin/sh\nexec sleep 5\n', 'utf8')
  chmodSync(bin, 0o755)
  const started = Date.now()
  expect(await tesseractLanguages(bin, 50)).toEqual([])
  expect(Date.now() - started).toBeLessThan(2000)
})

test('injects TESSDATA_PREFIX and platform library paths', () => {
  const mac = tesseractEnv({ bin: '/b/tesseract', tessdataDir: '/t', libDir: '/l' }, { PATH: '/usr/bin' }, 'darwin')
  expect(mac['TESSDATA_PREFIX']).toBe('/t')
  expect(mac['DYLD_LIBRARY_PATH']).toBe('/l')
  const win = tesseractEnv({ bin: 'C:\\ocr\\tesseract.exe', tessdataDir: 'C:\\ocr\\tessdata', libDir: 'C:\\ocr' }, { PATH: 'C:\\Windows' }, 'win32')
  expect(win['PATH']?.startsWith('C:\\ocr')).toBe(true)
})
