import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { LIBTV_MCP_URL, LibTVClient } from '../src/libtv/client.js'
import { libtvAccessTokenFromEnv, writeLibTVCredentials } from '../src/libtv/oauth.js'
import { buildServer } from '../src/server.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { createVideoGenProvidersFromEnv } from '../src/videogen/index.js'
import { createLibTVVideoProvider } from '../src/videogen/providers/libtv.js'
import type { VideoGenRequest } from '../src/videogen/types.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const projectId = '95336c8227484b99a408e3a32341c9ff'
const uploadUrl = 'https://test.oss-cn-beijing.aliyuncs.com/media?partNumber=1'
const videoUrl = 'https://cdn.liblib.cloud/output.mp4'
const request: VideoGenRequest = {
  model: 'magi-2',
  idempotencyKey: 'dreamloom-job-01',
  prompt: 'A coastal village at dawn',
  mode: 'text_to_video',
  aspectRatio: '16:9',
  durationSec: 5,
  resolution: '1080p',
  options: {},
}

function providerFixture({ canvasRun = true, disconnectOnSubmit = false } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const http = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url) === uploadUrl) return new Response(null, { status: 200 })
    if (String(url) === videoUrl) return new Response('rendered video', { headers: { 'content-type': 'video/mp4' } })
    expect(url).toBe(LIBTV_MCP_URL)
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer example-token')
    const rpc = JSON.parse(String(init?.body))
    if (rpc.method === 'initialize') {
      return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2025-06-18' } }, {
        headers: { 'mcp-session-id': 'example-session' },
      })
    }
    expect(new Headers(init?.headers).get('mcp-session-id')).toBe('example-session')
    if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 })
    const { name, arguments: args } = rpc.params
    calls.push({ name, args })
    let result: Record<string, unknown>
    switch (name) {
      case 'doctor': result = { executionAdmission: { canvasRun } }; break
      case 'target_project': result = { projectId, canEdit: true }; break
      case 'get_model': result = { inputContract: { model: args.model, parameterSchemas: {
        generate: { properties: { ratio: {}, duration: {}, resolution: {}, count: {} } },
        reference: { properties: { ratio: {}, duration: {}, resolution: {}, count: {} } },
      } } }; break
      case 'upload_ticket': result = { originAllowed: true, path: 'media/file', uploadId: 'upload-1', parts: [
        { partNumber: 1, url: uploadUrl },
      ] }; break
      case 'upload_complete': result = { file_ref: `file-${calls.filter((call) => call.name === name).length}` }; break
      case 'upload_media': result = { status: 'completed', nodeId: `node-${args.mediaType}` }; break
      case 'generation_submit':
        if (disconnectOnSubmit && calls.filter((call) => call.name === name).length === 1) {
          throw new TypeError('fetch failed')
        }
        result = { task_id: 'task-text' }
        break
      case 'create_node': result = { nodeId: 'video-node', task_id: 'task-canvas' }; break
      case 'task_status': result = { status: 'completed', result: { videoUrl } }; break
      default: throw new Error(`Unexpected LibTV tool ${name}`)
    }
    return new Response(`event: message\ndata: ${JSON.stringify({
      jsonrpc: '2.0', id: rpc.id, result: { structuredContent: result },
    })}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  })
  const client = new LibTVClient({ accessToken: async () => 'example-token', fetchFn: http })
  return { provider: createLibTVVideoProvider(client, projectId), client, calls, http }
}

describe('LibTV video generation', () => {
  test('registers the three upstream model IDs alongside direct providers', () => {
    const config = createVideoGenProvidersFromEnv({
      ARK_API_KEY: 'ark-token', KLING_API_KEY: 'kling-token', LIBTV_ACCESS_TOKEN: 'libtv-token',
      LIBTV_PROJECT_ID: projectId,
    })
    expect([...config.providers.keys()]).toEqual(['seedance', 'kling-video', 'libtv'])
    const provider = config.providers.get('libtv')!
    expect(provider.models?.map(({ id }) => id)).toEqual(['star-video2.5', 'kling-v4', 'magi-2'])
    expect(provider.capabilitiesFor?.('magi-2').resolutions).toEqual(['1080p'])
  })

  test('submits a text job with the original key and reads the durable result', async () => {
    const { provider, client, calls } = providerFixture()
    const task = await provider.generate(request)
    expect(task.kind).toBe('pending')
    if (task.kind !== 'pending') throw new Error('Expected an asynchronous LibTV task')
    expect(calls.at(-1)).toEqual({ name: 'generation_submit', args: {
      project_id: projectId,
      idempotency_key: request.idempotencyKey,
      kind: 'video',
      request: { model: 'magi-2', prompt: request.prompt, params: { ratio: '16:9', duration: 5, resolution: '1080p', count: 1 } },
    } })
    const changed = createLibTVVideoProvider(client, 'ede87228ed2242778824317ae83fd5ab')
    expect(await changed.checkTask(task.providerTaskId)).toEqual({
      kind: 'completed', videos: [{ mimeType: 'video/mp4', data: Buffer.from('rendered video') }],
    })
    expect(calls.at(-1)).toEqual({ name: 'task_status', args: { project_id: projectId, task_id: 'task-text' } })
  })

  test('uploads image and video bytes and connects their canvas nodes', async () => {
    const { provider, calls, http } = providerFixture()
    const reference = Buffer.from('local reference')
    await expect(provider.generate({
      ...request,
      referenceImages: [{ mimeType: 'image/png', data: reference }],
      referenceVideos: [{ mimeType: 'video/mp4', data: reference, role: 'feature' }],
    })).resolves.toMatchObject({ kind: 'pending' })
    expect(calls.at(-1)).toMatchObject({ name: 'create_node', args: {
      projectId,
      idempotencyKey: request.idempotencyKey,
      nodeType: 'video',
      intent: 'reference',
      left: ['node-image', 'node-video'],
      run: true,
    } })
    const puts = http.mock.calls.filter(([url]) => String(url) === uploadUrl)
    expect(puts).toHaveLength(2)
    for (const [, init] of puts) {
      expect(init).toMatchObject({ method: 'PUT', body: reference })
      expect([...new Headers(init?.headers)]).toEqual([])
    }
  })

  test('surfaces the canvas execution restriction before uploading references', async () => {
    const { provider, calls } = providerFixture({ canvasRun: false })
    await expect(provider.generate({
      ...request, referenceVideos: [{ mimeType: 'video/mp4', data: Buffer.from('clip'), role: 'feature' }],
    })).rejects.toThrow(/canvas generation is disabled/i)
    expect(calls.map(({ name }) => name)).toEqual(['doctor'])
  })

  test('recovers a disconnected submission with the identical idempotency key and arguments', async () => {
    const { provider, calls } = providerFixture({ disconnectOnSubmit: true })
    await expect(provider.generate(request)).resolves.toEqual({ kind: 'pending', providerTaskId: `${projectId}:task-text` })
    const attempts = calls.filter(({ name }) => name === 'generation_submit')
    expect(attempts).toHaveLength(2)
    expect(attempts[1]).toEqual(attempts[0])
  })

  test('refreshes the token once across concurrent provider requests and saves the rotated token', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dreamloom-libtv-'))
    const path = join(directory, 'oauth.json')
    const refresh = vi.fn(async () => Response.json({
      access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600,
    }))
    vi.stubGlobal('fetch', refresh)
    try {
      await writeLibTVCredentials(path, {
        accessToken: 'expired', refreshToken: 'old-refresh', clientId: 'client-1', expiresAt: 0,
      })
      const getAccessToken = libtvAccessTokenFromEnv({ LIBTV_OAUTH_FILE: path })!
      await expect(Promise.all([getAccessToken(), getAccessToken()])).resolves.toEqual(['new-access', 'new-access'])
      expect(refresh).toHaveBeenCalledTimes(1)
      expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
        accessToken: 'new-access', refreshToken: 'new-refresh', clientId: 'client-1',
      })
    } finally {
      vi.unstubAllGlobals()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('submits a job using locally stored media with no public asset URL', async () => {
    const { calls, http } = providerFixture()
    const directory = await mkdtemp(join(tmpdir(), 'dreamloom-libtv-'))
    const env = { LIBTV_ACCESS_TOKEN: 'example-token', LIBTV_PROJECT_ID: projectId }
    vi.stubGlobal('fetch', http)
    const app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(directory),
      providerEnv: env,
      videoGen: { ...createVideoGenProvidersFromEnv(env), frameExtractor: async () => null },
    })
    try {
      const dramaId = 'libtv-tests'
      await registerTestDramas(app, [dramaId])
      const reference = await storeAsset(app, {
        dramaId, type: 'shot_video', mimeType: 'video/mp4', buffer: Buffer.from('local video'),
      })
      const created = await app.inject({
        method: 'POST',
        url: `/api/dramas/${dramaId}/video-gen/jobs`,
        payload: {
          provider: 'libtv', model: 'magi-2', prompt: request.prompt, referenceVideoAssetIds: [reference.assetId],
        },
      })
      expect(created.json()).toMatchObject({ job: { status: 'running', provider: 'libtv', model: 'magi-2' } })
      expect(calls.at(-1)).toMatchObject({ name: 'create_node', args: { model: 'magi-2', left: ['node-video'] } })
    } finally {
      await app.close()
      vi.unstubAllGlobals()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
