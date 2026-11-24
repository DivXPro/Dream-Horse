import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import type { CameraAgentCapability, CameraAgentExecutor } from '@dreamloom/script-core'
import { ImageGenService } from '../src/imagegen/service.js'
import { VideoGenService } from '../src/videogen/service.js'
import { createServerRuntime, listenOptionsFromEnv, localCliEnv } from '../src/runtime.js'
import type { ServerRuntime } from '../src/runtime.js'
import { dramaMembers } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

// createServerRuntime:把目录/Storage/Provider/buildServer 的装配从 CLI
// 入口抽成可复用运行时(桌面宿主内嵌同一入口),并可选挂后台任务推进。
// 推进器的 Provider 配置必须每轮现读(app.imageGen/app.videoGen),与
// 路由层「每请求新建 Service」的既有约定一致(设置页热更新后立即生效)。

let tmp: string
const runtimes: ServerRuntime[] = []
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function runtime(opts: Parameters<typeof createServerRuntime>[0]): Promise<ServerRuntime> {
  const rt = await createServerRuntime(opts)
  runtimes.push(rt)
  return rt
}

afterEach(async () => {
  while (runtimes.length) await runtimes.pop()!.close()
  if (tmp) rmSync(tmp, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('createServerRuntime:数据目录与存储', () => {
  test('创建 dataDir、app.db 与 local assets 目录;显式 env 生效', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const dataDir = join(tmp, 'nested', 'data')
    const rt = await runtime({ dataDir, env: { ASSET_STORAGE: 'local' } })
    expect(existsSync(join(dataDir, 'app.db'))).toBe(true)
    // local assets 落在 dataDir 下(local 后端按对象惰性建目录,先写一笔)。
    await rt.app.storage.put('probe/ping.bin', Buffer.from('x'), 'application/octet-stream')
    expect(existsSync(join(dataDir, 'assets', 'probe', 'ping.bin'))).toBe(true)
    // 显式 env 是 provider 工厂的唯一来源:空 env → 无 LLM provider。
    expect(rt.app.agentLlm.providers.size).toBe(0)
    const res = await rt.app.inject({ method: 'GET', url: '/api/health' })
    expect(res.statusCode).toBe(200)
  })

  test('principalProvider 经运行时装配入口透传', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const rt = await runtime({
      dataDir: join(tmp, 'data'),
      env: {},
      principalProvider: {
        resolve: async () => ({ userId: 'runtime-user', actorType: 'user', scopes: ['drama:read', 'drama:write'] }),
      },
    })
    const created = await rt.app.inject({ method: 'POST', url: '/api/dramas', payload: { name: '运行时身份' } })
    expect(created.statusCode).toBe(201)
    expect(await rt.app.db.select().from(dramaMembers)).toEqual([
      expect.objectContaining({ dramaId: created.json().id, userId: 'runtime-user', role: 'owner' }),
    ])
  })

  test.each([true, false])('Camera Studio tools require the local API guard (guard: %s)', async (guarded) => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const executeCameraCommand = vi.fn<CameraAgentExecutor>(async () => ({
      type: 'inspect',
      sceneId: 'scene-cameras',
      name: 'Scene with cameras',
      revision: 1,
      activeCameraId: null,
      cameras: [],
    }))
    const cameraStudio = vi.fn<CameraAgentCapability>(() => executeCameraCommand)
    const rt = await runtime({
      dataDir: join(tmp, 'data'),
      env: {},
      enableJobSweep: false,
      cameraStudio,
      ...(guarded ? { localApiToken: 'test-token' } : {}),
    })
    const model = new MockLanguageModelV3({
      doStream: async ({ prompt, tools }) => {
        const inspectTool = tools?.some((tool) => tool.name === 'inspect_camera_studio')
          && !prompt.some(({ role }) => role === 'tool')
        return {
          stream: simulateReadableStream({
            chunks: [
              ...(inspectTool ? [{
                type: 'tool-call',
                toolCallId: 'inspect-cameras',
                toolName: 'inspect_camera_studio',
                input: '{}',
              } as const] : []),
              {
                type: 'finish',
                finishReason: { unified: 'stop', raw: 'stop' },
                usage: {
                  inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                  outputTokens: { total: 1, text: undefined, reasoning: undefined },
                },
              },
            ],
          }),
        }
      },
    })
    rt.app.agentLlm = {
      defaultProvider: 'mock',
      providers: new Map([['mock', {
        id: 'mock',
        capabilities: { models: ['mock-1'], toolCalling: true },
        model: () => model,
      }]]),
    }
    const dramaId = 'camera-drama'
    await registerTestDramas(rt.app, [dramaId])
    const base = `/api/dramas/${dramaId}/agent`
    const headers = { host: '127.0.0.1:12345', 'x-dreamloom-local-token': 'test-token' }
    const created = await rt.app.inject({ method: 'POST', url: `${base}/sessions`, headers, payload: {} })
    expect(created.statusCode).toBe(200)
    const sessionId = created.json().session.id
    const chat = await rt.app.inject({
      method: 'POST',
      url: `${base}/chat`,
      headers,
      payload: {
        sessionId,
        messages: [{ id: 'inspect-scene', role: 'user', parts: [{ type: 'text', text: 'Inspect the current scene' }] }],
      },
    })
    expect(chat.statusCode).toBe(200)
    if (guarded) {
      expect(cameraStudio).toHaveBeenCalledExactlyOnceWith(
        { dramaId, userId: LOCAL_USER_ID, sessionId },
      )
      expect(executeCameraCommand).toHaveBeenCalledExactlyOnceWith(
        { type: 'inspect' },
        expect.any(AbortSignal),
      )
      expect(chat.body).toContain('Scene with cameras')
    } else {
      expect(cameraStudio).not.toHaveBeenCalled()
      expect(executeCameraCommand).not.toHaveBeenCalled()
    }
  })
})

