import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { createImageGenProvidersFromEnv } from '../src/imagegen/index.js'
import { ImageGenService } from '../src/imagegen/service.js'
import type { ImageGenRequest } from '../src/imagegen/types.js'
import { LIBTV_MCP_URL } from '../src/libtv/client.js'
import { buildServer } from '../src/server.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const projectId = '95336c8227484b99a408e3a32341c9ff'
const uploadUrl = 'https://test.oss-cn-beijing.aliyuncs.com/input?partNumber=1'
const outputs = ['https://cdn.liblib.cloud/image.png', 'https://cdn.liblib.cloud/image.webp']
const request: ImageGenRequest = {
  prompt: 'A lighthouse in a storm',
  mode: 'text_to_image',
  size: { width: 2048, height: 1152 },
  n: 2,
  idempotencyKey: 'dreamloom-image-job',
  references: [],
  options: {},
}

const env = { LIBTV_ACCESS_TOKEN: 'test-token', LIBTV_PROJECT_ID: projectId }

function fixture({
  project = projectId, canvasRun = true, outputUrls = outputs, disconnect = false,
} = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const http = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url) === uploadUrl) return new Response(null, { status: 200 })
    if (outputs.includes(String(url))) {
      return new Response(String(url), { headers: { 'content-type': `image/${String(url).split('.').pop()}` } })
    }
    expect(url).toBe(LIBTV_MCP_URL)
    const rpc = JSON.parse(String(init?.body))
    if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 })
    const { name, arguments: args } = rpc.params
    if (name) calls.push({ name, args })
    let result: Record<string, unknown>
    switch (name) {
      case undefined: result = { protocolVersion: '2025-06-18' }; break
      case 'doctor': result = { executionAdmission: { canvasRun } }; break
      case 'target_project': result = { canEdit: true }; break
      case 'get_model': result = { inputContract: { model: args.model, parameterSchemas: {
        generate: { properties: {
          count: { enum: [1, 2, 4] }, ratio: { enum: ['1:1', '16:9'] }, quality: { enum: ['1.5K', '2K', '3K'] },
        } },
      } } }; break
      case 'generation_submit':
        if (disconnect && calls.filter((call) => call.name === name).length === 1) throw new TypeError('fetch failed')
        result = { task_id: 'task-text' }
        break
      case 'upload_ticket': result = {
        originAllowed: true, uploadId: 'upload-1', path: 'media/input', parts: [{ url: uploadUrl, partNumber: 1 }],
      }; break
      case 'upload_complete': result = { file_ref: 'file-1' }; break
      case 'upload_media': result = { status: 'completed', nodeId: 'image-reference' }; break
      case 'create_node': result = { generation: { task_id: 'task-edit' } }; break
      case 'task_status': result = args.task_id === 'task-running'
        ? { task: { state: 'running' } }
        : { task: { state: 'succeeded', nodeId: 'image-output' } }; break
      case 'read_node': result = { node: { data: { url: outputUrls } } }; break
      default: throw new Error(`Unexpected LibTV tool ${name}`)
    }
    return Response.json({
      jsonrpc: '2.0', id: rpc.id, result: name ? { structuredContent: result } : result,
    })
  })
  vi.stubGlobal('fetch', http)
  return {
    provider: createImageGenProvidersFromEnv({ ...env, LIBTV_PROJECT_ID: project }).providers.get('libtv')!,
    calls,
    http,
  }
}

