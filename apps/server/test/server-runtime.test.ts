import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3, MockLanguageModelV4 } from 'ai/test'
import { createOpenAILlmProvider } from '@dreamloom/agent-runtime/agent/llm/openai'
import type { CameraAgentCapability, CameraAgentExecutor } from '@dreamloom/script-core'
import { ImageGenService } from '../src/imagegen/service.js'
import { VideoGenService } from '../src/videogen/service.js'
import { createServerRuntime, listenOptionsFromEnv, localCliEnv } from '../src/runtime.js'
import type { ServerRuntime } from '../src/runtime.js'
import { dramaMembers } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { storeAsset } from '../src/storage/assets.js'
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

  test('consolidates historical media and switches the database, key, and objects together on restart', async () => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dreamloom-runtime-')))
    const dataDir = join(tmp, 'data')
    const currentAssets = join(dataDir, 'assets')
    const oldMedia = join(tmp, 'old media')
    const otherMedia = join(tmp, 'other media')
    const directory = join(tmp, '新数据')
    for (const dir of [currentAssets, oldMedia, otherMedia, directory]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(dataDir, 'media-storage.json'), JSON.stringify([oldMedia, currentAssets, otherMedia]))
    writeFileSync(join(currentAssets, 'duplicate.png'), 'older')
    writeFileSync(join(oldMedia, 'duplicate.png'), 'preferred')
    writeFileSync(join(otherMedia, 'old.png'), 'original')
    const options = { dataDir, env: localCliEnv({}), enableJobSweep: false }
    const url = '/api/settings/data-root'
    const rt = await runtime(options)

    expect((await rt.app.inject({ url: '/api/app-info' })).json().dataRoot).toBe(true)
    expect((await rt.app.inject({ url })).json()).toMatchObject({ directory: dataDir, pendingDirectory: null })
    expect(readFileSync(join(currentAssets, 'old.png'), 'utf8')).toBe('original')
    expect(readFileSync(join(currentAssets, 'duplicate.png'), 'utf8')).toBe('preferred')
    const created = await rt.app.inject({ method: 'POST', url: '/api/dramas', payload: { name: '迁移剧目' } })
    expect(created.statusCode).toBe(201)
    const settingsKey = readFileSync(join(dataDir, 'provider-settings.key'))
    const libtvCredential = JSON.stringify({ clientId: 'libtv-test' })
    writeFileSync(join(dataDir, 'libtv-oauth.json'), libtvCredential, { mode: 0o600 })

    const saved = await rt.app.inject({ method: 'PUT', url, payload: { directory } })
    expect(saved.statusCode).toBe(200)
    expect(saved.json()).toMatchObject({ directory: dataDir, pendingDirectory: directory })
    expect(existsSync(join(directory, 'app.db'))).toBe(false)
    await rt.app.storage.put('after-save.png', Buffer.from('after'), 'image/png')
    await rt.app.storage.delete('duplicate.png')
    await rt.close()

    const restarted = await runtime(options)
    expect((await restarted.app.inject({ url })).json()).toMatchObject({ directory, pendingDirectory: null })
    expect((await restarted.app.inject({ url: '/api/dramas' })).body).toContain(created.json().id)
    expect(readFileSync(join(directory, 'provider-settings.key'))).toEqual(settingsKey)
    expect(existsSync(join(directory, 'libtv-oauth.json'))).toBe(false)
    expect(readFileSync(join(dataDir, 'libtv-oauth.json'), 'utf8')).toBe(libtvCredential)
    expect(readFileSync(join(directory, 'assets', 'after-save.png'), 'utf8')).toBe('after')
    expect(await restarted.app.storage.get('old.png')).toEqual(Buffer.from('original'))
    expect(await restarted.app.storage.get('duplicate.png')).toBeNull()
    expect(existsSync(join(dataDir, 'app.db'))).toBe(true)
    await expect(createServerRuntime(options)).rejects.toThrow('already in use')
    await expect(createServerRuntime({ ...options, dataDir: directory })).rejects.toThrow('already in use')
    await restarted.close()

    const networked = await runtime({ ...options, env: localCliEnv({ HOST: '0.0.0.0' }) })
    expect((await networked.app.inject({ url })).statusCode).toBe(404)
    expect(await networked.app.storage.get('old.png')).toEqual(Buffer.from('original'))
  })

  test('keeps using the source if the destination becomes populated before restart', async () => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dreamloom-runtime-')))
    const options = { dataDir: join(tmp, 'data'), env: localCliEnv({}), enableJobSweep: false }
    const directory = join(tmp, 'destination')
    mkdirSync(directory)
    const url = '/api/settings/data-root'
    const rt = await runtime(options)
    await rt.app.storage.put('still-here.png', Buffer.from('source'), 'image/png')
    expect((await rt.app.inject({ method: 'PUT', url, payload: { directory } })).statusCode).toBe(200)
    await rt.close()
    writeFileSync(join(directory, 'keep.txt'), 'keep')

    const restarted = await runtime(options)
    expect((await restarted.app.inject({ url })).json()).toMatchObject({
      directory: options.dataDir, pendingDirectory: directory, migrationFailed: true,
    })
    expect(await restarted.app.storage.get('still-here.png')).toEqual(Buffer.from('source'))
    expect(readFileSync(join(directory, 'keep.txt'), 'utf8')).toBe('keep')
    expect(existsSync(join(directory, 'app.db'))).toBe(false)
    const cancelled = await restarted.app.inject({ method: 'PUT', url, payload: { directory: options.dataDir } })
    expect(cancelled.json()).toMatchObject({ pendingDirectory: null, migrationFailed: false })
  })

  test('keeps the current root when legacy media is offline and retries when it returns', async () => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dreamloom-runtime-')))
    const dataDir = join(tmp, 'data')
    const offline = join(tmp, 'offline')
    const destination = join(tmp, 'destination')
    mkdirSync(dataDir)
    mkdirSync(destination)
    writeFileSync(join(dataDir, 'media-storage.json'), JSON.stringify([offline]))
    const options = { dataDir, env: localCliEnv({}), enableJobSweep: false }
    const url = '/api/settings/data-root'
    const rt = await runtime(options)
    expect((await rt.app.inject({ url })).json()).toMatchObject({ directory: dataDir, migrationFailed: true })
    expect((await rt.app.inject({ method: 'PUT', url, payload: { directory: destination } })).statusCode).toBe(200)
    await rt.close()

    mkdirSync(offline)
    writeFileSync(join(offline, 'restored.png'), 'restored')
    const restarted = await runtime(options)
    expect((await restarted.app.inject({ url })).json()).toMatchObject({
      directory: destination, pendingDirectory: null, migrationFailed: false,
    })
    expect(readFileSync(join(destination, 'assets', 'restored.png'), 'utf8')).toBe('restored')
  })

  test('rejects populated and overlapping directories and cross-origin changes', async () => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dreamloom-runtime-')))
    const dataDir = join(tmp, 'data')
    const rt = await runtime({ dataDir, env: localCliEnv({}) })
    const url = '/api/settings/data-root'
    const directory = join(tmp, 'documents')
    mkdirSync(directory)
    writeFileSync(join(directory, 'keep.txt'), 'keep')
    const headers = { host: 'localhost:5173' }
    const invalid = await rt.app.inject({ method: 'PUT', url, headers, payload: { directory } })
    expect(invalid.statusCode).toBe(400)
    expect(invalid.json().error.code).toBe('DATA_ROOT_NOT_EMPTY')
    expect((await rt.app.inject({ url, headers })).json().directory).toBe(dataDir)
    expect(readFileSync(join(directory, 'keep.txt'), 'utf8')).toBe('keep')
    const overlap = await rt.app.inject({ method: 'PUT', url, headers, payload: { directory: join(dataDir, 'assets') } })
    expect(overlap.json().error.code).toBe('DATA_ROOT_OVERLAP')

    const denied = await rt.app.inject({
      method: 'PUT', url, headers: { ...headers, origin: 'https://example.com' }, payload: { directory },
    })
    expect(denied.statusCode).toBe(403)
  })

  test.each([{}, { ASSET_STORAGE: 's3', S3_BUCKET: 'hosted-assets', ASSET_DIR_CONFIGURABLE: '1' }])(
    'does not expose root settings for unmanaged storage (%j)', async (env) => {
      tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
      const rt = await runtime({ dataDir: join(tmp, 'data'), env })
      expect((await rt.app.inject({ url: '/api/app-info' })).json()).not.toHaveProperty('dataRoot')
      expect((await rt.app.inject({ url: '/api/settings/data-root' })).statusCode).toBe(404)
      expect((await rt.app.inject({
        method: 'PUT', url: '/api/settings/data-root', payload: { directory: tmp },
      })).statusCode).toBe(404)
    },
  )

  test.each([
    { guarded: true, revoke: false }, { guarded: false, revoke: false }, { guarded: true, revoke: true },
  ])('Camera Studio requires a guarded window and current editor access (guarded: $guarded, revoked: $revoke)', async ({ guarded, revoke }) => {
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
        if (inspectTool && revoke) {
          await rt.app.db.update(dramaMembers).set({ role: 'viewer' }).where(eq(dramaMembers.dramaId, dramaId))
        }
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
        expect.any(AbortSignal),
      )
      if (revoke) {
        expect(executeCameraCommand).not.toHaveBeenCalled()
        expect(chat.body).toContain('EDITOR_UNAVAILABLE')
        return
      }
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

  test('transfers a browser chat from the catalog to a copied scene before accepting edits', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const rt = await runtime({ dataDir: join(tmp, 'data'), env: {}, enableJobSweep: false })
    const dramaId = 'web-stage-copy'
    const base = `/api/dramas/${dramaId}`
    const url = `${base}/stage-agent`
    const origin = { host: 'dreamloom.example', origin: 'https://dreamloom.example' }
    const editorHeader = 'x-dreamloom-camera-editor'
    await registerTestDramas(rt.app, [dramaId, 'other-web-stage'])
    async function createStage(baseUrl: string, name: string) {
      return (await rt.app.inject({ method: 'POST', url: `${baseUrl}/scenes3d`, payload: { name } })).json().scene
    }
    const source = await createStage(base, 'Dock')
    const foreign = await createStage('/api/dramas/other-web-stage', 'Foreign stage')
    const { session } = (await rt.app.inject({ method: 'POST', url: `${base}/agent/sessions`, payload: {} })).json()
    let copyId: string
    let step = 0
    const names: string[] = []
    const operation = { type: 'placePrimitive', kind: 'box', name: 'Rain shelter', position: { x: 0, y: 0, z: 0 } }
    const model = new MockLanguageModelV4({
      async doStream(options) {
        if (step === 2) {
          const { scenes } = (await rt.app.inject(`${base}/scenes3d`)).json()
          copyId = scenes.find((scene: { sourceSceneId?: string }) => scene.sourceSceneId === source.id)?.id
          expect(copyId).toBeTruthy()
        }
        const name = ['list_camera_studio_scenes', 'duplicate_camera_studio_scene', 'open_camera_studio_scene',
          'inspect_camera_studio', 'edit_camera_studio_stage'][step++]
        if (name) {
          expect(options.tools?.map((tool) => tool.name)).toContain(name)
          names.push(name)
        }
        const input = name === 'duplicate_camera_studio_scene' ? { sourceSceneId: source.id, name: 'Rainy dock' }
          : name === 'open_camera_studio_scene' ? { sceneId: copyId, showInUI: true }
          : name === 'inspect_camera_studio' ? { sceneId: copyId }
          : name === 'edit_camera_studio_stage' ? { sceneId: copyId, expectedRevision: 1, operation } : {}
        return { stream: simulateReadableStream({ chunks: [
          ...(name ? [{ type: 'tool-call', toolCallId: name, toolName: name, input: JSON.stringify(input) } as const] : []),
          {
            type: 'finish', finishReason: name ? { unified: 'tool-calls', raw: 'tool_calls' } : { unified: 'stop', raw: 'stop' },
            usage: { inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 1, text: undefined, reasoning: undefined } },
          },
        ] }) }
      },
    })
    rt.app.agentLlm = { defaultProvider: 'mock', providers: new Map([['mock', {
      id: 'mock', capabilities: { models: ['mock-1'], toolCalling: true }, model: () => model,
    }]]) }

    let editorId = ''
    const pending: Promise<void>[] = []
    const send = (payload: object, headers = origin) => rt.app.inject({
      method: 'POST', url, headers: { ...headers, [editorHeader]: editorId }, payload,
    })
    const socket = await rt.app.injectWS(url, { headers: origin }, { onInit(client) {
      client.on('message', (data: Buffer) => {
        const event = JSON.parse(String(data))
        if (event.type === 'ready') editorId = event.editorId
        if (event.type !== 'command') return
        pending.push((async () => {
          const { id, sceneId, command } = event.request
          expect(sceneId).toBe(copyId)
          if (command.type === 'openStage') {
            expect((await send({ type: 'scene', sceneId: foreign.id })).statusCode).toBe(404)
            expect((await send({ type: 'scene', sceneId }, { ...origin, origin: 'https://other.example' })).statusCode).toBe(404)
            expect((await send({ id, result: { type: 'openStage', sceneId, name: 'Rainy dock' } })).statusCode).toBe(409)
            expect((await send({ type: 'scene', sceneId })).statusCode).toBe(204)
            expect((await send({ id, result: { type: 'openStage', sceneId, name: 'Rainy dock' } })).statusCode).toBe(204)
          } else if (command.type === 'inspect') {
            expect((await send({ id, result: { type: 'inspect', sceneId, name: 'Rainy dock', revision: 1, activeCameraId: null, cameras: [] } })).statusCode).toBe(204)
          } else if (command.type === 'editStage') {
            expect((await send({ id, result: { type: 'editStage', sceneId, revision: 2, operation: { ...operation, objectId: 'model:Rain shelter' } } })).statusCode).toBe(204)
          }
        })())
      })
    } })
    try {
      await vi.waitFor(() => expect(editorId).toBeTruthy())
      const chat = await rt.app.inject({
        method: 'POST', url: `${base}/agent/chat`, headers: { ...origin, [editorHeader]: editorId },
        payload: { sessionId: session.id, messages: [{ id: 'copy-web', role: 'user', parts: [{ type: 'text', text: 'Copy Dock, open the copy on screen and edit it' }] }] },
      })
      await Promise.all(pending)
      expect(names).toHaveLength(5)
      expect(chat.body).toContain('model:Rain shelter')
      expect(chat.body).not.toContain('EDITOR_UNAVAILABLE')
    } finally {
      socket.terminate()
    }
  })

  test('keeps a browser stage connection scoped to its authenticated user and editor role', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const rt = await runtime({
      dataDir: join(tmp, 'data'), env: {}, enableJobSweep: false,
      principalProvider: { async resolve(request) {
        return { userId: String(request.headers['x-test-user'] ?? LOCAL_USER_ID), actorType: 'user', scopes: [] }
      } },
    })
    const dramaId = 'web-stage-membership'
    const url = `/api/dramas/${dramaId}/stage-agent`
    const headers = { host: 'dreamloom.example', origin: 'https://dreamloom.example' }
    await registerTestDramas(rt.app, [dramaId])
    await rt.app.db.insert(dramaMembers).values([
      { dramaId, userId: 'another-editor', role: 'editor', createdAt: 1 },
      { dramaId, userId: 'viewer', role: 'viewer', createdAt: 1 },
    ])
    expect((await rt.app.inject({ url, headers: { ...headers, 'x-test-user': 'viewer' } })).statusCode).toBe(403)
    expect((await rt.app.inject({ url, headers: { ...headers, 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403)

    let editorId = ''
    const socket = await rt.app.injectWS(url, { headers }, { onInit(client) {
      client.on('message', (data: Buffer) => {
        const event = JSON.parse(String(data))
        if (event.type === 'ready') editorId = event.editorId
      })
    } })
    try {
      await vi.waitFor(() => expect(editorId).toBeTruthy())
      const announce = (userId: string) => rt.app.inject({
        method: 'POST', url, headers: { ...headers, 'x-test-user': userId, 'x-dreamloom-camera-editor': editorId },
        payload: { type: 'scene', sceneId: null },
      })
      expect((await announce('another-editor')).statusCode).toBe(404)
      expect((await announce(LOCAL_USER_ID)).statusCode).toBe(204)
      await rt.app.db.update(dramaMembers).set({ role: 'viewer' }).where(eq(dramaMembers.userId, LOCAL_USER_ID))
      expect((await announce(LOCAL_USER_ID)).statusCode).toBe(403)
    } finally {
      socket.terminate()
    }
  })

  test.each(['vision', 'invalid-frame', 'wrong-frame-time', 'text-only'] as const)('the browser editor serves its own %s chat', async (scenario) => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const rt = await runtime({
      dataDir: join(tmp, 'data'),
      env: {},
      enableJobSweep: false,
    })
    const host = 'localhost:5173'
    const headers = { host, origin: `http://${host}` }
    const editorHeader = 'x-dreamloom-camera-editor'
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF2QAAAAASUVORK5CYII='
    const view = { position: { x: 3, y: 4, z: 5 }, target: { x: 0, y: 1, z: 0 }, fov: 40 }
    const supportsImages = scenario !== 'text-only'
    const dramaId = 'browser-camera'
    const base = `/api/dramas/${dramaId}`
    await registerTestDramas(rt.app, [dramaId])
    const { scene } = (await rt.app.inject({
      method: 'POST', url: `${base}/scenes3d`, payload: { name: 'Browser stage' },
    })).json()
    const imagesSeen: string[] = []
    const model = new MockLanguageModelV4({
      doStream: async ({ prompt, tools }) => {
        const names = tools?.map((tool) => tool.name)
        const toolResults = prompt.filter(({ role }) => role === 'tool')
        const inspect = names?.includes('inspect_camera_studio') && toolResults.length === 0
        const preview = names?.includes('preview_camera_studio_frames') && toolResults.length === 1
        if (inspect) {
          expect(names).toContain('edit_camera_studio_stage')
          expect(names).toContain('duplicate_camera_studio_scene')
          expect(names).toContain('open_camera_studio_scene')
          expect(names?.includes('preview_camera_studio_frames')).toBe(supportsImages)
          expect(names).not.toContain('export_camera_studio_video')
          expect(names).not.toContain('open_camera_studio_for_roll')
        }
        for (const message of prompt) {
          if (message.role !== 'user') continue
          for (const part of message.content) {
            if (part.type !== 'file' || part.mediaType !== 'image/png' || part.data.type !== 'data') continue
            const { data } = part.data
            imagesSeen.push(typeof data === 'string' ? data : Buffer.from(data).toString('base64'))
          }
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              ...(inspect ? [{
                type: 'tool-call', toolCallId: 'inspect-web', toolName: 'inspect_camera_studio', input: '{}',
              } as const] : []),
              ...(preview ? [{
                type: 'tool-call', toolCallId: 'preview-web', toolName: 'preview_camera_studio_frames',
                input: JSON.stringify({ sceneId: scene.id, view, timesMs: [250] }),
              } as const] : []),
              {
                type: 'finish',
                finishReason: inspect || preview
                  ? { unified: 'tool-calls', raw: 'tool_calls' }
                  : { unified: 'stop', raw: 'stop' },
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
        capabilities: {
          models: ['mock-1'], toolCalling: true,
          ...(supportsImages && { nativeFileMediaTypes: ['image/png'] }),
        },
        model: () => model,
      }]]),
    }
    const { session } = (await rt.app.inject({ method: 'POST', url: `${base}/agent/sessions`, payload: {} })).json()
    const editorUrl = `${base}/stage-agent`
    await expect(rt.app.injectWS(editorUrl, {
      headers: { ...headers, origin: 'https://example.com' },
    })).rejects.toThrow('403')

    let editorId = ''
    const commands: unknown[] = []
    const replies: Promise<{ statusCode: number }>[] = []
    const socket = await rt.app.injectWS(editorUrl, { headers }, {
      onInit(client) {
        client.on('message', (data: Buffer) => {
          const event = JSON.parse(String(data))
          if (event.type === 'ready') editorId = event.editorId
          if (event.type === 'command') {
            commands.push(event.request.command)
            const result = event.request.command.type === 'previewFrames'
              ? {
                  type: 'previewFrames', sceneId: scene.id, cameraId: null,
                  frames: [{
                    timeMs: scenario === 'wrong-frame-time' ? 500 : 250,
                    data: scenario === 'invalid-frame' ? 'bm90IGEgcG5n' : png,
                  }],
                }
              : { type: 'inspect', sceneId: scene.id, name: 'Browser stage', revision: 1, activeCameraId: null, cameras: [] }
            replies.push(rt.app.inject({
              method: 'POST', url: editorUrl, headers: { ...headers, [editorHeader]: editorId },
              payload: { id: event.request.id, result },
            }))
          }
        })
      },
    })
    const chat = (id: string, editor?: string) => rt.app.inject({
      method: 'POST', url: `${base}/agent/chat`,
      headers: { ...headers, ...(editor && { [editorHeader]: editor }) },
      payload: {
        sessionId: session.id,
        messages: [{ id, role: 'user', parts: [{ type: 'text', text: 'Inspect the current scene' }] }],
      },
    })
    try {
      await vi.waitFor(() => expect(editorId).toBeTruthy())
      expect((await rt.app.inject({
        method: 'POST', url: editorUrl, headers: { ...headers, [editorHeader]: editorId },
        payload: { type: 'scene', sceneId: scene.id },
      })).statusCode).toBe(204)
      expect((await chat('from-another-tab')).body).not.toContain('Browser stage')
      expect(commands).toEqual([])
      const response = await chat('from-editor', editorId)
      expect(response.body).toContain('Browser stage')
      expect(commands).toEqual([
        { type: 'inspect' },
        ...(supportsImages ? [{ type: 'previewFrames', sceneId: scene.id, view, timesMs: [250] }] : []),
      ])
      if (scenario === 'vision') {
        expect(response.body).toContain(`"output":{"sceneId":"${scene.id}","cameraId":null,"timesMs":[250]}`)
      } else if (supportsImages) {
        expect(response.body).toContain('"code":"COMMAND_FAILED"')
      }
      expect(imagesSeen).toEqual(scenario === 'vision' ? [png] : [])
      expect(response.body).not.toContain(png)
      expect((await Promise.all(replies)).map(({ statusCode }) => statusCode)).toEqual(commands.map(() => 204))
    } finally {
      socket.terminate()
    }
    expect((await chat('after-close', editorId)).body).not.toContain('Browser stage')
  })
})

