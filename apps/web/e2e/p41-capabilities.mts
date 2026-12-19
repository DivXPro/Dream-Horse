// P4.1 specialized browser capability acceptance. Run from the repo root:
// CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
//   node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs \
//   --conditions=development apps/web/e2e/p41-capabilities.mts
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect, type Browser, type Page, type WebSocketRoute } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { buildServer } from '../../server/src/server.js'
import { dramaMembers } from '../../server/src/db/schema.js'
import { createLocalObjectStorage } from '../../server/src/storage/local.js'

const chromePath = process.env.CHROMIUM_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const position = { x: 0, y: 0, z: 0 }
const byObject = {
  Placements: {
    list: JSON.stringify([
      { key: 'Box', position, primitive: 'box', uid: 'box' },
    ]),
  },
  Box: { position },
}
const state = {
  definitionVersion: '0.4.0',
  revisionHistory: [],
  sheetsById: {
    Scene: {
      staticOverrides: { byObject },
      sequence: { type: 'PositionalSequence', length: 10, subUnitsPerUnit: 24, tracksByObject: {} },
    },
  },
}
const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const work = await mkdtemp(join(tmpdir(), 'p41-capabilities-'))
let app: Awaited<ReturnType<typeof buildServer>> | undefined
let web: ViteDevServer | undefined
let browser: Browser | undefined
try {
  app = await buildServer({
    dbPath: join(work, 'app.db'),
    assetStorage: createLocalObjectStorage(join(work, 'assets')),
    principalProvider: {
      async resolve(request) {
        const userId = request.headers.cookie?.split('; ').includes('editor=bob') ? 'bob' : 'alice'
        return { userId, actorType: 'user', scopes: ['drama:read', 'drama:write'] }
      },
    },
  })
  const drama = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'P4.1 capabilities' } })
  expect(drama.statusCode).toBe(201)
  const dramaId = drama.json().id
  await app.db.insert(dramaMembers).values({ userId: 'bob', role: 'editor', dramaId, createdAt: Date.now() })
  const collection = `/api/dramas/${dramaId}/scenes3d`
  const created = await app.inject({ method: 'POST', url: collection, payload: { name: 'Stage' } })
  expect(created.statusCode).toBe(201)
  const { id, revision } = created.json().scene
  const path = `${collection}/${id}`
  const seed = await app.inject({
    method: 'PUT', url: path, payload: { name: 'Stage', state, expectedRevision: revision },
  })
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
  let agent: WebSocketRoute | undefined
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
  const sceneObject = (page: Page, name: string) =>
    outline(page).getByRole('listitem').filter({ hasText: new RegExp(`^${name}$`) })
  const xField = (page: Page) => page.getByRole('textbox', { name: '位置 X', exact: true })
  const read = async () => (await app!.inject({ method: 'GET', url: path })).json()
  const sceneState = async () => (await read()).scene.state
  async function placements() {
    const scene = await sceneState()
    return JSON.parse(String(scene.sheetsById.Scene.staticOverrides.byObject.Placements.list)) as Array<{
      key: string; uid?: string; procedural?: { uid?: string }
      parentUid?: string; position: { x: number; y: number; z: number }
    }>
  }
  async function xOf(key: string) {
    const scene = await sceneState()
    const entries = JSON.parse(String(scene.sheetsById.Scene.staticOverrides.byObject.Placements.list)) as Array<{
      key: string; position: { x: number; y: number; z: number }
    }>
    const entry = entries.find(candidate => candidate.key === key)
    if (!entry) return undefined
    const own = scene.sheetsById.Scene.staticOverrides.byObject[key]?.position as Record<string, number> | undefined
    return { ...entry.position, ...own }.x
  }
  async function convergeX(key: string, expected: number, pages: Page[]) {
    await expect.poll(() => xOf(key), { timeout: 30_000 }).toBe(expected)
    for (const page of pages) {
      await sceneObject(page, key).click()
      await expect(xField(page)).toHaveValue(String(expected), { timeout: 30_000 })
    }
  }
  const ready = async (page: Page) => {
    await expect(page.getByTestId('stage-share-p4-status')).toContainText('完整协作已连接', { timeout: 60_000 })
    await expect(sceneObject(page, 'Box')).toBeVisible({ timeout: 20_000 })
  }
  async function move(page: Page, key: string, x: number) {
    await sceneObject(page, key).click()
    const input = xField(page)
    await input.click()
    await input.press('ControlOrMeta+A')
    await input.pressSequentially(String(x))
    await input.press('Enter')
  }
  const structureTarget = (page: Page) => page.getByTestId('shared-structure-target')
  const propertyForm = (page: Page) => page.locator('[data-shared-properties] form')
  async function openStructure(page: Page) {
    if (await page.getByTestId('shared-structure-target').count() === 0) {
      await page.getByTestId('shared-structure-toggle').click()
    }
    await expect(structureTarget(page)).toBeVisible()
  }
  async function chooseOption(select: ReturnType<Page['locator']>, label: string) {
    const find = (options: HTMLOptionElement[], text: string) =>
      (options.find(option => (option.textContent ?? '').trim() === text)?.value)
    await expect.poll(async () =>
      select.locator('option').evaluateAll(find, label), { timeout: 30_000 }).toBeTruthy()
    const value = await select.locator('option').evaluateAll(find, label)
    await select.selectOption(value!)
  }
  async function selectTarget(page: Page, label: string) {
    await openStructure(page)
    await chooseOption(structureTarget(page), label)
  }
  async function selectProperty(page: Page, label: string) {
    const select = page.locator('[data-shared-properties] select[aria-label="属性编辑"]')
    await chooseOption(select, label)
    await expect(propertyForm(page)).toBeVisible()
  }
  async function applyProperty(page: Page) {
    await propertyForm(page).getByRole('button', { name: '应用', exact: true }).click()
  }
  async function command(payload: object) {
    const commandId = ++serial
    const response = bob.waitForRequest(req =>
      req.url().endsWith(endpoint) && req.method() === 'POST' && req.postDataJSON().id === commandId)
    agent!.send(JSON.stringify({ type: 'command', request: {
      id: commandId, dramaId, sceneId: id, turnId: 'p41-capabilities',
      command: { ...payload, sceneId: id },
    } }))
    const body = (await response).postDataJSON()
    expect(body.error, JSON.stringify(body)).toBeUndefined()
    return body.result
  }
  async function stageEdit(operation: object) {
    const seen = await command({ type: 'inspect' })
    return command({
      type: 'editStage', expectedRevision: seen.revision, operation,
    })
  }

  const alice = await open('alice')
  await move(alice, 'Box', 1)
  await convergeX('Box', 1, [alice])
  await alice.getByTestId('stage-share-full').click()
  await ready(alice)
  const bob = await open('bob')
  await ready(bob)
  const pages = [alice, bob]
  await expect.poll(() => announced, { timeout: 30_000 }).toBe(true)
  console.log('P41 capabilities: protocol 4 dual users ready')

  await move(bob, 'Box', 2)
  await convergeX('Box', 2, pages)
  await sceneObject(bob, 'Box').click()
  await bob.keyboard.press('ControlOrMeta+z')
  await convergeX('Box', 1, pages)
  await bob.keyboard.press('ControlOrMeta+Shift+z')
  await convergeX('Box', 2, pages)
  console.log('P41 capabilities: shared keyboard undo redo converged')

  await selectTarget(alice, 'Box')
  await alice.getByTestId('shared-structure-duplicate').click()
  await alice.getByTestId('shared-structure-value').fill('BoxCopy')
  await alice.getByTestId('shared-structure-confirm').click()
  for (const page of pages) await expect(sceneObject(page, 'BoxCopy')).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await placements()).map(entry => entry.key)).toContain('BoxCopy')
  console.log('P41 capabilities: shared structure duplicate committed')

  await selectTarget(alice, 'Box')
  await alice.getByTestId('shared-structure-mesh').click()
  await alice.getByTestId('shared-structure-value').fill('ParentBox')
  await alice.getByTestId('shared-structure-confirm').click()
  for (const page of pages) await expect(sceneObject(page, 'ParentBox')).toBeVisible({ timeout: 30_000 })

  await selectTarget(alice, 'Box')
  await alice.getByTestId('shared-structure-mesh').click()
  await alice.getByTestId('shared-structure-value').fill('MaterialBlock')
  await alice.getByTestId('shared-structure-confirm').click()
  for (const page of pages) await expect(sceneObject(page, 'MaterialBlock')).toBeVisible({ timeout: 30_000 })

  await selectTarget(alice, 'MaterialBlock')
  await alice.getByTestId('shared-structure-parent').click()
  const parentSelect = alice.getByTestId('shared-structure-value')
  const parentOption = parentSelect.locator('option', { hasText: 'ParentBox' })
  await expect(parentOption).toHaveCount(1, { timeout: 30_000 })
  await parentSelect.selectOption({ label: 'ParentBox' })
  await alice.getByTestId('shared-structure-confirm').click()
  await expect.poll(async () => {
    const entries = await placements()
    const parent = entries.find(entry => entry.key === 'ParentBox')
    const child = entries.find(entry => entry.key === 'MaterialBlock')
    const parentUid = parent?.procedural?.uid ?? parent?.uid
    return Boolean(parentUid && child?.parentUid === parentUid)
  }, { timeout: 30_000 }).toBe(true)
  for (const page of pages) await expect(sceneObject(page, 'MaterialBlock')).toBeVisible({ timeout: 30_000 })
  console.log('P41 capabilities: shared structure parent committed')

  await selectTarget(alice, 'MaterialBlock')
  await selectProperty(alice, '材质')
  await propertyForm(alice).locator('input[name="color"]').fill('#336699')
  await propertyForm(alice).locator('input[name="roughness"]').fill('0.25')
  await applyProperty(alice)
  await expect.poll(async () => {
    const scene = await sceneState()
    const overrides = scene.sheetsById.Scene.staticOverrides.byObject.MaterialBlock?.materialOverrides as
      Record<string, Record<string, unknown>> | undefined
    const slot = overrides && Object.values(overrides)[0]
    return slot ? { color: slot.color, roughness: slot.roughness } : undefined
  }, { timeout: 30_000 }).toEqual({ color: '#336699', roughness: 0.25 })
  console.log('P41 capabilities: material override committed')

  await selectProperty(alice, '贴图')
  await propertyForm(alice).locator('input[name="textureFile"]').setInputFiles({
    name: 'albedo.png', mimeType: 'image/png', buffer: onePixelPng,
  })
  await applyProperty(alice)
  const boundTexture = () => expect.poll(async () => {
    const scene = await sceneState()
    const overrides = scene.sheetsById.Scene.staticOverrides.byObject.MaterialBlock?.materialOverrides as
      Record<string, Record<string, unknown>> | undefined
    const slot = overrides && Object.values(overrides)[0]
    return typeof slot?.mapBlobId === 'string' ? slot.mapBlobId : undefined
  }, { timeout: 60_000 }).toMatch(/^[a-f0-9]{64}$/)
  await boundTexture()
  const sceneWithTexture = await sceneState()
  const overridesWithTexture = sceneWithTexture.sheetsById.Scene.staticOverrides.byObject.MaterialBlock
    ?.materialOverrides as Record<string, Record<string, unknown>>
  const textureId = String(Object.values(overridesWithTexture)[0]!.mapBlobId)
  const texture = await app.inject({
    method: 'GET', url: `/api/dramas/${dramaId}/stage-library/blobs/${textureId}`,
  })
  expect(texture.statusCode, texture.body).toBe(200)
  expect(texture.rawPayload.equals(onePixelPng)).toBe(true)
  console.log('P41 capabilities: texture upload and binding committed')

  await stageEdit({ type: 'extendTimeline', durationSeconds: 60 })
  await stageEdit({
    type: 'placeModel', assetId: 'dreamhorse-mannequin-manny-mixamo',
    position: { x: 0, y: 0, z: 0 }, name: 'MannyMix',
  })
  for (const page of pages) await expect(sceneObject(page, 'MannyMix')).toBeVisible({ timeout: 60_000 })
  await expect.poll(async () => (await placements()).find(entry => entry.key === 'MannyMix'), { timeout: 30_000 })
    .toBeTruthy()
  await stageEdit({
    type: 'applyCustomPose', objectId: 'model:MannyMix',
    bones: [{ name: 'mixamorigHips', rotation: [0, 0, 0.3826834, 0.9238795] }],
  })
  const poseBones = async () => {
    const scene = await sceneState()
    const raw = scene.sheetsById.Scene.staticOverrides.byObject.MannyMix?.pose
    const pose = JSON.parse(String(raw)) as { bones?: Record<string, { rotation?: number[] }> }
    return pose.bones ?? {}
  }
  await expect.poll(async () => (await poseBones()).mixamorigHips?.rotation?.[3], { timeout: 30_000 }).toBeGreaterThan(0.9)
  const poseBeforePipe = JSON.stringify(await poseBones())
  const rigPipe = `manny = object("model:MannyMix")
manny | fk("mixamorigLeftArm", [0, 0, 0.3826834, 0.9238795])
manny | ik("armL", [0.4, 1.2, 0.2], mode="local")`
  const rigPlan = await command({ type: 'validatePipe', script: rigPipe })
  const rigResult = await command({
    type: 'editStage', expectedRevision: rigPlan.revision,
    operation: { type: 'executePipe', script: rigPipe },
  })
  expect(rigResult.operation.objects.manny).toBe('model:MannyMix')
  await expect.poll(async () => JSON.stringify(await poseBones()), { timeout: 30_000 }).not.toBe(poseBeforePipe)
  console.log('P41 capabilities: real rig custom pose, FK and IK committed')

  const chunkScript = Array.from({ length: 65 }, (_, i) =>
    `part${i} = solid("result = box(1,1,1)")`).join('\n')
  const chunkPlan = await command({ type: 'validatePipe', script: chunkScript })
  const chunkResult = await command({
    type: 'editStage', expectedRevision: chunkPlan.revision,
    operation: { type: 'executePipe', script: chunkScript },
  })
  expect(Object.keys(chunkResult.operation.objects)).toHaveLength(65)
  expect(chunkResult.revision).toBe(chunkPlan.revision + 1)
  await expect.poll(async () => (await placements()).filter(entry => /^part\d+$/.test(entry.key)).length,
    { timeout: 30_000 }).toBe(65)
  console.log('P41 capabilities: Agent Pipe over 64 commands committed atomically')

  await selectTarget(alice, 'Box')
  await selectProperty(alice, '新建动作与动画块')
  const createForm = propertyForm(alice)
  await createForm.locator('input[name="track"]').fill('p4-track')
  await createForm.locator('input[name="strip"]').fill('p4-strip')
  await createForm.locator('input[name="action"]').fill('p4-action')
  await createForm.locator('input[name="start"]').fill('0')
  await createForm.locator('input[name="duration"]').fill('10')
  await createForm.locator('input[name="channel"]').fill('position')
  await createForm.locator('input[name="value"]').fill('0, 0, 0')
  await applyProperty(alice)
  const animationDoc = async () => {
    const scene = await sceneState()
    const raw = scene.sheetsById.Scene.staticOverrides.byObject.Box?.animationTracks
    return raw ? JSON.parse(String(raw)) as {
      tracks: Array<{ id: string; kind?: string; strips: Array<{ id: string; actionId?: string }> }>
      actions?: Array<{ id: string; channels: Array<{ kind?: string; keys: Array<{ id: string; timeMs: number; value: unknown; interpolation?: string }> }> }>
    } : undefined
  }
  await expect.poll(async () => (await animationDoc())?.tracks[0]?.strips[0]?.id, { timeout: 30_000 }).toBe('p4-strip')
  await selectProperty(alice, '动作关键帧')
  const keyForm = propertyForm(alice)
  await keyForm.locator('input[name="channel"]').fill('position')
  await keyForm.locator('input[name="time"]').fill('1')
  await keyForm.locator('input[name="value"]').fill('2, 0, 0')
  await keyForm.locator('input[name="strip"]').fill('p4-strip')
  await keyForm.locator('input[name="keyId"]').fill('second')
  await keyForm.locator('select[name="interpolation"]').selectOption('bezier')
  await keyForm.locator('input[name="handles"]').fill('0.25, 0, 0.75, 1')
  await applyProperty(alice)
  await expect.poll(async () => (await animationDoc())?.actions?.[0]?.channels[0]?.keys.map(key => ({
    id: key.id, timeMs: key.timeMs, value: key.value, interpolation: key.interpolation,
  })), { timeout: 30_000 }).toEqual([
    expect.objectContaining({ id: 'first', timeMs: 0 }),
    expect.objectContaining({ id: 'second', timeMs: 1000, value: { x: 2, y: 0, z: 0 }, interpolation: 'bezier' }),
  ])
  console.log('P41 capabilities: action strip and component keyframe committed')

  await expect.poll(async () => {
    const scene = await sceneState()
    const entries = JSON.parse(String(scene.sheetsById.Scene.staticOverrides.byObject.Placements.list)) as Array<{ key: string }>
    return entries.map(entry => entry.key).sort()
  }).toEqual(expect.arrayContaining(['Box', 'BoxCopy', 'MaterialBlock', 'ParentBox']))

  for (const page of pages) {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await ready(page)
    await sceneObject(page, 'BoxCopy').click()
    await expect(xField(page)).toHaveValue('2', { timeout: 30_000 })
  }
  expect(await xOf('Box')).toBe(2)
  expect(errors).toEqual([])
  console.log('P41 capabilities: reload persistence verified')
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