describe('createServerRuntime:后台任务推进(job sweep)', () => {
  test('enableJobSweep 定时推进;close() 停止定时器', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const imageSpy = vi.spyOn(ImageGenService.prototype, 'advanceRunningJobs').mockResolvedValue(0)
    const videoSpy = vi.spyOn(VideoGenService.prototype, 'advanceRunningJobs').mockResolvedValue(0)
    const rt = await runtime({
      dataDir: join(tmp, 'data'),
      env: {},
      enableJobSweep: true,
      jobSweepIntervalMs: 25,
    })
    await sleep(100)
    expect(imageSpy.mock.calls.length).toBeGreaterThanOrEqual(1)
    expect(videoSpy.mock.calls.length).toBeGreaterThanOrEqual(1)
    const imageCallsAtClose = imageSpy.mock.calls.length
    await rt.close()
    await sleep(60)
    expect(imageSpy.mock.calls.length).toBe(imageCallsAtClose)
  })

  test('显式关闭 sweep:推进器不被调用', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const imageSpy = vi.spyOn(ImageGenService.prototype, 'advanceRunningJobs').mockResolvedValue(0)
    await runtime({ dataDir: join(tmp, 'data'), env: {}, enableJobSweep: false, jobSweepIntervalMs: 25 })
    await sleep(60)
    expect(imageSpy).not.toHaveBeenCalled()
  })

  test('每轮现读当前 app.imageGen:运行期替换 registry 后新配置立即生效', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const seenConfigs: unknown[] = []
    vi.spyOn(ImageGenService.prototype, 'advanceRunningJobs').mockImplementation(function (
      this: ImageGenService,
    ) {
      seenConfigs.push((this as unknown as { deps: { config: unknown } }).deps.config)
      return Promise.resolve(0)
    })
    const rt = await runtime({
      dataDir: join(tmp, 'data'),
      env: {},
      enableJobSweep: true,
      jobSweepIntervalMs: 25,
    })
    // 模拟设置页热更新后整对象替换(快照式实现会仍持有旧引用)。
    const replaced = { providers: new Map(), defaultProvider: 'late-bound' }
    ;(rt.app as unknown as { imageGen: unknown }).imageGen = replaced
    await sleep(80)
    expect(seenConfigs.length).toBeGreaterThanOrEqual(1)
    expect(seenConfigs[seenConfigs.length - 1]).toBe(replaced)
  })
})

describe('createServerRuntime:close()', () => {
  test('幂等:重复调用都 resolve;sqlite 连接已释放', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const rt = await runtime({ dataDir: join(tmp, 'data'), env: {} })
    await rt.close()
    await expect(rt.close()).resolves.toBeUndefined()
    const client = (rt.app.db as unknown as { $client: { open: boolean } }).$client
    expect(client.open).toBe(false)
  })
})

describe('listenOptionsFromEnv', () => {
  test('默认值 {host: 127.0.0.1, port: 8787}', () => {
    expect(listenOptionsFromEnv({})).toEqual({ host: '127.0.0.1', port: 8787 })
  })

  test('HOST/PORT 覆盖', () => {
    expect(listenOptionsFromEnv({ HOST: '0.0.0.0', PORT: '9000' })).toEqual({ host: '0.0.0.0', port: 9000 })
  })

  test('PORT=0 允许(随机端口)', () => {
    expect(listenOptionsFromEnv({ PORT: '0' })).toEqual({ host: '127.0.0.1', port: 0 })
  })

  test('空 PORT 视为未设置,回落默认', () => {
    expect(listenOptionsFromEnv({ PORT: '' })).toEqual({ host: '127.0.0.1', port: 8787 })
  })

  test.each([['abc'], ['-1'], ['65536'], ['1.5']])('非法 PORT %s 抛错', (port) => {
    expect(() => listenOptionsFromEnv({ PORT: port })).toThrow(/invalid PORT/i)
  })
})

describe('localCliEnv', () => {
  test('enables Magpie for the single-machine CLI and preserves an explicit override', () => {
    expect(localCliEnv({ DATA_DIR: './data' })).toMatchObject({
      DATA_DIR: './data',
      MAGPIE_ENABLED: '1',
    })
    expect(localCliEnv({ MAGPIE_ENABLED: '0' })).toMatchObject({ MAGPIE_ENABLED: '0' })
    expect(localCliEnv({ MAGPIE_ENABLED: '' })).toMatchObject({ MAGPIE_ENABLED: '1' })
  })

  test('the local CLI settings view exposes Magpie before a key is entered', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const rt = await runtime({ dataDir: join(tmp, 'data'), env: localCliEnv({}) })
    const res = await rt.app.inject({ url: '/api/settings/providers' })
    expect(res.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
      id: 'magpie',
      defaultModel: 'group/deepseek-flash',
    }))
  })
})

describe('createServerRuntime:应用版本信息', () => {
  test('APP_VERSION/APP_RUNTIME 经 env 传到 /api/app-info', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const rt = await runtime({
      dataDir: join(tmp, 'data'),
      env: { APP_VERSION: '1.2.3', APP_RUNTIME: 'desktop' },
    })
    const res = await rt.app.inject({ method: 'GET', url: '/api/app-info' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ version: '1.2.3', runtime: 'desktop' })
  })

  test('未配置时回落 0.0.0 / web', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const rt = await runtime({ dataDir: join(tmp, 'data'), env: {} })
    const res = await rt.app.inject({ method: 'GET', url: '/api/app-info' })
    expect(res.json()).toEqual({ version: '0.0.0', runtime: 'web' })
  })
})