test('Agent chat sends the stored set image to the model and saves only tool metadata', async () => {
  tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
  const rt = await runtime({ dataDir: join(tmp, 'data'), env: {} })
  const dramaId = 'set-image-chat'
  const base = `/api/dramas/${dramaId}/agent`
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF2QAAAAASUVORK5CYII='
  await registerTestDramas(rt.app, [dramaId])
  const { assetId } = await storeAsset({ db: rt.app.db, storage: rt.app.storage }, {
    dramaId, type: 'set_image', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  })
  const requests: unknown[] = []
  const provider = createOpenAILlmProvider({
    apiKey: 'test',
    baseUrl: 'https://model.example/v1',
    fetch: async (_input, init) => {
      requests.push(JSON.parse(String(init?.body)))
      const readImage = requests.length === 1
      const chunk = {
        id: 'set-image',
        object: 'chat.completion.chunk',
        choices: [{
          index: 0,
          delta: readImage ? {
            role: 'assistant',
            tool_calls: [{
              index: 0, id: 'read-set-image', type: 'function',
              function: { name: 'read_asset_image', arguments: JSON.stringify({ assetId }) },
            }],
          } : { role: 'assistant', content: '看到了布景参考图。' },
          finish_reason: readImage ? 'tool_calls' : 'stop',
        }],
      }
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })
  rt.app.agentLlm = { defaultProvider: provider.id, providers: new Map([[provider.id, provider]]) }
  const { session } = (await rt.app.inject({ method: 'POST', url: `${base}/sessions`, payload: {} })).json()
  const response = await rt.app.inject({
    method: 'POST',
    url: `${base}/chat`,
    payload: {
      sessionId: session.id,
      messages: [{ id: 'read-reference', role: 'user', parts: [{ type: 'text', text: '查看布景参考图' }] }],
    },
  })

  expect(response.statusCode).toBe(200)
  expect(response.body).toContain('看到了布景参考图')
  expect(response.body).not.toContain(png)
  expect(requests).toHaveLength(2)
  expect(requests[1]).toMatchObject({
    messages: expect.arrayContaining([expect.objectContaining({
      role: 'user',
      content: expect.arrayContaining([expect.objectContaining({
        type: 'image_url',
        image_url: { url: `data:image/png;base64,${png}` },
      })]),
    })]),
  })
  const stored = await rt.app.inject({ url: `${base}/sessions/${session.id}/messages` })
  expect(stored.statusCode).toBe(200)
  expect(stored.body).toContain(assetId)
  expect(stored.body).not.toContain(png)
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

  test('offers the implicit Magpie provider only when its default model is available', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-runtime-'))
    const { app } = await runtime({ dataDir: join(tmp, 'data'), env: localCliEnv({}) })
    await registerTestDramas(app, ['dreamloom'])
    const agentUrl = '/api/dramas/dreamloom/agent'
    let gatewayOnline = false
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (gatewayOnline && String(input) === 'http://127.0.0.1:3425/api/hello') {
        return Response.json({ name: 'magpie' })
      }
      if (gatewayOnline && String(input) === 'http://127.0.0.1:3425/v1/models') {
        return Response.json({ data: [{ id: 'group/deepseek-flash' }] })
      }
      return new Response(null, { status: 404 })
    })

    const offline = await app.inject({ url: `${agentUrl}/providers` })
    expect.soft(offline.json()).toEqual({ providers: [], defaultProvider: null })
    const { session } = (await app.inject({ method: 'POST', url: `${agentUrl}/sessions` })).json()
    const chat = await app.inject({
      method: 'POST',
      url: `${agentUrl}/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'hello', role: 'user', parts: [{ type: 'text', text: 'hello' }] }] },
    })
    expect(chat.statusCode).toBe(400)
    expect(chat.json()).toMatchObject({ error: { code: 'PROVIDER_NOT_CONFIGURED' } })

    gatewayOnline = true
    const online = await app.inject({ url: `${agentUrl}/providers` })
    expect(online.json()).toMatchObject({
      providers: [expect.objectContaining({ id: 'magpie' })],
      defaultProvider: 'magpie',
    })

    gatewayOnline = false
    const saved = await app.inject({
      method: 'PUT', url: '/api/settings/providers',
      payload: { agentLlm: { providers: { openai: { apiKey: 'openai-test-key' } } } },
    })
    expect(saved.statusCode).toBe(200)
    const withOpenAI = await app.inject({ url: `${agentUrl}/providers` })
    expect(withOpenAI.json().providers.map(({ id }: { id: string }) => id)).toEqual(['openai'])
    const selection = await app.inject({
      method: 'PATCH', url: `${agentUrl}/sessions/${session.id}`,
      payload: { modelSelection: { provider: 'magpie', model: 'group/deepseek-flash' } },
    })
    expect(selection.statusCode).toBe(400)
    expect(selection.json().error.code).toBe('AGENT_MODEL_UNAVAILABLE')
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
