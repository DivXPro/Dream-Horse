import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { base64ToBytes, bytesToBase64, createDramaSession, snapshotRowFromSession } from '@dreamloom/script-core'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { dramaMembers, dramas } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { createImageGenProvidersFromEnv } from '../src/imagegen/index.js'
import { ImageGenService } from '../src/imagegen/service.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { createVideoGenProvidersFromEnv } from '../src/videogen/index.js'

const workspaceUrl = '/api/canvas/workspace'
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

let directory: string
let app: FastifyInstance | undefined

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'dreamloom-canvas-workspace-'))
})

afterEach(async () => {
  try {
    await app?.close()
  } finally {
    app = undefined
    rmSync(directory, { recursive: true, force: true })
  }
})

test('画布目录支持并发创建、重命名和旧工作区，普通剧目保持独立', async () => {
  const server = app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(directory) })
  expect((await server.inject('/api/canvas')).json()).toEqual({ canvases: [] })
  for (const name of ['', '   ', 'a'.repeat(121)]) {
    expect((await server.inject({ method: 'POST', url: '/api/canvas', payload: { name } })).statusCode).toBe(400)
  }
  expect((await server.inject('/api/canvas')).json()).toEqual({ canvases: [] })

  const responses = await Promise.all([' 第一张 ', '第二张', '第三张'].map((name) =>
    server.inject({ method: 'POST', url: '/api/canvas', payload: { name } }),
  ))
  for (const response of responses) expect(response.statusCode, response.body).toBe(201)
  const canvases = responses.map((response) => response.json<{ id: string; name: string; createdAt: number }>())
  expect(canvases.map(({ name }) => name)).toEqual(['第一张', '第二张', '第三张'])
  expect(new Set(canvases.map(({ id }) => id)).size).toBe(3)
  for (const canvas of canvases) {
    expect(canvas).toEqual({ id: expect.stringMatching(/^canvas-[a-f0-9]{64}$/), name: expect.any(String), createdAt: expect.any(Number) })
    const snapshot = await server.inject(`/api/dramas/${canvas.id}/snapshot`)
    expect(snapshot.statusCode).toBe(200)
    const document = createDramaSession(JSON.parse(new TextDecoder().decode(base64ToBytes(snapshot.json().snapshotBytes))))
    expect(document.getEpisodeIds()).toEqual([])
  }

  const legacy = await server.inject({ method: 'POST', url: workspaceUrl })
  expect(legacy.statusCode).toBe(200)
  const legacyId = legacy.json<{ dramaId: string }>().dramaId
  const ordinary = await server.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'canvas-普通剧目' } })
  expect(ordinary.statusCode).toBe(201)
  const renamed = await server.inject({ method: 'PATCH', url: `/api/dramas/${canvases[0]!.id}`, payload: { name: ' 新名称 ' } })
  expect(renamed.statusCode, renamed.body).toBe(200)
  const listed = await server.inject('/api/canvas')
  expect(listed.statusCode).toBe(200)
  expect(listed.json().canvases).toHaveLength(4)
  expect(listed.json().canvases).toEqual(expect.arrayContaining([
    { ...canvases[0], name: '新名称' }, canvases[1], canvases[2],
    expect.objectContaining({ id: legacyId, name: 'Canvas' }),
  ]))
  expect((await server.inject('/api/dramas')).json()).toEqual({ dramas: [ordinary.json()] })
  expect((await server.inject({ method: 'POST', url: workspaceUrl })).json()).toEqual({ dramaId: legacyId })
})

test('画布目录和重命名按用户隔离', async () => {
  const server = app = await buildServer({
    dbPath: ':memory:', assetStorage: createLocalObjectStorage(directory),
    principalProvider: {
      async resolve(request) {
        const userId = request.headers.authorization === 'Bearer alice' ? 'alice'
          : request.headers.authorization === 'Bearer bob' ? 'bob' : undefined
        if (!userId) throw Object.assign(new Error('invalid bearer token'), { statusCode: 401 })
        return { userId, actorType: 'user', scopes: ['drama:read', 'drama:write'] }
      },
    },
  })
  const alice = { authorization: 'Bearer alice' }
  const bob = { authorization: 'Bearer bob' }
  expect((await server.inject({ url: '/api/canvas' })).statusCode).toBe(401)
  expect((await server.inject({ url: '/api/canvas', headers: bob })).json()).toEqual({ canvases: [] })
  const [a, b] = await Promise.all([alice, bob].map((headers) =>
    server.inject({ method: 'POST', url: '/api/canvas', headers, payload: { name: '画布', userId: 'other' } }),
  ))
  expect(a!.statusCode).toBe(201)
  expect(b!.statusCode).toBe(201)
  const aliceCanvas = a!.json<{ id: string }>()
  expect((await server.inject({ url: '/api/canvas', headers: alice })).json()).toEqual({ canvases: [a!.json()] })
  expect((await server.inject({ url: '/api/canvas', headers: bob })).json()).toEqual({ canvases: [b!.json()] })
  expect((await server.inject({ method: 'PATCH', url: `/api/dramas/${aliceCanvas.id}`, headers: bob, payload: { name: '越权' } })).statusCode).toBe(404)
  expect((await server.inject({ url: `/api/dramas/${aliceCanvas.id}/snapshot`, headers: bob })).statusCode).toBe(404)
  expect((await server.inject({ url: '/api/canvas', headers: alice })).json()).toEqual({ canvases: [a!.json()] })
  expect((await server.inject({ url: '/api/dramas', headers: alice })).json()).toEqual({ dramas: [] })
  expect((await server.inject({ url: '/api/dramas', headers: bob })).json()).toEqual({ dramas: [] })
})

