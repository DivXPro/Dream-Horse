import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_DELEGATION_HEADER, createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import {
  bytesToBase64, createDramaSession, createEpisode, snapshotRowFromSession,
} from '@dreamloom/script-core'
import type { CameraProductionDestination, CameraProductionReceipt, DramaSession, ProductionRoll } from '@dreamloom/script-core'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { expect, onTestFinished, test, vi } from 'vitest'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
import { assets, dramaMembers } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import type { EntitiesChangedEvent } from '../src/realtime/event-bus.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { readDramaSession, readDramaUpdates } from '../src/storage/script.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const dramaId = 'camera-export-test'
const base = `/api/dramas/${dramaId}`
const rollId = 'proll_camera' as ProductionRoll['id']
const localToken = 'camera-export-test-token'
const windowHeaders = { host: '127.0.0.1:12345', 'x-dreamloom-local-token': localToken }
const { privateKey } = generateKeyPairSync('ed25519')
const sign = createAgentDelegationSigner(privateKey)
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5IoAAAAASUVORK5CYII=', 'base64')
const webm = Buffer.from('1a45dfa39f42868101', 'hex')
const mp4 = Buffer.from('000000186674797069736f6d', 'hex')

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

async function writeSnapshot(app: FastifyInstance, session: DramaSession) {
  const row = snapshotRowFromSession(session)
  return app.inject({
    method: 'PUT', url: `${base}/snapshot`, headers: windowHeaders,
    payload: { ...row, snapshotBytes: bytesToBase64(row.snapshotBytes), version: bytesToBase64(row.version) },
  })
}

async function appendUpdate(app: FastifyInstance, session: DramaSession, version: Uint8Array) {
  return app.inject({
    method: 'POST', url: `${base}/updates`, headers: windowHeaders,
    payload: { updates: [{ bytes: bytesToBase64(session.exportUpdateFrom(version)), createdAt: Date.now() }] },
  })
}

