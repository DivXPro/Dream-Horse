import { mkdtemp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  desktopOcrEnv,
  resolveNativeAsset,
  startDesktopRuntime,
  type DesktopRuntime,
} from '../src/runtime.js'

/** 指向真实 server 资源(测试文件相对定位,worktree 内稳定)。 */
const serverResourcesDir = fileURLToPath(new URL('../../server', import.meta.url))
const MARKER = 'desktop-runtime-marker-7f3a9c1e'

let workDir: string
let userDataDir: string
let webDistDir: string
let runtime: DesktopRuntime

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'dreamloom-desktop-test-'))
  userDataDir = join(workDir, 'user-data')
  webDistDir = join(workDir, 'web-dist')
  await mkdir(webDistDir, { recursive: true })
  await writeFile(
    join(webDistDir, 'index.html'),
    `<!doctype html><html><body>${MARKER}</body></html>`,
  )
  runtime = await startDesktopRuntime({
    userDataDir,
    resourcesDir: serverResourcesDir,
    webDistDir,
    pickDataDirectory: async () => join(workDir, 'selected data'),
    // 关闭自动安装:仍走 prefetch 路径,但 provisioning 立即返回,测试不发真实网络请求。
    env: { OCR_AUTO_INSTALL: '0' },
  })
}, 60_000)

afterAll(async () => {
  await runtime.close()
  await rm(workDir, { recursive: true, force: true })
})