test('空库并发开通只创建一个工作区，剧目目录和删除操作保留普通剧目行为', async () => {
  const server = app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(directory) })
  expect(await server.db.select().from(dramas)).toEqual([])
  const open = () => server.inject({ method: 'POST', url: workspaceUrl })
  const dramaId = `canvas-${createHash('sha256').update(LOCAL_USER_ID).digest('hex')}`
  for (const response of await Promise.all([open(), open(), open()])) {
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ dramaId })
  }
  expect(await server.db.select().from(dramas)).toEqual([expect.objectContaining({ id: dramaId, userId: LOCAL_USER_ID })])
  expect(await server.db.select().from(dramaMembers)).toEqual([
    expect.objectContaining({ dramaId, userId: LOCAL_USER_ID, role: 'owner' }),
  ])
  expect((await server.inject('/api/dramas')).json()).toEqual({ dramas: [] })

  const ordinary = await server.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'canvas-普通剧目' } })
  expect(ordinary.statusCode).toBe(201)
  expect((await server.inject('/api/dramas')).json()).toEqual({ dramas: [ordinary.json()] })

  const base = `/api/dramas/${dramaId}`
  const initial = (await server.inject(`${base}/snapshot`)).json()
  const document = createDramaSession(JSON.parse(new TextDecoder().decode(base64ToBytes(initial.snapshotBytes))))
  expect(document.getEpisodeIds()).toEqual([])
  document.addCanvasCard({ id: 'note', kind: 'text', position: { x: 5, y: 7 }, inputs: [], text: '清晨' })
  const { snapshotBytes, version, frontier, createdAt } = snapshotRowFromSession(document)
  const snapshot = { dramaId, snapshotBytes: bytesToBase64(snapshotBytes), version: bytesToBase64(version), frontier, createdAt }
  const saved = await server.inject({
    method: 'PUT', url: `${base}/snapshot`, payload: snapshot,
  })
  expect(saved.statusCode).toBe(204)
  const stage = await server.inject({ method: 'POST', url: `${base}/scenes3d`, payload: { name: '画布布景' } })
  expect(stage.statusCode).toBe(201)
  expect(stage.json().scene).toMatchObject({ dramaId, scope: 'drama' })

  const denied = await server.inject({ method: 'DELETE', url: base })
  expect(denied.statusCode).toBe(404)
  const reopened = await open()
  expect(reopened.statusCode).toBe(200)
  expect(reopened.json()).toEqual({ dramaId })
  expect((await server.inject(`${base}/snapshot`)).json()).toEqual(snapshot)
  expect((await server.inject(`${base}/scenes3d/${stage.json().scene.id}`)).json()).toEqual(stage.json())

  const removed = await server.inject({ method: 'DELETE', url: `/api/dramas/${ordinary.json<{ id: string }>().id}` })
  expect(removed.statusCode).toBe(204)
  expect((await server.inject('/api/dramas')).json()).toEqual({ dramas: [] })
})

