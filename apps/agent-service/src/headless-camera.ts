import { randomUUID } from 'node:crypto'
import { chromium, type Browser, type Page } from 'playwright-core'
import {
  CameraAgentError, cameraAgentErrorCodes, headlessCameraTools, parseCameraAgentCommand, parseCameraAgentResult,
  type CameraAgentCommand, type CameraAgentExecutor, type CameraAgentScope,
} from '@dreamloom/script-core/camera-agent'

type Binding = CameraAgentScope & {
  origin: string
  sceneId: string
  executablePath?: string
  storageState?: string
  chromiumSandbox?: boolean
}
type Dispatch = { id: number; turnId: string; dramaId: string; sceneId: string; command: CameraAgentCommand }
type Reply = { error?: string; pipe?: unknown; result?: {
  revision?: number; directory?: { revision: number }; path?: { revision: number }; track?: { revision: number }
} }
type Run = (request: Dispatch, signal: AbortSignal) => Promise<Reply>
declare global {
  interface Window {
    dreamloomHeadless?: {
      attach(scene: Pick<Dispatch, 'dramaId' | 'sceneId'>, run: Run): void
      run?: Run
    }
  }
}

// One trusted deployment binding owns one private page. Keep it across MCP requests
// for selection and revision continuity. Never take an editor ID from a tool call.
export function createHeadlessCamera(binding: Binding) {
  const { origin, dramaId, sceneId, sessionId, userId } = binding
  const url = new URL(origin)
  if (url.origin !== origin || !(url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
      ![dramaId, sceneId, sessionId].every(id => typeof id === 'string' && /^[\w-]{1,128}$/.test(id)) || !userId) {
    throw new Error('Invalid headless camera binding')
  }
  const target = origin + '/#/dramas/' + dramaId + '/stage/' + sceneId
  let browser: Browser | undefined
  let page: Page | undefined
  let busy = false
  let closed = false
  let serial = 0
  async function dispose() {
    const previous = browser
    page = undefined
    browser = undefined
    await previous?.close().catch(() => {})
  }
  async function verifySession(tab: Page) {
    // A stored cookie may expire or switch accounts while the page is still open.
    const sessions = await tab.request.get(origin + '/api/dramas/' + dramaId + '/agent/sessions', { maxRedirects: 0 })
    try {
      if (!sessions.ok() || !(await sessions.json()).sessions.some((s: { id: string }) => s.id === sessionId)) {
        throw new CameraAgentError('EDITOR_UNAVAILABLE')
      }
    } finally {
      await sessions.dispose()
    }
  }
  async function open(signal: AbortSignal) {
    if (page && !page.isClosed()) {
      await verifySession(page)
      return page
    }
    await dispose()
    browser = await chromium.launch({
      headless: true,
      chromiumSandbox: binding.chromiumSandbox ?? true,
      ...(binding.executablePath && { executablePath: binding.executablePath }),
    })
    if (closed || signal.aborted) throw new CameraAgentError('ABORTED')
    const tab = await browser.newPage(binding.storageState ? { storageState: binding.storageState } : {})
    await verifySession(tab)
    await tab.route('**/*', route => {
      const request = route.request()
      if (request.isNavigationRequest() && new URL(request.url()).origin !== origin) return route.abort()
      return route.continue()
    })
    await tab.addInitScript(({ origin, dramaId, sceneId }) => {
      if (location.origin !== origin || window !== window.top) return
      window.dreamloomHeadless = {
        attach(scene, run) {
          if (scene.dramaId !== dramaId || scene.sceneId !== sceneId) return
          // Workbench revisions restart on every mount. Only translate a token
          // issued by this particular editor, including after an automatic reload.
          const words = crypto.getRandomValues(new Uint32Array(2))
          const base = (words[0]! & 0xfffff) * 2 ** 32 + words[1]!
          let last: number | undefined
          this.run = async (request, signal) => {
            const { command } = request
            const { type } = command
            if (type === 'editStage' || type === 'createCamera' || type === 'updateCamera') {
              if (last === undefined || command.expectedRevision !== base + last) {
                return { error: 'REVISION_CONFLICT' }
              }
              command.expectedRevision = last
            }
            const reply = await run(request, signal)
            const versioned = type === 'listResources' ? reply.result?.directory ?? reply.result?.path ?? reply.result?.track : reply.result
            if (versioned?.revision !== undefined) {
              last = versioned.revision
              versioned.revision = base + last
            }
            return reply
          }
        },
      }
    }, { origin, dramaId, sceneId })
    await tab.goto(target, { waitUntil: 'domcontentloaded' })
    await tab.waitForFunction(() => !!window.dreamloomHeadless?.run, undefined, { timeout: 60_000 })
    page = tab
    return tab
  }
  function bind(scope: CameraAgentScope, lifetime: AbortSignal): CameraAgentExecutor | undefined {
    if (closed || scope.dramaId !== dramaId || scope.sessionId !== sessionId || scope.userId !== userId) return
    return async (input, cancellation) => {
      const command = parseCameraAgentCommand(input)
      if (!Object.hasOwn(headlessCameraTools, command.type)) throw new CameraAgentError('COMMAND_FAILED')
      if (command.sceneId !== undefined && command.sceneId !== sceneId) throw new CameraAgentError('SCENE_MISMATCH')
      const signal = cancellation ? AbortSignal.any([lifetime, cancellation]) : lifetime
      if (closed || signal.aborted) throw new CameraAgentError('ABORTED')
      if (busy) throw new CameraAgentError('EDITOR_UNAVAILABLE')
      busy = true
      const abort = () => { void dispose() }
      signal.addEventListener('abort', abort, { once: true })
      try {
        const tab = await open(signal)
        signal.throwIfAborted()
        if (tab.url() !== target) throw new CameraAgentError('EDITOR_UNAVAILABLE')
        const reply = await tab.evaluate(async ({ target, request }) => {
          if (location.href !== target) throw new Error('Unexpected editor navigation')
          const host = window.dreamloomHeadless!
          const active = new AbortController()
          window.addEventListener('pagehide', () => active.abort(), { once: true, signal: active.signal })
          try { return await host.run!(request, active.signal) }
          finally { active.abort() }
        }, { target, request: { id: ++serial, turnId: randomUUID(), dramaId, sceneId, command } })
        signal.throwIfAborted()
        if (reply.error) throw new CameraAgentError(cameraAgentErrorCodes.find(code => code === reply.error) ?? 'COMMAND_FAILED', reply.pipe)
        const result = parseCameraAgentResult(reply.result, command)
        if (result.type !== command.type || result.sceneId !== sceneId) throw new CameraAgentError('COMMAND_FAILED')
        return result
      } catch (error) {
        // Never retry a mutation. A failed save or broken renderer must not leave
        // an uncommitted page serving subsequent reads.
        if (!page || !(error instanceof CameraAgentError) || error.code === 'COMMAND_FAILED' || error.code === 'EDITOR_UNAVAILABLE' || error.code === 'ABORTED') await dispose()
        if (signal.aborted) throw new CameraAgentError('ABORTED')
        if (error instanceof CameraAgentError) throw error
        throw new CameraAgentError('EDITOR_UNAVAILABLE')
      } finally {
        signal.removeEventListener('abort', abort)
        busy = false
      }
    }
  }
  return { bind, async close() { closed = true; await dispose() } }
}
