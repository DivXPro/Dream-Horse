// Dedicated server and two independent browser contexts. Run from the repo root:
// node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/stage-protocol4.mts
// Set CHROMIUM_PATH to use an installed Chromium instead of Playwright's binary.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Browser, type Page, type WebSocketRoute } from '@playwright/test'
import { launchStageBrowser } from './fixtures/stage-browser.js'
import { createServer, type ViteDevServer } from 'vite'
import { buildServer } from '../../server/src/server.js'
import { dramaMembers } from '../../server/src/db/schema.js'
import { createLocalObjectStorage } from '../../server/src/storage/local.js'

const position = { x: 0, y: 0, z: 0 }
const byObject = {
  Placements: { list: JSON.stringify([{ key: 'Box', position, primitive: 'box', uid: 'box' }]) },
  Box: { position },
}
const state = { definitionVersion: '0.4.0', revisionHistory: [], sheetsById: { Scene: { staticOverrides: { byObject } } } }

const work = await mkdtemp(join(tmpdir(), 'stage-protocol4-'))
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
  const drama = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'Two editors' } })
  expect(drama.statusCode).toBe(201)
  const dramaId = drama.json().id
  await app.db.insert(dramaMembers).values({ dramaId, userId: 'bob', role: 'editor', createdAt: Date.now() })
  const collection = `/api/dramas/${dramaId}/scenes3d`
  const created = await app.inject({ method: 'POST', url: collection, payload: { name: 'Stage' } })
  expect(created.statusCode).toBe(201)
  const { id, revision } = created.json().scene
  const path = `${collection}/${id}`
  const seed = await app.inject({ method: 'PUT', url: path, payload: { name: 'Stage', state, expectedRevision: revision } })
  expect(seed.statusCode).toBe(200)

  const target = await app.listen({ host: '127.0.0.1', port: 0 })
  web = await createServer({
    root: join(import.meta.dirname, '..'),
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, proxy: { '/api': { target, ws: true } } },
  })
  await web.listen()
  const baseURL = web.resolvedUrls!.local[0]!
  browser = await launchStageBrowser()
  const errors: string[] = []
  const endpoint = `/api/dramas/${dramaId}/stage-agent`
  let agent: WebSocketRoute
  let announced = false
  let serial = 0
  const writes: string[] = []
  const actors: string[] = []
  async function open(user: string) {
    const context = await browser!.newContext({ baseURL, locale: 'zh-CN', viewport: { width: 1600, height: 900 } })
    await context.addCookies([{ name: 'editor', value: user, url: baseURL }])
    const page = await context.newPage()
    page.setDefaultTimeout(60_000)
    page.on('response', async response => {
      if (!response.url().endsWith(path + '/protocol') || response.request().postDataJSON().request.kind !== 'commit') return
      const { receipt } = await response.json().catch(() => ({}))
      if (receipt) actors.push(user + ':' + receipt.actor.type)
    })
    page.on('pageerror', error => { errors.push(error.message); console.error(user, error.message) })
    page.on('request', req => {
      if (req.url().endsWith(path) && ['PATCH', 'PUT'].includes(req.method())) writes.push(req.method())
      if (req.url().endsWith(path + '/moves')) writes.push('moves')
    })
    if (user === 'bob') {
      // Simulate the Agent command transport only, as in stage-modeling.spec.ts.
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
  const box = (page: Page) => page.getByRole('region', { name: '场景对象', exact: true })
    .getByRole('listitem').filter({ hasText: /^Box$/ })
  const xField = (page: Page) => page.getByRole('textbox', { name: '位置 X', exact: true })
  async function move(page: Page, x: number) {
    await box(page).click()
    const input = xField(page)
    await input.click()
    await input.press('ControlOrMeta+A')
    await input.pressSequentially(String(x))
    await input.press('Enter')
  }
  const read = async () => (await app!.inject({ method: 'GET', url: path })).json()
  async function converged(x: number, pages: Page[]) {
    await expect.poll(async () => (await read()).scene.state.sheetsById.Scene.staticOverrides.byObject.Box.position.x,
      { timeout: 30_000 }).toBe(x)
    for (const page of pages) {
      await expect.poll(() => page.evaluate(async ({ file, id }) => {
        const { boxPosition } = await import(file)
        return boxPosition(id)
      }, { file: '/e2e/fixtures/stage-committed.ts', id }), { timeout: 30_000 }).toEqual({ x, y: 0, z: 0 })
    }
    console.log({ x, clients: pages.length, revision: (await read()).scene.revision })
  }
  const alice = await open('alice')
  await move(alice, 1)
  await converged(1, [alice])
  await alice.getByTestId('stage-share-full').click()
  console.log('Activating protocol 4')
  const ready = async (page: Page) => {
    await expect(page.getByTestId('stage-share-p4-status')).toContainText('完整协作已连接', { timeout: 60_000 })
    await expect(page.getByTestId('stage-share-move')).toHaveCount(0)
    await expect(box(page)).toBeVisible({ timeout: 20_000 })
  }
  await ready(alice)
  console.log('Alice connected')
  expect(await read()).toMatchObject({ protocol: 4, collaboration: true })
  expect(writes.length).toBeGreaterThan(0)
  writes.length = 0
  const bob = await open('bob')
  await ready(bob)
  const pages = [alice, bob]
  await converged(1, pages)
  await move(alice, 2)
  await converged(2, pages)
  await move(bob, 3)
  await converged(3, pages)
  expect(actors).toEqual(['alice:human', 'bob:human'])
  await bob.getByRole('button', { name: '撤销我的操作' }).click()
  await converged(2, pages)
  await bob.getByRole('button', { name: '重做我的操作' }).click()
  await converged(3, pages)

  let holdNextCommit = false
  let commitArrived: (() => void) | undefined
  let releaseHeldCommit: (() => void) | undefined
  await bob.route('**/protocol', async route => {
    if (!holdNextCommit || route.request().method() !== 'POST') return route.continue()
    const body = route.request().postDataJSON()
    if (body?.request?.kind !== 'commit') return route.continue()
    holdNextCommit = false
    commitArrived?.()
    await new Promise<void>((resolve) => { releaseHeldCommit = resolve })
    await route.continue()
  })
  const arrived = new Promise<void>((resolve) => { commitArrived = resolve })

  async function command(command: object, expectedError?: string) {
    const commandId = ++serial
    const response = bob.waitForRequest(req =>
      req.url().endsWith(endpoint) && req.method() === 'POST' && req.postDataJSON().id === commandId)
    agent.send(JSON.stringify({ type: 'command', request: {
      id: commandId, dramaId, sceneId: id, turnId: 'shared', command: { ...command, sceneId: id },
    } }))
    const body = (await response).postDataJSON()
    expect(body.error, JSON.stringify(body)).toBe(expectedError)
    return body.result
  }
  await expect.poll(() => announced, { timeout: 30_000 }).toBe(true)
  const before = await command({ type: 'inspect' })
  expect(before.objects).toContainEqual(expect.objectContaining({ objectId: 'model:Box', position: { x: 3, y: 0, z: 0 } }))
  const edit = {
    type: 'editStage', expectedRevision: before.revision,
    operation: { type: 'transformModel', objectId: 'model:Box', transform: { position: { x: 4, y: 0, z: 0 } } },
  }
  holdNextCommit = true
  const pendingEdit = command(edit)
  void pendingEdit.catch(() => {})
  try {
    await arrived
    for (const page of pages) {
      await expect(page.getByTestId('stage-share-p4-status')).toHaveAttribute('data-editing', 'true')
      const agentStatus = page.getByTestId('stage-share-agent-status')
      await expect(agentStatus).toContainText('Agent 协作编辑中')
      await agentStatus.hover()
      await expect(page.getByRole('tooltip')).toContainText('正在编辑：Box')
      await page.mouse.move(0, 0)
      const agentLock = page.locator('[data-shared-agent-lock]')
      await expect(agentLock).toBeVisible()
      await expect(agentLock).toHaveAttribute('title', /Box/)
      await expect(agentLock.locator('[aria-label]')).toHaveAttribute('aria-label', /Box/)
    }
  } finally {
    releaseHeldCommit?.()
  }
  await pendingEdit
  await converged(4, pages)
  for (const page of pages) {
    await expect(page.getByTestId('stage-share-p4-status')).toHaveAttribute('data-editing', 'false')
    await expect(page.getByTestId('stage-share-agent-status')).toHaveCount(0)
    await expect(page.locator('[data-shared-agent-lock]')).toHaveCount(0)
  }
  await command(edit, 'REVISION_CONFLICT')
  const script = 'box = primitive("box", name="Block")\nbox | position(1, 0, 0)'
  const plan = await command({ type: 'validatePipe', script })
  expect(plan.revision).toBe(before.revision + 1)
  const result = await command({
    type: 'editStage', expectedRevision: plan.revision, operation: { type: 'executePipe', script },
  })
  expect(result.operation.objects.box).toBe('model:Block')
  const outlineItem = (page: Page, name: string) => page.getByRole('region', { name: '场景对象', exact: true })
    .getByText(name, { exact: true })
  for (const page of pages) await expect(outlineItem(page, 'Block')).toBeVisible({ timeout: 30_000 })
  expect(actors.slice(-2)).toEqual(['bob:agent', 'bob:agent'])
  console.log('Agent move, revision conflict and Pipe verified')
  agent!.send(JSON.stringify({ type: 'turnEnded', turnId: 'shared' }))
  await alice.reload({ waitUntil: 'domcontentloaded' })
  await ready(alice)
  console.log('Alice connected')
  await converged(4, pages)
  await move(alice, 5)
  await converged(5, pages)
  await expect(outlineItem(alice, 'Block')).toBeVisible()
  await alice.getByTestId('shared-structure-toggle').click()
  await alice.getByTestId('shared-structure-mesh').click()
  await alice.getByTestId('shared-structure-value').fill('New mesh')
  await alice.getByTestId('shared-structure-confirm').click()
  for (const page of pages) await expect(outlineItem(page, 'New mesh')).toBeVisible({ timeout: 30_000 })
  const final = await read()
  expect(final.scene.revision).toBe(12)
  expect(JSON.parse(final.scene.state.sheetsById.Scene.staticOverrides.byObject.Placements.list))
    .toContainEqual(expect.objectContaining({ key: 'New mesh' }))
  console.log({ revision: final.scene.revision, actors })
  expect(writes).toEqual([])
  expect(errors).toEqual([])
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