test('工作区复用资产和生成路由，并按请求身份隔离读写', async () => {
  const provider = Fastify()
  provider.post('/api/v3/images/generations', async () => ({ data: [{ b64_json: image.toString('base64') }] }))
  provider.post('/api/v3/contents/generations/tasks', async () => ({ id: 'canvas-video-task' }))
  try {
    const env = { ARK_API_KEY: 'integration-test', ARK_BASE_URL: await provider.listen({ host: '127.0.0.1', port: 0 }) }
    const alice = { authorization: 'Bearer canvas-test-alice' }
    const bob = { authorization: 'Bearer canvas-test-bob' }
    const users = new Map([[alice.authorization, 'alice'], [bob.authorization, 'bob']])
    const server = app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(directory),
      imageGen: createImageGenProvidersFromEnv(env),
      videoGen: createVideoGenProvidersFromEnv(env),
      providerEnv: env,
      principalProvider: {
        async resolve(request) {
          const userId = users.get(request.headers.authorization ?? '')
          if (!userId) throw Object.assign(new Error('invalid bearer token'), { statusCode: 401 })
          return { userId, actorType: 'user', scopes: ['drama:read', 'drama:write'] }
        },
      },
    })

    const open = (headers: typeof alice) => server.inject({
      method: 'POST', url: workspaceUrl, headers, payload: { userId: 'untrusted-user', dramaId: 'untrusted-drama' },
    })
    expect((await server.inject({ method: 'POST', url: workspaceUrl })).statusCode).toBe(401)
    const [aliceWorkspace, bobWorkspace] = await Promise.all([open(alice), open(bob)])
    for (const response of [aliceWorkspace, bobWorkspace]) {
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ dramaId: expect.stringMatching(/^canvas-[a-f0-9]{64}$/) })
    }
    const { dramaId } = aliceWorkspace.json<{ dramaId: string }>()
    const { dramaId: bobId } = bobWorkspace.json<{ dramaId: string }>()
    expect(dramaId).not.toBe(bobId)
    expect((await open(bob)).json()).toEqual({ dramaId: bobId })
    const aliceBase = `/api/dramas/${dramaId}`
    const bobBase = `/api/dramas/${bobId}`
    expect((await server.inject({ url: bobBase, headers: bob })).statusCode).toBe(200)
    expect((await server.inject({ url: bobBase, headers: alice })).statusCode).toBe(404)

    const boundary = 'dreamloom-canvas-test'
    const uploaded = await server.inject({
      method: 'POST', url: `${aliceBase}/assets?type=production_image`,
      headers: { ...alice, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="image.png"\r\nContent-Type: image/png\r\n\r\n`),
        image,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    })
    expect(uploaded.statusCode).toBe(201)
    const { assetId } = uploaded.json<{ assetId: string }>()
    const downloaded = await server.inject({ url: `${aliceBase}/assets/${assetId}`, headers: alice })
    expect(downloaded.statusCode).toBe(200)
    expect(downloaded.rawPayload).toEqual(image)
    expect((await server.inject({ url: `${aliceBase}/assets/${assetId}`, headers: bob })).statusCode).toBe(404)
    expect((await server.inject({ url: `${bobBase}/assets/${assetId}`, headers: bob })).statusCode).toBe(404)

    const imageJobs = `${aliceBase}/image-gen/jobs`
    const imageJobBody = { prompt: '静止的灯塔', targetAssetType: 'production_image', size: { width: 2048, height: 2048 } }
    const imageJob = await server.inject({ method: 'POST', url: imageJobs, headers: alice, payload: imageJobBody })
    expect(imageJob.statusCode, imageJob.body).toBe(200)
    expect(imageJob.json().job).toMatchObject({ dramaId, status: 'queued' })
    expect((await server.inject({ method: 'POST', url: imageJobs, headers: bob, payload: imageJobBody })).statusCode).toBe(404)
    await new ImageGenService({ db: server.db, storage: server.storage, config: server.imageGen, events: server.events }).advanceRunningJobs()
    const completed = await server.inject({ url: `${imageJobs}/${imageJob.json().job.id}`, headers: alice })
    expect(completed.json().job).toMatchObject({ dramaId, status: 'succeeded', assetIds: [expect.any(String)] })
    const [generatedId] = completed.json().job.assetIds
    const generated = await server.inject({ url: `${aliceBase}/assets/${generatedId}`, headers: alice })
    expect(generated.statusCode).toBe(200)
    expect(generated.rawPayload).toEqual(image)

    const videoJobs = `${aliceBase}/video-gen/jobs`
    const videoJobBody = { prompt: '海浪拍打码头', mode: 'text_to_video', aspectRatio: '16:9', durationSec: 5, resolution: '720p' }
    const videoJob = await server.inject({ method: 'POST', url: videoJobs, headers: alice, payload: videoJobBody })
    expect(videoJob.statusCode, videoJob.body).toBe(200)
    expect(videoJob.json().job).toMatchObject({ dramaId, status: 'running' })
    expect((await server.inject({ method: 'POST', url: videoJobs, headers: bob, payload: videoJobBody })).statusCode).toBe(404)
  } finally {
    await provider.close()
  }
})

test('每个无限画布拥有独立的 Agent 会话空间', async () => {
  const server = app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(directory) })
  const first = (await server.inject({ method: 'POST', url: '/api/canvas', payload: { name: '画布一' } })).json<{ id: string }>()
  const second = (await server.inject({ method: 'POST', url: '/api/canvas', payload: { name: '画布二' } })).json<{ id: string }>()

  const createSession = async (canvasId: string) => {
    const response = await server.inject({ method: 'POST', url: `/api/dramas/${canvasId}/agent/sessions`, payload: {} })
    expect(response.statusCode, response.body).toBe(200)
    return response.json<{ session: { id: string; dramaId: string } }>().session
  }
  const firstSession = await createSession(first.id)
  const secondSession = await createSession(second.id)
  expect(firstSession.dramaId).toBe(first.id)
  expect(secondSession.dramaId).toBe(second.id)

  const list = async (canvasId: string) => {
    const response = await server.inject(`/api/dramas/${canvasId}/agent/sessions`)
    expect(response.statusCode, response.body).toBe(200)
    return response.json<{ sessions: { id: string }[] }>().sessions.map(({ id }) => id)
  }
  expect(await list(first.id)).toEqual([firstSession.id])
  expect(await list(second.id)).toEqual([secondSession.id])

  const crossCanvas = await server.inject(`/api/dramas/${first.id}/agent/sessions/${secondSession.id}/messages`)
  expect(crossCanvas.statusCode).toBe(404)
})