describe('LibTV Seedream', () => {
  test('registers the verified models when both credentials and canvas are configured', () => {
    expect(createImageGenProvidersFromEnv({ LIBTV_ACCESS_TOKEN: env.LIBTV_ACCESS_TOKEN }).providers.has('libtv')).toBe(false)
    const config = createImageGenProvidersFromEnv({ ...env, IMAGE_GEN_DEFAULT_PROVIDER: 'libtv' })
    expect(config.defaultProvider).toBe('libtv')
    expect(config.providers.get('libtv')?.models?.map(({ id }) => id)).toEqual([
      'doubao-seedream-5-5', 'doubao-seedream-5-0-pro', 'seedream-5', 'jimeng-4.6', 'seedream-4.5', 'seedream-4',
    ])
  })

  test('submits the exact image count and recovers a disconnect with identical arguments', async () => {
    try {
      const { provider, calls } = fixture({ disconnect: true })
      await expect(provider.generate(request)).resolves.toEqual({
        kind: 'pending', providerTaskId: `${projectId}:task-text`,
      })
      const submissions = calls.filter(({ name }) => name === 'generation_submit')
      expect(submissions).toHaveLength(2)
      expect(submissions[0]?.args).toEqual({
        project_id: projectId, idempotency_key: request.idempotencyKey, kind: 'image',
        request: { model: 'doubao-seedream-5-5', prompt: request.prompt, params: { count: 2, ratio: '16:9', quality: '2K' } },
      })
      expect(submissions[1]).toEqual(submissions[0])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('uploads the original image bytes and references the resulting canvas node for an edit', async () => {
    try {
      const { provider, calls, http } = fixture()
      const data = Buffer.from('reference image')
      await expect(provider.generate({ ...request, n: 1, mode: 'edit', references: [{ data, mimeType: 'image/png' }] }))
        .resolves.toEqual({ kind: 'pending', providerTaskId: `${projectId}:task-edit` })
      expect(calls.at(-1)).toMatchObject({ name: 'create_node', args: {
        nodeType: 'image', left: ['image-reference'], run: true, idempotencyKey: request.idempotencyKey,
        prompt: expect.stringContaining('{{Node image-reference}}'),
        params: { count: 1 },
      } })
      const put = http.mock.calls.find(([url]) => url === uploadUrl)
      expect(put?.[1]).toMatchObject({ method: 'PUT', body: data })
      expect([...new Headers(put?.[1]?.headers)]).toEqual([])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('rejects unsupported counts and masks before submitting and checks canvas admission before uploading', async () => {
    try {
      const { provider, calls } = fixture({ canvasRun: false })
      const reference = { data: Buffer.from('reference'), mimeType: 'image/png' }
      await expect(provider.generate({ ...request, n: 3 })).rejects.toThrow(/1, 2 or 4/)
      await expect(provider.generate({ ...request, mask: reference })).rejects.toThrow(/mask/i)
      expect(calls).toEqual([])
      await expect(provider.generate({ ...request, mode: 'edit', references: [reference] })).rejects.toThrow(/canvas generation is disabled/)
      expect(calls.map(({ name }) => name)).toEqual(['doctor'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('polls the original canvas and downloads all result images with their own MIME types', async () => {
    try {
      const { provider, calls } = fixture({ project: 'ede87228ed2242778824317ae83fd5ab' })
      const running = `${projectId}:task-running`
      await expect(provider.checkTask!(running)).resolves.toEqual({ kind: 'pending', providerTaskId: running })
      await expect(provider.checkTask!(`${projectId}:task-edit`)).resolves.toEqual({
        kind: 'completed',
        images: [
          { data: Buffer.from(outputs[0]!), mimeType: 'image/png' },
          { data: Buffer.from(outputs[1]!), mimeType: 'image/webp' },
        ],
      })
      expect(calls.at(-1)).toEqual({ name: 'read_node', args: { projectId, node: 'image-output' } })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('rejects an output hosted outside approved LibTV domains without fetching it', async () => {
    try {
      const url = 'https://untrusted.example/image.png'
      const { provider, http } = fixture({ outputUrls: [url] })
      await expect(provider.checkTask!(`${projectId}:task-edit`)).rejects.toThrow(/invalid output URL/)
      expect(http.mock.calls.some(([input]) => input === url)).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('runs an image job from local asset bytes and stores the completed outputs', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dreamloom-libtv-image-'))
    const { calls } = fixture()
    let app: Awaited<ReturnType<typeof buildServer>> | undefined
    try {
      app = await buildServer({
        dbPath: ':memory:',
        assetStorage: createLocalObjectStorage(directory),
        providerEnv: env,
        imageGen: createImageGenProvidersFromEnv(env),
      })
      const dramaId = 'libtv-image-tests'
      await registerTestDramas(app, [dramaId])
      const reference = await storeAsset(app, {
        dramaId, type: 'prop_image', mimeType: 'image/png', buffer: Buffer.from('local reference'),
      })
      const base = `/api/dramas/${dramaId}`
      const payload = {
        provider: 'libtv', model: 'doubao-seedream-5-5', prompt: request.prompt,
        targetAssetType: 'prop_image', mode: 'image_to_image', referenceAssetIds: [reference.assetId],
      }
      const rejected = await app.inject({ method: 'POST', url: `${base}/image-gen/jobs`, payload: { ...payload, n: 3 } })
      expect(rejected.statusCode).toBe(400)
      expect(calls).toEqual([])
      const submitted = await app.inject({ method: 'POST', url: `${base}/image-gen/jobs`, payload: { ...payload, n: 2 } })
      expect(submitted.statusCode).toBe(200)
      const { id } = submitted.json().job
      await new ImageGenService({ db: app.db, storage: app.storage, config: app.imageGen, events: app.events }).advanceRunningJobs()
      const finished = await app.inject(`${base}/image-gen/jobs/${id}`)
      expect(finished.json().job.status).toBe('succeeded')
      expect(finished.json().job.assetIds).toHaveLength(2)
      const asset = await app.inject(`${base}/assets/${finished.json().job.assetIds[0]}`)
      expect(asset.headers['content-type']).toBe('image/png')
      expect(asset.body).toBe(outputs[0])
    } finally {
      await app?.close()
      vi.unstubAllGlobals()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
