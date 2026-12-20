import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Browser, type Page } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { buildServer } from '../../../server/src/server.js'
import { dramaMembers } from '../../../server/src/db/schema.js'
import { createLocalObjectStorage } from '../../../server/src/storage/local.js'
import { loadAuthority } from '../../../server/src/stage/authority/store.js'
import { launchStageBrowser } from './stage-browser.js'
import { createCustomAgentLlmProvider } from '@dreamloom/agent-runtime'
import { cameraEditorHeader } from '@dreamloom/script-core/camera-agent'
import { lastToolMessage, startModel, toolCall } from './stage-chat.js'

type Point = { x: number, y: number }

export async function runGestures(...checks: ((harness: GestureHarness) => Promise<void>)[]) {
  const work = await mkdtemp(join(tmpdir(), 'p41-gestures-'))
  const toolNames = {
    inspect: 'inspect_camera_studio',
    inspectModel: 'inspect_camera_studio_model',
    listResources: 'list_camera_studio_resources',
    validatePipe: 'validate_camera_studio_pipe',
    editStage: 'edit_camera_studio_stage',
  }
  let active: { tool: string, input: object, result?: unknown } | undefined
  const model = await startModel(chat => {
    if (!active) throw new Error('Unexpected Agent request')
    const last = lastToolMessage(chat)
    if (!last) {
      expect(chat.tools?.map(tool => tool.function.name)).toContain(active.tool)
      return toolCall(active.tool, active.input)
    }
    expect(last.tool_call_id).toBe(active.tool)
    active.result = JSON.parse(last.content)
    return { content: 'Done' }
  })
  function openServer() {
    const provider = createCustomAgentLlmProvider({
      id: 'custom-gestures', label: 'Gesture test', protocol: 'openai', baseUrl: model.baseUrl,
      apiKey: 'local', model: 'gesture-test',
    })
    return buildServer({
      agentLlm: { defaultProvider: provider.id, providers: new Map([[provider.id, provider]]) },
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
    const drama = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'P4.1 gestures' } })
    expect(drama.statusCode).toBe(201)
    const dramaId = drama.json().id
    await app.db.insert(dramaMembers).values({ dramaId, userId: 'bob', role: 'editor', createdAt: Date.now() })
    const collection = `/api/dramas/${dramaId}/scenes3d`

    const target = await app.listen({ host: '127.0.0.1', port: 0 })
    web = await createServer({
      root: join(import.meta.dirname, '../..'),
      server: { host: '127.0.0.1', port: 28_041, watch: null, hmr: false, proxy: { '/api': { target, ws: true } } },
    })
    await web.listen()
    const baseURL = web.resolvedUrls!.local[0]!
    browser = await launchStageBrowser()

    const errors: string[] = []

    for (const check of checks) {
      const started = performance.now()
      console.log(check.name, 'started')
      const created = await app.inject({ method: 'POST', url: collection, payload: { name: check.name, protocol: 4 } })
      expect(created.statusCode, created.body).toBe(201)
      const { id } = created.json().scene
      const path = `${collection}/${id}`
      let editorId: string | undefined
      async function open(user: string) {
        const context = await browser!.newContext({ baseURL, locale: 'zh-CN', viewport: { width: 1600, height: 900 } })
        await context.addCookies([{ name: 'editor', value: user, url: baseURL }])
        const page = await context.newPage()
        page.setDefaultTimeout(60_000)
        page.on('pageerror', error => { errors.push(error.message); console.error(user, error.message) })
        if (user === 'bob') page.on('response', response => {
          if (!response.url().endsWith('/stage-agent') || response.status() !== 204) return
          const request = response.request()
          const body = request.postDataJSON()
          if (body.type === 'scene' && body.sceneId === id) editorId = request.headers()[cameraEditorHeader]
        })
        await page.goto(`/#/dramas/${dramaId}/stage/${id}`, { waitUntil: 'domcontentloaded' })
        await expect(page.getByTestId('stage-editor')).toBeVisible({ timeout: 60_000 })
        return page
      }

      const observer = await open('alice')
      const page = await open('bob')
      const finish = async () => {
        await expect(page.getByText('Agent 正在编辑，仍可浏览场景', { exact: true })).toBeHidden()
      }
      async function send(command: object, expectedError?: string) {
        const { type, ...params } = command as { type: keyof typeof toolNames }
        await expect.poll(() => editorId, { timeout: 30_000 }).toBeTruthy()
        const base = `/api/dramas/${dramaId}/agent`
        const session = await page.request.post(base + '/sessions', { data: {} })
        await expect(session).toBeOK()
        const sessionId = (await session.json()).session.id
        active = { tool: toolNames[type], input: { sceneId: id, ...params } }
        const response = await page.request.post(base + '/chat', {
          headers: { origin: new URL(baseURL).origin, [cameraEditorHeader]: editorId! },
          data: { sessionId, messages: [{ id: sessionId, role: 'user', parts: [{ type: 'text', text: active.tool }] }] },
        })
        await expect(response).toBeOK()
        if (model.failures.length) throw model.failures[0]
        const result = active.result
        active = undefined
        if (!result) throw new Error((await response.text()).slice(-1000))
        expect(result).toMatchObject(expectedError ? { error: { code: expectedError } } : { type, sceneId: id })
        await finish()
        return result as Record<string, any>
      }
      const scene = async () => (await app!.inject({ method: 'GET', url: path })).json().scene
      const revision = async () => (await loadAuthority(app!.db, await scene()))!.revision
      const sync = async (version: number) => {
        for (const client of [page, observer]) {
          const status = client.getByTestId('stage-share-p4-status')
          await expect(status).toContainText('完整协作已连接', { timeout: 60_000 })
          await expect(status).toContainText(`v${version} ·`, { timeout: 30_000 })
        }
      }
      await sync(await revision())
      async function change(action: () => Promise<void>, timeout = 12_000) {
        const before = await revision()
        await action()
        await expect.poll(revision, { timeout }).toBe(before + 1)
        await sync(before + 1)
      }
      await check({
        page, observer, send, finish, commitStudio: change,
        read: async () => (await scene()).state,
        async edit(operation) {
          const expectedRevision = await revision()
          expect((await send({ type: 'inspect' })).revision).toBe(expectedRevision)
          const result = await send({ type: 'editStage', expectedRevision, operation })
          expect(result.revision).toBe(expectedRevision + 1)
          await sync(result.revision)
          return result
        },
        undo: timeout => change(() => page.getByRole('button', { name: '撤销我的操作' }).click(), timeout),
        redo: timeout => change(() => page.getByRole('button', { name: '重做我的操作' }).click(), timeout),
        restart: async () => {
          const version = await revision()
          const clients = [page, observer]
          const urls = clients.map(client => client.url())
          await Promise.all(clients.map(client => client.goto('about:blank')))
          editorId = undefined
          await app!.close()
          app = await openServer()
          await app.listen({ host: '127.0.0.1', port: Number(new URL(target).port) })
          await Promise.all(clients.map((client, index) => client.goto(urls[index]!, { waitUntil: 'domcontentloaded' })))
          await sync(version)
          expect(await revision()).toBe(version)
        },
        reopen: async () => {
          editorId = undefined
          const version = await revision()
          await Promise.all([page, observer].map(client => client.reload({ waitUntil: 'domcontentloaded' })))
          await sync(version)
        },
        drag: (from, to) => change(async () => {
          await page.mouse.move(from.x, from.y, { steps: 5 })
          await page.mouse.down()
          await page.mouse.move(to.x, to.y, { steps: 12 })
          await page.mouse.up()
        }),
      })
      expect(errors).toEqual([])
      console.log(check.name, 'passed', await revision(), Math.round(performance.now() - started), 'ms')
      await Promise.all([page, observer].map(client => client.context().close()))
    }
  } finally {
    await browser?.close()
    await web?.close()
    await app?.close()
    await model.close()
    await rm(work, { recursive: true, force: true })
  }
}

export interface GestureHarness {
  page: Page
  observer: Page
  send(command: object, expectedError?: string): Promise<any>
  edit(operation: object): Promise<any>
  finish(): Promise<void>
  read(): Promise<any>
  undo(timeout?: number): Promise<void>
  redo(timeout?: number): Promise<void>
  restart(): Promise<void>
  reopen(): Promise<void>
  drag(from: Point, to: Point): Promise<void>
  commitStudio(action: () => Promise<void>, timeout?: number): Promise<void>
}
