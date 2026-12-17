// Dedicated server and two independent browser contexts. Run from the repo root:
// node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/stage-sharing.mts
// Set CHROMIUM_PATH to use an installed Chromium instead of Playwright's binary.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect, type Browser, type Page } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { buildServer } from '../../server/src/server.js'
import { dramaMembers, scene3dPatchReceipts } from '../../server/src/db/schema.js'
import { createLocalObjectStorage } from '../../server/src/storage/local.js'

const position = { x: 0, y: 0, z: 0 }
const modelingDocument = JSON.stringify({
  schema: 1, semantics: 'solid-v1', unit: 'm', up: 'Y', pivot: [0, 0, 0],
  base: { id: 'box', kind: 'box', size: ['width', 'height', 'depth'].map(bind => ({ bind })), anchor: 'bottomCenter' },
  modifiers: [], slots: [{ id: 'body', label: 'Body' }],
})
const byObject = {
  Placements: { list: JSON.stringify([{ key: 'Box', position, procedural: { schema: 1, uid: 'box' } }]) },
  Box: { position, modelingDocument },
}
const state = { definitionVersion: '0.4.0', revisionHistory: [], sheetsById: { Scene: { staticOverrides: { byObject } } } }

const work = await mkdtemp(join(tmpdir(), 'stage-sharing-'))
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
  const created = await app.inject({ method: 'POST', url: collection, payload: { name: 'Box' } })
  expect(created.statusCode).toBe(201)
  const { id, revision } = created.json().scene
  const path = `${collection}/${id}`
  const seed = await app.inject({ method: 'PUT', url: path, payload: { name: 'Box', state, expectedRevision: revision } })
  expect(seed.statusCode).toBe(200)

  const target = await app.listen({ host: '127.0.0.1', port: 0 })
  web = await createServer({
    root: join(import.meta.dirname, '..'),
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, proxy: { '/api': { target, ws: true } } },
  })
  await web.listen()
  const baseURL = web.resolvedUrls!.local[0]!
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  })
  const errors: string[] = []
  let droppedRevision = 0
  const dropped: number[] = []
  const snapshots: number[] = []
  async function open(user: string) {
    const context = await browser!.newContext({ baseURL, locale: 'zh-CN', viewport: { width: 1600, height: 900 } })
    await context.addCookies([{ name: 'editor', value: user, url: baseURL }])
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', error => { errors.push(error.message); console.error(user, error.message) })
    if (user === 'bob') {
      await page.routeWebSocket('**' + path + '/events', socket => {
        const upstream = socket.connectToServer()
        upstream.onMessage(message => {
          const { revision } = JSON.parse(String(message))
          if (revision === droppedRevision) dropped.push(revision)
          else socket.send(message)
        })
      })
    }
    page.on('response', async response => {
      if (response.request().method() === 'GET' && response.url().endsWith(path) && response.ok()) {
        const body = await response.body().catch(() => null)
        if (body) snapshots.push(body.byteLength)
      }
    })
    await page.goto(`/#/dramas/${dramaId}/stage/${id}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('stage-editor')).toBeVisible({timeout: 60_000})
    console.log(user, 'stage editor visible')
    return page
  }
  const control = (page: Page, name: string) => page.getByTestId('stage-share-' + name)
  async function ready(page: Page, revision: number, x: number) {
    await page.waitForFunction(({ revision, x }) => {
      const status = document.querySelector<HTMLElement>('[data-testid=stage-share-status]')
      const input = document.querySelector<HTMLInputElement>('[data-testid=stage-share-x]')
      return status?.dataset.phase === 'ready' && status.dataset.revision === String(revision) && input?.value === String(x)
    }, { revision, x })
  }
  async function verifyWorkbench(x: number) {
    for (const page of pages) {
      const actual = await page.evaluate(async ({ file, id }) => {
        const { boxPosition } = await import(file)
        return boxPosition(id)
      }, { file: '/e2e/fixtures/stage-committed.ts', id })
      expect(actual).toEqual({ x, y: 0, z: 0 })
    }
  }
  async function move(page: Page, x: number) {
    await control(page, 'x').fill(String(x))
    await control(page, 'move').click()
  }
  const alice = await open('alice')
  await control(alice, 'toggle').click()
  await ready(alice, 3, 0)
  console.log('Alice enabled sharing')
  const bob = await open('bob')
  await ready(bob, 3, 0)
  console.log('Bob joined')
  const pages = [alice, bob]
  const canvases = await Promise.all(pages.map(async page => {
    await expect(control(page, 'uid')).toHaveAttribute('data-uid', 'box')
    const canvas = page.locator('.stage-editor-canvas canvas').first()
    await expect(canvas).toBeVisible()
    return canvas.elementHandle()
  }))
  await verifyWorkbench(0)
  const timings: number[] = []
  async function transfer(from: Page, to: Page, revision: number, x: number) {
    await control(from, 'x').fill(String(x))
    const sent = from.waitForRequest(req => req.method() === 'POST' && req.url().endsWith(path + '/moves'))
      .then(() => performance.now())
    const start = performance.now()
    await control(from, 'move').click()
    await ready(to, revision, x)
    timings.push(Math.round(performance.now() - start))
    console.log({ revision, x, elapsedMs: timings.at(-1), requestToPeerMs: Math.round(performance.now() - await sent) })
    await ready(from, revision, x)
    await verifyWorkbench(x)
  }
  await transfer(alice, bob, 4, 1)
  await transfer(bob, alice, 5, -1)
  expect((await app.db.select().from(scene3dPatchReceipts)).map(r => r.userId).sort()).toEqual(['alice', 'bob'])

  // Bob's unsubmitted edit must survive a newer remote revision. Submitting
  // the stale move must fail, and only an explicit discard replaces his draft.
  await control(bob, 'x').fill('9')
  await move(alice, 2)
  await ready(alice, 6, 2)
  await expect(control(bob, 'status')).toHaveAttribute('data-phase', 'pending', { timeout: 15_000 })
  const stale = bob.waitForResponse(r => r.url().endsWith(path + '/moves'))
  await control(bob, 'move').click()
  expect((await stale).status()).toBe(412)
  await expect(control(bob, 'status')).toHaveAttribute('data-phase', 'conflict')
  await expect(control(bob, 'x')).toHaveValue('9')
  await control(bob, 'discard').click()
  await ready(bob, 6, 2)
  console.log('Conflict resolved')

  // Forward to Fastify, but throw away the acknowledgement. The client's
  // retry must carry the same key and return the already committed revision.
  let disconnected = true
  const keys: string[] = []
  await bob.route('**' + path + '/moves', async route => {
    keys.push(route.request().headers()['idempotency-key']!)
    if (!disconnected) return route.continue()
    if (keys.length === 1) {
      const response = await route.fetch()
      expect(response.status()).toBe(200)
    }
    await route.abort('connectionreset')
  })
  await move(bob, -2)
  await expect(control(bob, 'status')).toHaveAttribute('data-phase', 'offline')
  await expect(control(bob, 'x')).toHaveValue('-2')
  await ready(alice, 7, -2)
  disconnected = false
  await Promise.all(pages.map(page => ready(page, 7, -2)))
  expect(keys.length).toBeGreaterThanOrEqual(2)
  expect([...new Set(keys)]).toEqual([expect.any(String)])
  await verifyWorkbench(-2)
  console.log('Lost acknowledgement replayed')

  droppedRevision = 8
  await transfer(alice, bob, 8, 3)
  expect(dropped).toContain(8)
  await control(bob, 'status').click()
  await bob.keyboard.press('Control+z')
  await verifyWorkbench(3)

  // Disconnect before the request even reaches the server. The draft stays
  // visible locally while Alice and the database retain the last commit.
  await bob.unroute('**' + path + '/moves')
  await control(bob, 'x').fill('-3')
  await bob.context().setOffline(true)
  await control(bob, 'move').click()
  await expect(control(bob, 'status')).toHaveAttribute('data-phase', 'offline')
  await expect(control(bob, 'x')).toHaveValue('-3')
  await ready(alice, 8, 3)
  expect(await app.db.select().from(scene3dPatchReceipts)).toHaveLength(5)
  await bob.context().setOffline(false)
  await Promise.all(pages.map(page => ready(page, 9, -3)))
  await verifyWorkbench(-3)
  console.log('Offline move reconnected')

  const final = (await app.inject({ method: 'GET', url: path })).json()
  expect(final.scene.revision).toBe(9)
  expect(final.scene.state.sheetsById.Scene.staticOverrides.byObject.Box.position.x).toBe(-3)
  expect(await app.db.select().from(scene3dPatchReceipts)).toHaveLength(6)
  for (const canvas of canvases) expect(await canvas!.evaluate(node => node.isConnected)).toBe(true)
  expect(errors).toEqual([])
  expect(snapshots.length).toBeGreaterThan(0)
  console.log({ stateBytes: Buffer.byteLength(JSON.stringify(final.scene.state)), snapshotBytes: snapshots, timings })
} finally {
  await browser?.close()
  await web?.close()
  await app?.close()
  await rm(work, { recursive: true, force: true })
}