describe('startDesktopRuntime', () => {
  it('listens on a random loopback port (never 8787)', () => {
    expect(runtime.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    const port = Number(new URL(runtime.origin).port)
    expect(port).toBeGreaterThan(0)
    expect(port).not.toBe(8787)
  })

  it('exposes a base64url token of 32 random bytes', () => {
    expect(runtime.token).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(Buffer.from(runtime.token, 'base64url')).toHaveLength(32)
  })

  it('serves index.html at / with the local token', async () => {
    const res = await fetch(runtime.origin + '/', {
      headers: { 'x-dreamloom-local-token': runtime.token },
    })
    expect(res.status).toBe(200)
    expect(await res.text()).toContain(MARKER)
  })

  it('serves /api/health with the local token', async () => {
    const res = await fetch(runtime.origin + '/api/health', {
      headers: { 'x-dreamloom-local-token': runtime.token },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  it('exposes Magpie provider settings through the desktop host', async () => {
    const res = await fetch(runtime.origin + '/api/settings/providers', {
      headers: { 'x-dreamloom-local-token': runtime.token },
    })
    expect(res.status).toBe(200)
    expect((await res.json()).modules.agentLlm.providers).toContainEqual(expect.objectContaining({
      id: 'magpie',
      defaultModel: 'group/deepseek-flash',
    }))
    const discoveryWithoutToken = await fetch(runtime.origin + '/api/settings/providers/magpie/catalog')
    expect(discoveryWithoutToken.status).toBe(401)
  })

  it('rejects requests without the local token', async () => {
    const res = await fetch(runtime.origin + '/api/health')
    expect(res.status).toBe(401)
  })

  it('exposes the native data root picker through the guarded local API', async () => {
    const url = runtime.origin + '/api/settings/data-root'
    const headers = { 'x-dreamloom-local-token': runtime.token }
    const settings = await fetch(url, { headers })
    expect(settings.status).toBe(200)
    expect((await settings.json()).canPick).toBe(true)
    expect((await fetch(url + '/pick', { method: 'POST' })).status).toBe(401)
    const picked = await fetch(url + '/pick', { method: 'POST', headers })
    expect(picked.status).toBe(200)
    expect(await picked.json()).toEqual({ directory: join(workDir, 'selected data') })
  })

  it('rejects requests with a non-loopback Host even when token is valid', async () => {
    const { port } = new URL(runtime.origin)
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: Number(port),
        path: '/api/health',
        headers: {
          Host: `localhost:${port}`,
          'x-dreamloom-local-token': runtime.token,
        },
      })
      req.on('response', (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
      })
      req.on('error', reject)
      req.end()
    })
    expect(status).toBe(401)
  })

  it('creates app.db in userDataDir and a local assets dir', async () => {
    await access(join(userDataDir, 'app.db'))
    await access(join(userDataDir, 'assets'))
    const dbHeader = await readFile(join(userDataDir, 'app.db'))
    // sqlite 文件头魔数,确认是真实数据库而非空文件。
    expect(dbHeader.subarray(0, 6).toString('latin1')).toBe('SQLite')
  })

  it('close() is idempotent and the port stops accepting connections', async () => {
    await runtime.close()
    await expect(runtime.close()).resolves.toBeUndefined()
    await expect(
      fetch(runtime.origin + '/api/health', {
        headers: { 'x-dreamloom-local-token': runtime.token },
      }),
    ).rejects.toThrow()
  })
})

describe('desktop OCR wiring', () => {
  it('resolves a native helper beside the bundle and prefers the unpacked copy', async () => {
    const pkg = join(workDir, 'pkg')
    await mkdir(join(pkg, 'native'), { recursive: true })
    await writeFile(join(pkg, 'native', 'vision-ocr'), '')
    expect(resolveNativeAsset('vision-ocr', pkg)).toBe(join(pkg, 'native', 'vision-ocr'))
    expect(resolveNativeAsset('windows-ocr.ps1', pkg)).toBeNull()

    const asarPkg = join(workDir, 'asar-pkg')
    await mkdir(join(asarPkg, 'app.asar.unpacked', 'native'), { recursive: true })
    await writeFile(join(asarPkg, 'app.asar.unpacked', 'native', 'vision-ocr'), '')
    expect(resolveNativeAsset('vision-ocr', join(asarPkg, 'app.asar')))
      .toBe(join(asarPkg, 'app.asar.unpacked', 'native', 'vision-ocr'))
  })

  it('desktopOcrEnv advertises helper paths and auto install', async () => {
    const pkg = join(workDir, 'pkg-env')
    await mkdir(join(pkg, 'native'), { recursive: true })
    await writeFile(join(pkg, 'native', 'vision-ocr'), '')
    const env = desktopOcrEnv(pkg, 'darwin')
    expect(env['OCR_VISION_CMD']).toBe(join(pkg, 'native', 'vision-ocr'))
    expect(env['OCR_WINDOWS_SCRIPT']).toBeUndefined()
    expect(env['OCR_AUTO_INSTALL']).toBe('0')
  })

  it('does not download tesseract assets on macOS where Vision is bundled', () => {
    expect(desktopOcrEnv('/missing-pkg', 'darwin')['OCR_AUTO_INSTALL']).toBe('0')
    expect(desktopOcrEnv('/missing-pkg', 'win32')['OCR_AUTO_INSTALL']).toBe('1')
  })
})

describe('concurrent runtimes', () => {
  it('runs two runtimes on different ports with isolated data dirs', async () => {
    const dirA = join(workDir, 'user-data-a')
    const dirB = join(workDir, 'user-data-b')
    const a = await startDesktopRuntime({
      userDataDir: dirA,
      resourcesDir: serverResourcesDir,
      webDistDir,
      // 关闭自动安装:仍走 prefetch 路径,但 provisioning 立即返回,测试不发真实网络请求。
      env: { OCR_AUTO_INSTALL: '0' },
    })
    const b = await startDesktopRuntime({
      userDataDir: dirB,
      resourcesDir: serverResourcesDir,
      webDistDir,
      // 关闭自动安装:仍走 prefetch 路径,但 provisioning 立即返回,测试不发真实网络请求。
      env: { OCR_AUTO_INSTALL: '0' },
    })
    try {
      expect(a.origin).not.toBe(b.origin)
      for (const rt of [a, b]) {
        const res = await fetch(rt.origin + '/api/health', {
          headers: { 'x-dreamloom-local-token': rt.token },
        })
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ ok: true })
      }
      await access(join(dirA, 'app.db'))
      await access(join(dirB, 'app.db'))
    } finally {
      await a.close()
      await b.close()
    }
  }, 60_000)
})

describe('app-info through the embedded server', () => {
  it('reports the injected version and runtime to the web UI', async () => {
    const userDataDir = join(workDir, 'user-data-app-info')
    const rt: DesktopRuntime = await startDesktopRuntime({
      userDataDir,
      resourcesDir: serverResourcesDir,
      webDistDir,
      env: { OCR_AUTO_INSTALL: '0', APP_VERSION: '2.0.0', APP_RUNTIME: 'desktop' },
    })
    try {
      const res = await fetch(rt.origin + '/api/app-info', {
        headers: { 'x-dreamloom-local-token': rt.token },
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ version: '2.0.0', runtime: 'desktop', dataRoot: true })
    } finally {
      await rt.close()
    }
  }, 60_000)
})