async function fixture({ maxUploadBytes }: { maxUploadBytes?: number } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'dreamloom-camera-exports-'))
  const files = createLocalObjectStorage(directory)
  const storage = { ...files }
  let active = true
  let app: FastifyInstance | undefined
  onTestFinished(async () => {
    try {
      await app?.close()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
  const cameraTurnId = randomUUID()
  const server = app = await buildServer({
    dbPath: ':memory:',
    assetStorage: storage,
    localApiToken: localToken,
    cameraStudio: () => async () => { throw new Error('Unexpected Camera Studio call') },
    remoteAgent: { origin: () => undefined, privateKey, isCameraTurnActive: (turnId) => active && turnId === cameraTurnId },
    ...(maxUploadBytes === undefined ? {} : { maxUploadBytes }),
  })
  await registerTestDramas(server, [dramaId])
  const { id: sessionId } = await new AgentSessionsStore(server.db).create(dramaId, LOCAL_USER_ID)
  const token = sign('app-api', { dramaId, userId: LOCAL_USER_ID, sessionId, cameraTurnId })
  const headers = { host: windowHeaders.host, [AGENT_DELEGATION_HEADER]: token }
  const stage = await server.inject({
    method: 'POST', url: `${base}/scenes3d`, headers: windowHeaders, payload: { name: 'Camera stage' },
  })
  expect(stage.statusCode).toBe(201)
  const sceneId = stage.json().scene.id as string
  const draft = createDramaSession({ dramaId, episodes: {} })
  const episodeId = createEpisode(draft, { title: 'Camera exports' })
  const scriptSceneId = draft.getEpisodeBlocks(episodeId).find((block) => block.type === 'sceneHeading')!.sceneId
  const roll = {
    id: rollId, episodeId, sceneId: scriptSceneId, order: 0, createdAt: 1,
    stageNodes: [{ id: sceneId, name: 'Camera stage', createdAt: 1 }],
  }
  draft.upsertProductionRoll(roll)
  const initial = createDramaSession(draft.exportSnapshot())
  expect((await writeSnapshot(server, initial)).statusCode).toBe(204)
  const target = { sceneId, rollId, episodeId, scriptSceneId }
  return {
    app: server, files, storage, directory, headers, initial, roll, target, sessionId,
    endTurn() { active = false },
  }
}

function multipartUpload(
  target: CameraProductionDestination, headers: Record<string, string>,
  { kind = 'image', mimeType = 'image/png', name = 'take.png', bytes = png, extraFile = false }:
    { kind?: 'image' | 'video'; mimeType?: string; name?: string; bytes?: Buffer; extraFile?: boolean } = {},
) {
  const boundary = 'camera-export-test-boundary'
  const file = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mimeType}\r\n\r\n`),
    bytes,
    Buffer.from('\r\n'),
  ]
  return {
    method: 'POST' as const,
    url: `${base}/agent/camera-exports?${new URLSearchParams({ ...target, kind })}`,
    headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([...file, ...(extraFile ? file : []), Buffer.from(`--${boundary}--\r\n`)]),
  }
}

async function expectNoExport({ app, directory }: Awaited<ReturnType<typeof fixture>>, updateCount = 0) {
  expect(await readdir(directory)).toEqual([])
  expect(await app.db.select().from(assets)).toEqual([])
  expect(await readDramaUpdates(app.db, dramaId)).toHaveLength(updateCount)
  const roll = (await readDramaSession(app.db, dramaId)).getProductionRoll(rollId)
  expect(roll?.imageNodes ?? []).toEqual([])
  expect(roll?.videoNodes ?? []).toEqual([])
}

test.each([
  { kind: 'image', mimeType: 'image/png', name: '样片.png', bytes: png },
  { kind: 'video', mimeType: 'video/webm', name: 'take.webm', bytes: webm },
  { kind: 'video', mimeType: 'video/mp4', name: 'take.mp4', bytes: mp4 },
] as const)('persists the $mimeType asset and its linked production node with one receipt', async (upload) => {
  const { app, target, headers } = await fixture()
  const events: EntitiesChangedEvent[] = []
  const unsubscribe = app.events.subscribe(dramaId, (event) => events.push(event))
  onTestFinished(unsubscribe)
  const response = await app.inject(multipartUpload(target, headers, upload))
  expect(response.statusCode, response.body).toBe(201)
  const receipt = response.json<CameraProductionReceipt>()
  expect(receipt).toEqual({ rollId, assetId: expect.any(String), nodeId: expect.stringMatching(`^${upload.kind}:`) })
  const [asset] = await app.db.select().from(assets)
  expect(asset).toMatchObject({ id: receipt.assetId, dramaId, type: `production_${upload.kind}`, mimeType: upload.mimeType })
  if (upload.kind === 'image') expect(asset).toMatchObject({ width: 1, height: 1 })
  const content = await app.inject({ url: `${base}/assets/${receipt.assetId}`, headers: windowHeaders })
  expect(content.statusCode).toBe(200)
  expect(content.rawPayload).toEqual(upload.bytes)
  const roll = (await readDramaSession(app.db, dramaId)).getProductionRoll(rollId)!
  const media = { id: receipt.nodeId.split(':')[1], name: upload.name, sourceStageId: target.sceneId }
  if (upload.kind === 'image') {
    expect(roll.imageNodes).toEqual([expect.objectContaining({ ...media, imageAssetId: receipt.assetId })])
  } else {
    expect(roll.videoNodes).toEqual([expect.objectContaining({ ...media, assetId: receipt.assetId })])
  }
  expect(events).toEqual([{
    type: 'entities.changed', dramaId, kinds: expect.arrayContaining(['assets', 'script']), sourceUserId: LOCAL_USER_ID,
  }])
})

test('rejects an export whose stage is not linked to the requested roll', async () => {
  const setup = await fixture()
  const { app, target, headers } = setup
  const stage = await app.inject({
    method: 'POST', url: `${base}/scenes3d`, headers: windowHeaders, payload: { name: 'Another stage' },
  })
  const response = await app.inject(multipartUpload({ ...target, sceneId: stage.json().scene.id }, headers))
  expect(response.statusCode).toBe(409)
  expect(response.json().error.code).toBe('PRODUCTION_DESTINATION_UNAVAILABLE')
  await expectNoExport(setup)
})

test.each([
  { invalid: 'text MIME', upload: { mimeType: 'text/plain', bytes: png } },
  { invalid: 'PNG MIME with video bytes', upload: { mimeType: 'image/png', bytes: webm } },
  { invalid: 'WebM MIME with PNG bytes', upload: { kind: 'video' as const, mimeType: 'video/webm', bytes: png } },
  { invalid: 'path in file name', upload: { name: '../take.png' } },
  { invalid: 'second file', upload: { extraFile: true } },
])('rejects an invalid upload with $invalid', async ({ upload }) => {
  const setup = await fixture()
  const response = await setup.app.inject(multipartUpload(setup.target, setup.headers, upload))
  expect(response.statusCode).toBe(400)
  await expectNoExport(setup)
})

test('rejects an export larger than the configured upload limit', async () => {
  const setup = await fixture({ maxUploadBytes: png.length - 1 })
  const response = await setup.app.inject(multipartUpload(setup.target, setup.headers))
  expect(response.statusCode).toBe(413)
  await expectNoExport(setup)
})

test('removes a partial object when storage writes it and then reports a failure', async () => {
  const setup = await fixture()
  const { app, target, headers, files, storage } = setup
  storage.put = async (...args) => {
    await files.put(...args)
    throw new Error('Injected storage failure after writing the object')
  }
  const response = await app.inject(multipartUpload(target, headers))
  expect(response.statusCode).toBe(500)
  await expectNoExport(setup)
})

test('removes a staged embedded-Agent export when its signal aborts during storage', async () => {
  const setup = await fixture()
  const { app, target, files, storage, sessionId } = setup
  const staged = deferred()
  const resume = deferred()
  storage.put = async (...args) => {
    await files.put(...args)
    staged.resolve()
    await resume.promise
  }
  const abort = new AbortController()
  const saving = createInjectAgentApi(app, dramaId, {
    principal: { userId: LOCAL_USER_ID, actorType: 'user', scopes: [] },
    sessionId, host: windowHeaders.host, localApiToken: localToken,
  }).saveProductionExport(target, {
    kind: 'image', fileName: 'embedded.png', mimeType: 'image/png',
    data: new Uint8Array(png).buffer,
  }, abort.signal)
  try {
    await Promise.race([staged.promise, saving.then((result) => { throw new Error(JSON.stringify(result)) })])
    abort.abort()
  } finally {
    resume.resolve()
  }
  expect(await saving).toMatchObject({ ok: false, status: 499, code: 'ABORTED' })
  await expectNoExport(setup)
})

test('rolls back both writes and removes the object if the database batch fails', async () => {
  const setup = await fixture()
  const { app, target, headers } = setup
  const transaction = app.db.transaction.bind(app.db)
  vi.spyOn(app.db, 'transaction').mockImplementationOnce((run, config) =>
    transaction((tx) => {
      run(tx)
      throw new Error('Injected database failure before commit')
    }, config))
  const response = await app.inject(multipartUpload(target, headers))
  expect(response.statusCode).toBe(500)
  await expectNoExport(setup)
})

test.each(['turn ends', 'role is downgraded', 'session is removed'] as const)('compensates the upload when the %s before commit', async (reason) => {
  const setup = await fixture()
  const { app, target, headers, files, storage, endTurn, sessionId } = setup
  let staged = false
  storage.put = async (...args) => {
    await files.put(...args)
    staged = true
    if (reason === 'turn ends') endTurn()
    if (reason === 'role is downgraded') await app.db.update(dramaMembers).set({ role: 'viewer' }).where(eq(dramaMembers.dramaId, dramaId))
    if (reason === 'session is removed') await new AgentSessionsStore(app.db).remove(dramaId, LOCAL_USER_ID, sessionId)
  }
  const response = await app.inject(multipartUpload(target, headers))
  expect(staged).toBe(true)
  expect(response.statusCode).toBe(403)
  expect(response.json().error.code).toBe('AGENT_SCOPE_FORBIDDEN')
  await expectNoExport(setup)
})

test('requires the linked stage to exist when the asset and script update are committed', async () => {
  const setup = await fixture()
  const { app, target, headers, files, storage } = setup
  storage.put = async (...args) => {
    await files.put(...args)
    const removed = await app.inject({ method: 'DELETE', url: `${base}/scenes3d/${target.sceneId}`, headers: windowHeaders })
    expect(removed.statusCode).toBe(204)
  }
  const result = await app.inject(multipartUpload(target, headers))
  expect(result.statusCode).toBe(409)
  expect(result.json().error.code).toBe('PRODUCTION_DESTINATION_UNAVAILABLE')
  await expectNoExport(setup)
})

test('rejects a window request that has no active Camera Studio turn closure', async () => {
  const setup = await fixture()
  const response = await setup.app.inject(multipartUpload(setup.target, windowHeaders))
  expect(response.statusCode).toBe(403)
  expect(response.json().error.code).toBe('AGENT_SCOPE_FORBIDDEN')
  await expectNoExport(setup)
})

test('removes the staged object when the HTTP connection closes before commit', async () => {
  const setup = await fixture()
  const { app, target, headers, files, storage } = setup
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const staged = deferred()
  const resume = deferred()
  const closed = deferred()
  app.server.once('request', (_request, reply) => reply.once('close', () => closed.resolve()))
  storage.put = async (...args) => {
    await files.put(...args)
    staged.resolve()
    await resume.promise
  }

  const upload = multipartUpload(target, { ...headers, host: new URL(origin).host })
  const abort = new AbortController()
  const result = fetch(origin + upload.url, {
    method: upload.method, headers: upload.headers, body: new Uint8Array(upload.payload), signal: abort.signal,
  }).then((response) => response.status, () => 'closed')
  try {
    await Promise.race([staged.promise, result.then((status) => { throw new Error(`Upload ended early (${status})`) })])
    abort.abort()
    await closed.promise
  } finally {
    resume.resolve()
  }
  expect(await result).toBe('closed')
  await vi.waitFor(() => expectNoExport(setup))
})

test('keeps the committed object and node if the connection closes before sending the receipt', async () => {
  const { app, target, headers, files } = await fixture()
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  app.server.once('request', (_request, reply) => {
    const unsubscribe = app.events.subscribe(dramaId, () => reply.destroy())
    reply.once('close', unsubscribe)
  })
  const upload = multipartUpload(target, { ...headers, host: new URL(origin).host })
  await expect(fetch(origin + upload.url, {
    method: upload.method, headers: upload.headers, body: new Uint8Array(upload.payload),
  })).rejects.toThrow()

  const rows = await app.db.select().from(assets)
  expect(rows).toHaveLength(1)
  expect(await files.get(rows[0]!.id)).toEqual(png)
  const roll = (await readDramaSession(app.db, dramaId)).getProductionRoll(rollId)
  expect(roll?.imageNodes?.[0]?.imageAssetId).toBe(rows[0]!.id)
})

test('rejects an export if an ordinary edit unlinks the stage during object storage', async () => {
  const setup = await fixture()
  const { app, target, headers, roll, files, storage } = setup
  const session = await readDramaSession(app.db, dramaId)
  const version = session.getVersionBytes()
  session.upsertProductionRoll({ ...roll, stageNodes: [] })
  const staged = deferred()
  const resume = deferred()
  storage.put = async (...args) => {
    await files.put(...args)
    staged.resolve()
    await resume.promise
  }
  const saving = app.inject(multipartUpload(target, headers))
  let unlinking: ReturnType<typeof appendUpdate> | undefined
  try {
    await Promise.race([staged.promise, saving.then((response) => { throw new Error(response.body) })])
    unlinking = appendUpdate(app, session, version)
    await vi.waitFor(async () => expect(await readDramaUpdates(app.db, dramaId)).toHaveLength(1))
    expect((await unlinking).statusCode).toBe(200)
  } finally {
    resume.resolve()
    await Promise.allSettled([saving, unlinking])
  }
  const response = await saving
  expect(response.statusCode, response.body).toBe(409)
  expect(response.json().error.code).toBe('PRODUCTION_DESTINATION_UNAVAILABLE')
  await expectNoExport(setup, 1)
})

test('serializes concurrent exports with ordinary script updates in the same drama', async () => {
  const { app, target, headers } = await fixture()
  const session = await readDramaSession(app.db, dramaId)
  const version = session.getVersionBytes()
  const newEpisode = createEpisode(session, { title: 'Concurrent edit' })
  const [first, edit, second] = await Promise.all([
    app.inject(multipartUpload(target, headers)),
    appendUpdate(app, session, version),
    app.inject(multipartUpload(target, headers, { name: 'another.png' })),
  ])
  expect([first.statusCode, edit.statusCode, second.statusCode]).toEqual([201, 200, 201])
  expect((await readDramaUpdates(app.db, dramaId)).map(({ sequence }) => sequence)).toEqual([1, 2, 3])
  const restored = await readDramaSession(app.db, dramaId)
  expect(restored.getEpisodeTitle(newEpisode)).toBe('Concurrent edit')
  expect(restored.getProductionRoll(rollId)?.imageNodes?.map((node) => node.imageAssetId))
    .toEqual(expect.arrayContaining([first.json().assetId, second.json().assetId]))
  expect(restored.getProductionRoll(rollId)?.imageNodes).toHaveLength(2)
})

test('persists legacy restore operations required to apply the Camera Studio update', async () => {
  const { app, target, headers, initial, roll } = await fixture()
  const version = initial.getVersionBytes()
  const { doc } = initial.getEditorBinding(roll.episodeId)
  const script = doc.getMap(`script:${roll.episodeId}`)
  const children = script.get('children') as ReturnType<typeof doc.getList>
  const heading = children.get(0) as ReturnType<typeof doc.getMap>
  const attributes = heading.get('attributes') as ReturnType<typeof doc.getMap>
  attributes.delete('blockId')
  expect((await appendUpdate(app, initial, version)).statusCode).toBe(200)
  expect((await readDramaSession(app.db, dramaId)).restoreWarnings).toHaveLength(1)

  const response = await app.inject(multipartUpload(target, headers))
  expect(response.statusCode).toBe(201)
  const restored = await readDramaSession(app.db, dramaId)
  expect(restored.restoreWarnings).toEqual([])
  expect(restored.getProductionRoll(rollId)?.imageNodes?.[0]?.imageAssetId).toBe(response.json().assetId)
})

