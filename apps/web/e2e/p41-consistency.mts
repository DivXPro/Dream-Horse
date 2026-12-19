// P4.1 capability browser acceptance. Run from the repo root:
// CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
//   node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs \
//   --conditions=development apps/web/e2e/p41-consistency.mts
import { mkdtemp, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { chromium, expect, type Browser, type Page, type WebSocketRoute } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { buildServer } from '../../server/src/server.js'
import { dramaMembers } from '../../server/src/db/schema.js'
import { createLocalObjectStorage } from '../../server/src/storage/local.js'
import { geometryId } from '@dreamerbird/workbench/collaboration'

const chromePath = process.env.CHROMIUM_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const position = { x: 0, y: 0, z: 0 }
const batchPosition = { x: 0, y: 0, z: 2 }
const modelingDocument = JSON.stringify({
  schema: 1, semantics: 'solid-v1', unit: 'm', up: 'Y', pivot: [0, 0, 0],
  base: { id: 'box', kind: 'box', size: ['width', 'height', 'depth'].map(bind => ({ bind })), anchor: 'bottomCenter' },
  modifiers: [], slots: [{ id: 'body', label: 'Body' }],
})
const byObject = {
  Placements: {
    list: JSON.stringify([
      { key: 'Box', position, primitive: 'box', uid: 'box' },
      { key: 'Batch', position: batchPosition, primitive: 'box', uid: 'batch' },
      ...['Panel', 'Twin'].map((key, index) => ({
        key, position: { ...position, x: -4 - index * 2 }, procedural: { schema: 1, uid: key, resourceId: 'panels' },
      })),
    ]),
  },
  Box: { position },
  Batch: { position: batchPosition },
  Panel: { modelingDocument },
  Twin: { modelingDocument },
}
const state = {
  definitionVersion: '0.4.0',
  revisionHistory: [],
  sheetsById: { Scene: { staticOverrides: { byObject } } },
}

const work = await mkdtemp(join(tmpdir(), 'p41-consistency-'))

function openServer() {
  return buildServer({
    dbPath: join(work, 'app.db'),
    assetStorage: createLocalObjectStorage(join(work, 'assets')),
    principalProvider: {
      async resolve(request) {
        const userId = request.headers.cookie?.split('; ').includes('editor=bob') ? 'bob' : 'alice'
        return { userId, actorType: 'user', scopes: ['drama:read', 'drama:write'] }
      },
    },
  })
}

let app: Awaited<ReturnType<typeof buildServer>> | undefined
let web: ViteDevServer | undefined
let browser: Browser | undefined
try {
  app = await openServer()
  const drama = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'P4.1 consistency' } })
  expect(drama.statusCode).toBe(201)
  const dramaId = drama.json().id
  await app.db.insert(dramaMembers).values({ dramaId, userId: 'bob', role: 'editor', createdAt: Date.now() })
  const collection = `/api/dramas/${dramaId}/scenes3d`
  const created = await app.inject({ method: 'POST', url: collection, payload: { name: 'Stage' } })
  expect(created.statusCode).toBe(201)
  const { id, revision } = created.json().scene
  const path = `${collection}/${id}`
  const seed = await app.inject({ method: 'PUT', url: path, payload: { name: 'Stage', state, expectedRevision: revision } })
  expect(seed.statusCode, seed.body).toBe(200)

  const target = await app.listen({ host: '127.0.0.1', port: 0 })
  web = await createServer({
    root: join(import.meta.dirname, '..'),
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, proxy: { '/api': { target, ws: true } } },
  })
  await web.listen()
  const baseURL = web.resolvedUrls!.local[0]!
  browser = await chromium.launch({
    executablePath: chromePath,
    args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  })

  const errors: string[] = []
  const endpoint = `/api/dramas/${dramaId}/stage-agent`
  let agent: WebSocketRoute
  let announced = false
  let serial = 0

  async function open(user: string) {
    const context = await browser!.newContext({ baseURL, locale: 'zh-CN', viewport: { width: 1600, height: 900 } })
    await context.addCookies([{ name: 'editor', value: user, url: baseURL }])
    const page = await context.newPage()
    page.setDefaultTimeout(60_000)
    page.on('pageerror', error => { errors.push(error.message); console.error(user, error.message) })
    if (user === 'bob') {
      await page.routeWebSocket('**' + endpoint, socket => {
        agent = socket
        socket.send(JSON.stringify({ type: 'ready', editorId: 'bob-editor' }))
      })
      await page.route('**' + endpoint, async route => {
        const body = route.request().postDataJSON()
        await route.fulfill({ status: 204 })
        if (body.type === 'scene') announced = body.sceneId === id
      })
    }
    await page.goto(`/#/dramas/${dramaId}/stage/${id}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('stage-editor')).toBeVisible({ timeout: 60_000 })
    return page
  }

  const outline = (page: Page) => page.getByRole('region', { name: '场景对象', exact: true })
  const sceneObject = (page: Page, name: string) => outline(page).getByRole('listitem').filter({ hasText: new RegExp(`^${name}$`) })
  const xField = (page: Page) => page.getByRole('textbox', { name: '位置 X', exact: true })
  const canvas = (page: Page) => page.getByRole('region', { name: '摄影棚画布', exact: true }).locator('canvas').first()

  async function move(page: Page, name: string, x: number) {
    await sceneObject(page, name).click()
    const input = xField(page)
    await input.click()
    await input.press('ControlOrMeta+A')
    await input.pressSequentially(String(x))
    await input.press('Enter')
  }

  const read = async () => (await app!.inject({ method: 'GET', url: path })).json()
  async function placements() {
    const scene = await read()
    return JSON.parse(String(scene.scene.state.sheetsById.Scene.staticOverrides.byObject.Placements.list)) as {
      key: string; uid: string; position: { x: number; y: number; z: number }
    }[]
  }
  async function positionOf(uid: string) {
    const scene = await read()
    const byObject = scene.scene.state.sheetsById.Scene.staticOverrides.byObject as Record<string, Record<string, unknown>>
    const entry = JSON.parse(String(byObject.Placements!.list)).find(
      (candidate: { uid?: string }) => candidate.uid === uid,
    ) as { key: string; position: { x: number; y: number; z: number } } | undefined
    if (!entry) return undefined
    return { ...entry.position, ...(byObject[entry.key]?.position as Record<string, number> | undefined) }
  }
  async function convergeBox(x: number, pages: Page[]) {
    await expect.poll(() => positionOf('box'), { timeout: 30_000 }).toEqual({ x, y: 0, z: 0 })
    for (const page of pages) {
      await sceneObject(page, 'Box').click()
      await expect(xField(page)).toHaveValue(String(x), { timeout: 30_000 })
    }
  }
  const ready = async (page: Page) => {
    await expect(page.getByTestId('stage-share-p4-status')).toContainText('完整协作已连接', { timeout: 60_000 })
    await expect(page.getByTestId('stage-share-move')).toHaveCount(0)
    await expect(sceneObject(page, 'Box')).toBeVisible({ timeout: 20_000 })
  }

  const alice = await open('alice')
  console.log('P41 step: connected alice')
  await move(alice, 'Box', 1)
  await convergeBox(1, [alice])
  console.log('P41 step: single editor persisted')

  await alice.getByTestId('stage-share-full').click()
  await ready(alice)
  expect(await read()).toMatchObject({ protocol: 4, collaboration: true })
  const bob = await open('bob')
  await ready(bob)
  console.log('P41 step: protocol 4 dual users ready')
  const pages = [alice, bob]
  await convergeBox(1, pages)
  const bounds = (await canvas(bob).boundingBox())!
  // X handle in the default perspective at the fixed 1600 × 900 viewport.
  const tip = { x: bounds.x + bounds.width / 2 - 8, y: bounds.y + bounds.height * 0.622 }
  await bob.mouse.move(tip.x, tip.y)
  await bob.mouse.down()
  await bob.mouse.move(tip.x + 64, tip.y, { steps: 10 })
  await bob.mouse.up()
  await expect.poll(async () => (await positionOf('box'))?.x).toBeGreaterThan(1.05)
  const dragged = (await positionOf('box'))!
  expect(dragged).toMatchObject({ y: 0, z: 0 })
  async function checkDrag() {
    await expect.poll(() => positionOf('box')).toEqual(dragged)
    for (const page of pages) {
      await sceneObject(page, 'Box').click()
      await expect.poll(async () => Number(await xField(page).inputValue())).toBeCloseTo(dragged.x, 2)
    }
  }
  async function checkHistory() {
    await checkDrag()
    await bob.getByRole('button', { name: '撤销我的操作' }).click()
    await convergeBox(1, pages)
    await bob.getByRole('button', { name: '重做我的操作' }).click()
    await checkDrag()
    await bob.getByRole('button', { name: '撤销我的操作' }).click()
    await convergeBox(1, pages)
  }
  await checkHistory()
  await expect.poll(() => announced, { timeout: 30_000 }).toBe(true)
  await command({
    type: 'editStage', expectedRevision: (await command({ type: 'inspect' })).revision,
    operation: { type: 'transformModel', objectId: 'model:Box', transform: { position: dragged } },
  })
  await checkHistory()
  console.log('P41 step: Gizmo drag, history and Agent replay converged', dragged)

  await move(bob, 'Box', 2)
  await convergeBox(2, pages)
  await bob.getByRole('button', { name: '撤销我的操作' }).click()
  await convergeBox(1, pages)
  await bob.getByRole('button', { name: '重做我的操作' }).click()
  await convergeBox(2, pages)
  console.log('P41 step: collaborative undo redo converged')

  async function command(command: object, expectedError?: string) {
    const commandId = ++serial
    const response = bob.waitForRequest(req =>
      req.url().endsWith(endpoint) && req.method() === 'POST' && req.postDataJSON().id === commandId)
    agent.send(JSON.stringify({ type: 'command', request: {
      id: commandId, dramaId, sceneId: id, turnId: 'p41', command: { ...command, sceneId: id },
    } }))
    const body = (await response).postDataJSON()
    expect(body.error, JSON.stringify(body)).toBe(expectedError)
    return body.result
  }
  await expect.poll(() => announced, { timeout: 30_000 }).toBe(true)

  const pipe = 'box = primitive("box", name="AgentBlock")\nbox | position(3, 0, 0)'
  const plan = await command({ type: 'validatePipe', script: pipe })
  const pipeResult = await command({
    type: 'editStage', expectedRevision: plan.revision,
    operation: { type: 'executePipe', script: pipe },
  })
  expect(pipeResult.operation.objects.box).toBe('model:AgentBlock')
  for (const page of pages) await expect(sceneObject(page, 'AgentBlock')).toBeVisible({ timeout: 30_000 })
  expect((await placements()).some(entry => entry.key === 'AgentBlock')).toBe(true)
  console.log('P41 step: Agent Pipe object created')

  const panel = (name = 'Panel') => command({ type: 'inspectModel', objectId: 'model:' + name, topology: true })
  const geometry = (action: string, model: { revision: number; inputHash: string }, error?: string) =>
    command({
      type: 'editStage', expectedRevision: model.revision,
      operation: { type: 'editGeometry', objectId: 'model:Panel', expectedInputHash: model.inputHash, action },
    }, error)
  const original = await panel()
  expect(original.geometryActions).toContain('makeIndependent')
  await geometry('makeIndependent', original)
  const independent = await panel()
  expect(independent.geometryActions).not.toContain('makeIndependent')
  expect(independent.geometryActions).toContain('convertTopology')
  await geometry('restoreTopology', independent, 'INVALID_STAGE_EDIT')
  expect((await panel()).revision).toBe(independent.revision)
  const converted = await geometry('convertTopology', independent)
  const editable = await panel()
  expect(editable.geometryActions).toContain('restoreTopology')
  expect(editable.inputHash).toBe(converted.operation.inputHash)
  expect(editable.inputHash).not.toBe(original.inputHash)
  expect((await panel('Twin')).inputHash).toBe(original.inputHash)
  await bob.getByRole('button', { name: '撤销我的操作' }).click()
  await expect.poll(async () => (await panel()).inputHash).toBe(original.inputHash)
  await bob.getByRole('button', { name: '重做我的操作' }).click()
  await expect.poll(async () => (await panel()).inputHash).toBe(editable.inputHash)
  await geometry('restoreTopology', await panel())
  expect(await panel()).toMatchObject({ inputHash: original.inputHash, topology: original.topology })
  console.log('P41 step: independent geometry, conversion, undo, redo and source restoration')

  const recipe = `result = mesh()
    | vertex("a",0,0,0) | vertex("b",2,0,0)
    | vertex("c",2,1,0) | vertex("d",0,1,0)
    | polyline(["a","b","c","d"],closed=true,edges=["front","right","back","left"])
    | face(edges=["front","right","back","left"],name="panel")
    | extrude(face="panel",delta=[0,0,0.25])
    | validate(solid=true)
  `.trim().replace(/\s+/g, ' ')
  const splitPipe = `split = solid(${JSON.stringify(recipe)})`
  const splitPlan = await command({ type: 'validatePipe', script: splitPipe })
  const splitCreated = await command({
    type: 'editStage', expectedRevision: splitPlan.revision,
    operation: { type: 'executePipe', script: splitPipe },
  })
  const splitObjectId = splitCreated.operation.objects.split as string
  for (const page of pages) await expect(sceneObject(page, 'split')).toBeVisible({ timeout: 30_000 })
  const inspected = await command({ type: 'inspectModel', objectId: splitObjectId, topology: true, limit: 64 })
  expect(inspected.topology.totals.vertices).toBeGreaterThan(4)
  expect(inspected.topology.totals.faces).toBeGreaterThan(0)
  expect(inspected.topology.vertices[0]?.id).toBeDefined()
  expect(inspected.topology.edges[1]?.id).toBeDefined()
  expect(inspected.topology.faces[0]?.id).toBeDefined()

  const beforeSplit = (await placements()).length
  const split = await command({
    type: 'editStage',
    expectedRevision: inspected.revision,
    operation: {
      type: 'editTopology',
      objectId: splitObjectId,
      expectedInputHash: inspected.inputHash,
      expectedGeneration: inspected.topology.generation,
      ops: [{
        op: 'separate',
        selection: {
          vertices: [inspected.topology.vertices[0].id],
          edges: [inspected.topology.edges[1].id],
          faces: [inspected.topology.faces[0].id],
        },
      }],
    },
  })
  expect(split.operation.stats.vertices).toBeGreaterThan(0)
  expect((await placements()).length).toBe(beforeSplit + 1)
  console.log('P41 step: Geometry Pipe and mixed topology split completed')

  const resumePage = await alice.context().newPage()
  await resumePage.goto('/', { waitUntil: 'domcontentloaded' })
  const resumeGlb = makeLargeGlb(1536)
  const uploads = `/api/dramas/${dramaId}/stage-library/uploads`
  const putPaths: string[] = []
  resumePage.on('request', request => {
    if (request.method() === 'PUT' && request.url().includes(uploads)) putPaths.push(new URL(request.url()).pathname)
  })
  async function chooseAgain() {
    await resumePage.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'resume-glb'
      document.body.append(input)
    })
    await resumePage.locator('#resume-glb').setInputFiles({
      name: 'Resume.glb', mimeType: 'model/gltf-binary', buffer: resumeGlb,
    })
    return resumePage.evaluate(async root => {
      const modulePath = '/src/stage/stageBlobUpload.ts'
      const { uploadStageBlobChunked } = await import(modulePath)
      const file = document.querySelector<HTMLInputElement>('#resume-glb')!.files![0]!
      return uploadStageBlobChunked(root, window.fetch.bind(window), file)
    }, uploads.slice(0, -'/uploads'.length))
  }
  const interruption = '**/uploads/*/chunks/1'
  await resumePage.route(interruption, route => route.abort('internetdisconnected'))
  await expect(chooseAgain()).rejects.toThrow('Stage request failed')
  expect(putPaths).toHaveLength(4)
  const firstChunk = putPaths[0]!
  expect(firstChunk).toMatch(/\/chunks\/0$/)
  await resumePage.unroute(interruption)
  await resumePage.reload({ waitUntil: 'domcontentloaded' })
  const resumedBlob = await chooseAgain()
  expect(putPaths.slice(4)).toEqual([firstChunk.replace(/0$/, '1')])
  expect(resumedBlob).toBe(createHash('sha256').update(resumeGlb).digest('hex'))
  await resumePage.close()
  const imported = await command({
    type: 'editStage', expectedRevision: split.revision,
    operation: { type: 'importModel', name: 'Resumed', blobId: resumedBlob, rig: 'static', boneCount: 0, vertexCount: 3 },
  })
  expect(imported.operation.assetId).toBe('model-' + resumedBlob)
  expect((await read()).scene.state.libraryAssets).toContainEqual(expect.objectContaining({ modelBytes: 'blob:' + resumedBlob }))
  console.log('P4 Studio: resumed verified GLB after reload and imported by Agent')

  const largeGlb = makeLargeGlb()
  console.log('P41 step: dense model buffer generated', largeGlb.length)
  const uploadedBlobId = await uploadModel(alice, 'LargeModel', [
    { name: 'LargeModel.glb', mimeType: 'model/gltf-binary', buffer: largeGlb },
  ])
  console.log('P41 step: large model uploaded and placed')
  const afterUpload = await read()
  const assets = afterUpload.scene.state.libraryAssets as Array<{
    entry: { id: string; name: string; blobId: string }
    modelBytes: string
  }>
  const uploaded = assets.find(asset => asset.entry.name === 'LargeModel')
  expect(uploaded).toBeDefined()
  expect(uploaded!.entry.blobId).toBe(uploadedBlobId)
  expect(uploaded!.modelBytes).toBe(`blob:${uploadedBlobId}`)
  const completed = await app.inject({
    method: 'GET',
    url: `/api/dramas/${dramaId}/stage-library/blobs/${uploadedBlobId}`,
  })
  expect(completed.statusCode, completed.body).toBe(200)
  expect(completed.rawPayload.length).toBeGreaterThan(5 * 1024 * 1024)
  expect(createHash('sha256').update(completed.rawPayload).digest('hex')).toBe(uploadedBlobId)
  for (const page of pages) await expect(sceneObject(page, 'LargeModel')).toBeVisible({ timeout: 30_000 })
  console.log('P41 step: large model visible in both users')

  const linked = new Map<string, string>()
  for (const [name, files] of linkedModels()) {
    const blobId = await uploadModel(alice, name, files)
    const response = await app.inject({ method: 'GET', url: `/api/dramas/${dramaId}/stage-library/blobs/${blobId}` })
    expect(response.statusCode).toBe(200)
    const bytes = response.rawPayload
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(blobId)
    const model = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
    expect(model.meshes[0].primitives[0].attributes.POSITION).toBeDefined()
    expect(model.materials[0].pbrMetallicRoughness.baseColorTexture.index).toBe(0)
    expect(model.images[0].bufferView).toBeDefined()
    expect(model.images[0].uri).toBeUndefined()
    expect(model.buffers[0].uri).toBeUndefined()
    linked.set(name, blobId)
    console.log('P4 linked model', name, bytes.length)
  }

  await runBatch()
  console.log('P41 step: 1000 edit transaction committed')
  const final = await read()
  expect(final.scene.revision).toBeGreaterThan(10)
  for (const page of pages) {
    await page.reload({ waitUntil: 'domcontentloaded' })
    console.log('P41 step: page reloaded')
    await ready(page)
    console.log('P41 step: page ready after reload')
    for (const name of linked.keys()) await expect(sceneObject(page, name)).toBeVisible()
    await sceneObject(page, 'Batch').click()
    await expect(xField(page)).toHaveValue('1000', { timeout: 30_000 })
  }
  expect(await positionOf('batch')).toEqual({ x: 1000, y: 0, z: 0 })
  expect(await positionOf('box')).toEqual({ x: 2, y: 0, z: 0 })
  expect((await placements()).some(entry => entry.key === 'AgentBlock')).toBe(true)
  expect((await placements()).some(entry => entry.key === 'LargeModel')).toBe(true)
  for (const [name, blobId] of linked) {
    expect((await read()).scene.state.libraryAssets).toContainEqual(expect.objectContaining({
      entry: expect.objectContaining({ name, blobId }), modelBytes: 'blob:' + blobId,
    }))
  }
  expect(errors).toEqual([])

  type ModelFile = { name: string; mimeType: string; buffer: Buffer }
  async function uploadModel(page: Page, name: string, files: ModelFile[]) {
    const stage = page.getByRole('region', { name: '摄影棚画布', exact: true })
    await stage.getByRole('button', { name: '添加', exact: true }).click()
    await page.locator('[data-command="add.model"]').click()
    const panel = page.locator('.cs-library-picker-model')
    await expect(panel).toBeVisible({ timeout: 30_000 })
    const uploadSession = page.waitForResponse(response =>
      response.request().method() === 'POST' &&
      /\/stage-library\/uploads$/.test(new URL(response.url()).pathname),
    )
    const uploadComplete = page.waitForResponse(response =>
      response.request().method() === 'POST' &&
      /\/stage-library\/uploads\/[^/]+\/complete$/.test(new URL(response.url()).pathname),
    )
    const chooserPromise = page.waitForEvent('filechooser')
    await panel.getByRole('button', { name: '导入文件', exact: true }).click()
    const chooser = await chooserPromise
    await chooser.setFiles(files)
    const session = await uploadSession
    console.log('P41 step: upload session created')
    expect(session.status()).toBe(201)
    const upload = await session.json() as {
      sizeBytes: number
      chunkCount: number
    }
    expect(upload.sizeBytes).toBeGreaterThan(5 * 1024 * 1024)
    expect(upload.chunkCount).toBeGreaterThan(1)
    const result = await uploadComplete
    console.log('P41 step: upload completed')
    expect(result.status()).toBe(200)
    const { blobId } = await result.json() as { blobId: string }
    expect(blobId).toMatch(/^[a-f0-9]{64}$/)
    const place = panel.locator('.cs-model-card').filter({ hasText: name })
    await expect(place).toBeVisible({ timeout: 60_000 })
    await place.click()
    await expect(stage.getByText(`${name} · 点击视口放置 · Esc 取消`, { exact: true })).toBeVisible()
    await panel.locator('.cs-asset-head > button').last().click()
    await canvas(page).click({ position: { x: 480, y: 260 } })
    await expect(sceneObject(page, name)).toBeVisible({ timeout: 60_000 })
    return blobId
  }

  async function runBatch() {
    console.log('P41 batch: session start')
    const session = await app!.inject({
      method: 'POST', url: `${path}/sessions`,
      headers: { cookie: 'editor=alice' }, payload: {},
    })
    expect(session.statusCode, session.body).toBe(200)
    console.log('P41 batch: session ready')
    const { sessionId, incarnation, revision: base } = session.json() as {
      sessionId: string; incarnation: string; revision: number
    }
    const edits = Array.from({ length: 1000 }, (_, index) => ({
      uid: 'batch', source: `target | position(${index + 1}, 0, 0)`,
    }))
    const chunks = Array.from(
      { length: Math.ceil(edits.length / 128) },
      (_, index) => edits.slice(index * 128, (index + 1) * 128),
    )
    const digest = digestOf(edits)
    const stageId = 'p41-browser-batch'
    const headers = { cookie: 'editor=alice', 'x-scene-client': sessionId }
    const begun = await app!.inject({
      method: 'POST', url: `${path}/transactions`,
      headers, payload: { id: stageId, totalEdits: edits.length, totalChunks: chunks.length, digest },
    })
    expect(begun.statusCode, begun.body).toBe(200)
    console.log('P41 batch: transaction begun')
    for (const [index, chunk] of chunks.entries()) {
      const sent = await app!.inject({
        method: 'PUT', url: `${path}/transactions/${stageId}/chunks/${index}`,
        headers, payload: { digest: digestOf(chunk), edits: chunk },
      })
      expect(sent.statusCode, sent.body).toBe(200)
    }
    console.log('P41 batch: chunks sent')
    const acquired = await app!.inject({
      method: 'POST', url: `${path}/protocol`,
      headers,
      payload: {
        protocol: 4,
        request: {
          kind: 'acquire', base, incarnation, staged: stageId,
          intent: { kind: 'edit', edits: [] },
        },
      },
    })
    expect(acquired.statusCode, acquired.body).toBe(200)
    console.log('P41 batch: lease acquired')
    const lease = acquired.json().lease
    expect(lease).toBeDefined()
    const committed = await app!.inject({
      method: 'POST', url: `${path}/protocol`,
      headers,
      payload: {
        protocol: 4,
        request: {
          kind: 'commit', id: lease.id, fence: lease.fence,
          requestId: 'p41-browser-batch',
        },
      },
    })
    expect(committed.statusCode, committed.body).toBe(200)
    console.log('P41 batch: commit responded')
    expect(committed.json().receipt).toMatchObject({ result: 'COMMITTED', revision: base + 1 })
  }

  function digestOf(edits: { uid: string; source: string }[]) {
    return geometryId(new TextEncoder().encode(JSON.stringify(edits)))
  }

  function* linkedModels(): Generator<[string, ModelFile[]]> {
    const glb = makeLargeGlb(1792)
    const end = 20 + glb.readUInt32LE(12)
    const document = JSON.parse(glb.toString('utf8', 20, end))
    const image = document.bufferViews.pop()
    document.buffers = [{ uri: 'data/mesh.bin', byteLength: image.byteOffset }]
    document.images = [{ uri: 'textures/albedo.png' }]
    yield ['LinkedGLTF', [
      { name: 'LinkedGLTF.gltf', mimeType: 'model/gltf+json', buffer: Buffer.from(JSON.stringify(document)) },
      { name: 'mesh.bin', mimeType: 'application/octet-stream', buffer: glb.subarray(end + 8, end + 8 + image.byteOffset) },
      { name: 'albedo.png', mimeType: 'image/png', buffer: glb.subarray(end + 8 + image.byteOffset) },
    ]]
    const fbx = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXVersion: 7400
}
Objects:  {
\tGeometry: 1, "Geometry::Triangle", "Mesh" {
\t\tVertices: *9 {
\t\t\ta: 0,0,0,100,0,0,0,100,0
\t\t}
\t\tPolygonVertexIndex: *3 {
\t\t\ta: 0,1,-3
\t\t}
\t\tLayerElementUV: 0 {
\t\t\tMappingInformationType: "ByPolygonVertex"
\t\t\tReferenceInformationType: "Direct"
\t\t\tUV: *6 {
\t\t\t\ta: 0,0,1,0,0,1
\t\t\t}
\t\t}
\t}
\tModel: 2, "Model::Triangle", "Mesh" {
\t\tVersion: 232
\t}
\tMaterial: 3, "Material::Surface", "" {
\t\tShadingModel: "phong"
\t}
\tTexture: 4, "Texture::Color", "" {
\t\tFileName: "color.png"
\t\tRelativeFilename: "color.png"
\t}
\tVideo: 5, "Video::Color", "Clip" {
\t\tFilename: "color.png"
\t\tRelativeFilename: "textures/color.png"
\t}
}
Connections:  {
\tC: "OO",1,2
\tC: "OO",2,0
\tC: "OO",3,2
\tC: "OP",4,3,"DiffuseColor"
\tC: "OO",5,4
}
`
    yield ['LinkedFBX', [
      { name: 'LinkedFBX.fbx', mimeType: 'application/octet-stream', buffer: Buffer.from(fbx) },
      { name: 'color.png', mimeType: 'image/png', buffer: randomPng(1600, 1024) },
    ]]
  }

  function makeLargeGlb(width = 2048): Buffer {
    const png = randomPng(width, 1024)
    const imageOffset = 68
    const binaryBytes = imageOffset + png.length
    const json = Buffer.from(JSON.stringify({
      asset: { version: '2.0', generator: 'P4.1 browser acceptance' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'LargeTexturedTriangle', mesh: 0 }],
      meshes: [{
        name: 'LargeTexturedTriangle',
        primitives: [{
          attributes: { POSITION: 0, TEXCOORD_0: 2 },
          indices: 1,
          material: 0,
        }],
      }],
      materials: [{
        pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
      }],
      textures: [{ source: 0 }],
      images: [{ bufferView: 3, mimeType: 'image/png' }],
      buffers: [{ byteLength: binaryBytes }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
        { buffer: 0, byteOffset: 36, byteLength: 6, target: 34963 },
        { buffer: 0, byteOffset: 44, byteLength: 24, target: 34962 },
        { buffer: 0, byteOffset: imageOffset, byteLength: png.length },
      ],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: 'VEC3',
          min: [0, 0, 0],
          max: [1, 1, 0],
        },
        { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
        { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
      ],
    }))
    const jsonChunk = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20)
    json.copy(jsonChunk)
    const binary = Buffer.alloc(binaryBytes)
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
    Buffer.from(positions.buffer).copy(binary, 0)
    new Uint16Array([0, 1, 2]).forEach((value, index) => {
      binary.writeUInt16LE(value, 36 + index * 2)
    })
    const uvs = new Float32Array([0, 0, 1, 0, 0, 1])
    Buffer.from(uvs.buffer).copy(binary, 44)
    png.copy(binary, imageOffset)
    const header = Buffer.alloc(12)
    header.writeUInt32LE(0x46546c67, 0)
    header.writeUInt32LE(2, 4)
    header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binary.length, 8)
    const jsonHeader = Buffer.alloc(8)
    jsonHeader.writeUInt32LE(jsonChunk.length, 0)
    jsonHeader.writeUInt32LE(0x4e4f534a, 4)
    const binaryHeader = Buffer.alloc(8)
    binaryHeader.writeUInt32LE(binary.length, 0)
    binaryHeader.writeUInt32LE(0x004e4942, 4)
    return Buffer.concat([header, jsonHeader, jsonChunk, binaryHeader, binary])
  }

  function randomPng(width: number, height: number): Buffer {
    const rowBytes = width * 4 + 1
    const pixels = Buffer.alloc(rowBytes * height)
    let state = 123456789
    for (let row = 0; row < height; row++) {
      const start = row * rowBytes
      pixels[start] = 0
      for (let offset = 1; offset < rowBytes; offset++) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0
        pixels[start + offset] = state >>> 24
      }
    }
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    header[8] = 8
    header[9] = 6
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', header),
      pngChunk('IDAT', deflateSync(pixels)),
      pngChunk('IEND', Buffer.alloc(0)),
    ])
  }

  function pngChunk(type: string, data: Buffer): Buffer {
    const name = Buffer.from(type, 'ascii')
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length, 0)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(Buffer.concat([name, data])), 0)
    return Buffer.concat([length, name, data, checksum])
  }

  function crc32(data: Buffer): number {
    let crc = 0xffffffff
    for (const byte of data) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit++) {
        crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
      }
    }
    return (crc ^ 0xffffffff) >>> 0
  }
} catch (error) {
  for (const context of browser?.contexts() ?? []) {
    for (const page of context.pages()) console.error(await page.locator('body').innerText())
  }
  throw error
} finally {
  await browser?.close()
  await web?.close()
  await app?.close()
  await rm(work, { recursive: true, force: true })
}
