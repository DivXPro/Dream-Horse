import type { FilmInteractionTemplate, FilmPluginRef } from '@dreamloom/wrangler'
import type { MediaResolver } from '@dreamloom/wrangler/web'
import type {
  InteractionChoiceFrame,
  InteractionFrame,
  InteractionMountContext,
  InteractionRendererHandle,
  InteractionSettlementFrame,
  PluginRuntimeId,
  PluginRuntimeMap,
  WranglerRendererPlugin,
  WranglerInteractionPlugin,
} from '@dreamloom/wrangler-plugin-sdk'
import { assertTrustedPluginUrl, createDefaultPluginCatalog, PluginLoadError } from './plugin-catalog.js'
import type { PluginCatalog, PluginIssue, PluginResolution } from './plugin-catalog.js'

export type { PluginIssue } from './plugin-catalog.js'

type Dispatch = InteractionMountContext<unknown>['dispatch']
type Plugin = WranglerInteractionPlugin<unknown>
type ImportModule = (href: string) => Promise<unknown>
type Ready = { plugin: Plugin; config: unknown; runtimes: Readonly<Partial<PluginRuntimeMap>> }
type Instance = { root: HTMLElement; controller: AbortController; handle: InteractionRendererHandle | undefined }
const runtimeExport = { gsap: 'timeline', three: 'WebGLRenderer' } as const satisfies Record<PluginRuntimeId, string>
const legacyTemplates: readonly FilmInteractionTemplate[] = ['choice', 'action']

type Visit = {
  ref: FilmPluginRef
  template: FilmInteractionTemplate | undefined
  container: HTMLElement
  dispatch: Dispatch
  controller: AbortController
  mode: 'unselected' | 'fallback' | 'plugin'
  visible: boolean
  issue?: PluginIssue
  ready?: Ready
  instance?: Instance
}

function nativeImport(href: string): Promise<unknown> {
  return import(/* @vite-ignore */ href)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isPlugin(value: unknown): value is Plugin {
  return isObject(value) && value.apiVersion === 1 && typeof value.parseConfig === 'function'
    && (value.supportedTemplates === undefined || Array.isArray(value.supportedTemplates))
    && isObject(value.renderer) && typeof value.renderer.mount === 'function'
}

function parseConfig(plugin: unknown, { ref, template }: Visit, runtimes: Ready['runtimes']): Ready {
  if (!isPlugin(plugin)) throw new PluginLoadError('incompatible')
  const supported = plugin.supportedTemplates ?? legacyTemplates
  if (template && !supported.includes(template)) throw new PluginLoadError('unsupported-template')
  try {
    return { plugin, config: plugin.parseConfig(ref.config), runtimes }
  } catch {
    throw new PluginLoadError('invalid-config')
  }
}

export function createPluginHost({
  window,
  trustedOrigins = [],
  catalog = createDefaultPluginCatalog(window, trustedOrigins),
  renderers,
  prepareAudio,
  resolveMedia,
  onChange,
}: {
  window: Window
  catalog?: PluginCatalog | undefined
  trustedOrigins?: readonly string[] | undefined
  renderers?: Readonly<Record<string, WranglerRendererPlugin>> | undefined
  prepareAudio?: (ref: string) => void
  resolveMedia?: MediaResolver
  onChange: () => void
}, importModule: ImportModule = nativeImport) {
  const imports = new Map<string, Promise<unknown>>()
  const sourceImports = new Map<string, Promise<unknown>>()
  let current: Visit | undefined
  let disposed = false

  function importCached(cache: Map<string, Promise<unknown>>, key: string, load: () => Promise<unknown>) {
    const existing = cache.get(key)
    if (existing) return existing
    const pending = load().catch((error: unknown) => {
      cache.delete(key)
      throw error
    })
    cache.set(key, pending)
    return pending
  }

  function importTrusted(moduleUrl: URL) {
    let url: URL
    try {
      url = new URL(moduleUrl.href)
    } catch {
      throw new PluginLoadError('untrusted-url')
    }
    const { href } = assertTrustedPluginUrl(url, window.location.origin, trustedOrigins)
    return importCached(imports, href, () => importModule(href))
  }

  async function importPlugin(resolution: PluginResolution, ref: FilmPluginRef, signal: AbortSignal) {
    if (resolution.moduleUrl) return importTrusted(resolution.moduleUrl)

    const sourceUrl = resolution.sourceUrl
      && assertTrustedPluginUrl(resolution.sourceUrl, window.location.origin, trustedOrigins)
    const key = JSON.stringify([ref.id, ref.version, sourceUrl?.href, resolution.revision])
    const cached = sourceImports.get(key)
    if (cached) return cached

    let source: string | undefined
    if (sourceUrl) {
      const response = await window.fetch(sourceUrl.href, { signal, redirect: 'error' })
      if (!response.ok) throw new PluginLoadError('load-failed')
      source = await response.text()
    } else {
      source = await resolution.loadSource?.(signal)
    }
    signal.throwIfAborted()
    if (typeof source !== 'string' || !source.trim()) throw new PluginLoadError('load-failed')

    return importCached(sourceImports, key, async () => {
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
      try {
        return await importModule(url)
      } finally {
        URL.revokeObjectURL(url)
      }
    })
  }

  async function loadRuntime<Id extends PluginRuntimeId>(
    id: Id, signal: AbortSignal, pinned: PluginResolution['runtimeModules'],
  ): Promise<PluginRuntimeMap[Id]> {
    try {
      if (!Object.hasOwn(runtimeExport, id)) throw new PluginLoadError('runtime-unavailable')
      const runtime = pinned ? pinned[id] : await catalog.resolveRuntime?.(id, signal)
      signal.throwIfAborted()
      if (!runtime || typeof runtime.version !== 'string' || !runtime.version.trim()) {
        throw new PluginLoadError('runtime-unavailable')
      }
      const module = await importTrusted(runtime.moduleUrl)
      signal.throwIfAborted()
      if (isObject(module) && module.version === runtime.version && isObject(module.default)
        && typeof module.default[runtimeExport[id]] === 'function') {
        return module.default as PluginRuntimeMap[Id]
      }
    } catch (error) {
      if (error instanceof PluginLoadError && error.code === 'untrusted-url') throw error
    }
    throw new PluginLoadError('runtime-unavailable')
  }

  function setIssue(visit: Visit, code: PluginIssue['code']) {
    if (visit.issue?.code === code) return false
    visit.issue = { ref: { id: visit.ref.id, version: visit.ref.version }, code }
    return true
  }

  async function load(visit: Visit) {
    const { signal } = visit.controller
    let ready: Ready
    try {
      const resolution = await catalog.resolve({ id: visit.ref.id, version: visit.ref.version }, signal)
      if (current !== visit || signal.aborted) return
      if (!resolution) throw new PluginLoadError('not-found')
      const [module, runtimeEntries] = await Promise.all([
        importPlugin(resolution, visit.ref, signal),
        Promise.all([...new Set(resolution.requires)].map(async (id) =>
          [id, await loadRuntime(id, signal, resolution.runtimeModules)] as const)),
      ])
      if (current !== visit || signal.aborted) return
      ready = parseConfig(isObject(module) ? module.default : undefined, visit, Object.fromEntries(runtimeEntries))
    } catch (error) {
      if (current !== visit || signal.aborted) return
      if (setIssue(visit, error instanceof PluginLoadError ? error.code : 'load-failed')) onChange()
      return
    }
    if (current === visit && !signal.aborted && visit.mode === 'unselected') visit.ready = ready
  }

  function release(instance: Instance) {
    instance.controller.abort()
    try {
      instance.handle?.dispose()
    } catch {
      return
    } finally {
      instance.root.remove()
    }
  }

  function clear(visit: Visit) {
    const instance = visit.instance
    delete visit.instance
    visit.visible = false
    visit.container.hidden = true
    if (instance) release(instance)
  }

  function failRenderer(visit: Visit) {
    visit.mode = 'fallback'
    setIssue(visit, 'renderer-failed')
    clear(visit)
  }

  function leave() {
    const visit = current
    current = undefined
    if (!visit) return
    visit.controller.abort()
    clear(visit)
  }

  function prepare(
    ref: FilmPluginRef | undefined, container: HTMLElement, dispatch: Dispatch,
    template?: FilmInteractionTemplate,
  ) {
    if (disposed) return
    leave()
    container.hidden = true
    if (!ref) return
    const visit: Visit = { ref, template, container, dispatch, controller: new AbortController(), mode: 'unselected', visible: false }
    current = visit
    const key = `${ref.id}@${ref.version}`
    if (renderers && Object.hasOwn(renderers, key)) {
      try {
        visit.ready = parseConfig(renderers[key], visit, {})
      } catch (error) {
        setIssue(visit, error instanceof PluginLoadError ? error.code : 'invalid-config')
      }
    } else return load(visit)
  }

  function mount(visit: Visit, ready: Ready) {
    const root = visit.container.ownerDocument.createElement('div')
    root.style.position = 'absolute'
    root.style.inset = '0'
    root.style.pointerEvents = 'none'
    const instance: Instance = { root, controller: new AbortController(), handle: undefined }
    visit.instance = instance
    visit.container.append(root)
    instance.handle = ready.plugin.renderer.mount({
      container: root,
      config: ready.config as InteractionMountContext<unknown>['config'],
      runtimes: ready.runtimes,
      ...(visit.template && { template: visit.template }),
      ...(visit.ref.slotBindings && { choiceSlots: Object.freeze({ ...visit.ref.slotBindings }) }),
      ...(prepareAudio && { prepareAudio: (ref: string) => {
        if (current === visit && visit.instance === instance) prepareAudio(ref)
      } }),
      ...(resolveMedia && { resolveMedia: (ref: string, context: { signal: AbortSignal }) => {
        const signal = AbortSignal.any([context.signal, instance.controller.signal])
        signal.throwIfAborted()
        return resolveMedia(ref, { signal })
      } }),
      dispatch(intent) {
        if (current !== visit || visit.instance !== instance || !visit.visible) {
          return { accepted: false, reason: 'stale-media' }
        }
        return visit.dispatch(intent)
      },
    })
    if (current !== visit || visit.instance !== instance) release(instance)
    else if (!instance.handle || typeof instance.handle.update !== 'function'
      || typeof instance.handle.dispose !== 'function') {
      throw new PluginLoadError('renderer-failed')
    }
  }

  function update(frame: InteractionFrame, hold = false): boolean {
    const visit = current
    if (!visit) return false
    if (frame.actions.length > 0 && visit.ready?.plugin.supportedTemplates?.includes('action') === false) {
      clear(visit)
      return false
    }
    const available = hold || frame.actions.length > 0 || frame.options.length > 0
      || Boolean(frame.pathOptions?.length) || frame.challenge !== undefined
    const wasVisible = visit.visible
    visit.visible = available
    if (available && visit.mode === 'unselected') {
      visit.mode = visit.ready ? 'plugin' : 'fallback'
      if (!visit.ready && !visit.issue) setIssue(visit, 'not-ready')
    }
    if (!visit.ready || visit.mode !== 'plugin') {
      if (wasVisible && !available) visit.controller.abort()
      return false
    }

    visit.container.hidden = !available
    try {
      if (available && !visit.instance) mount(visit, visit.ready)
      if (current !== visit) return false
      if ((available || wasVisible) && visit.instance?.handle) {
        visit.instance.handle.update(frame)
      }
      return current === visit && visit.visible && visit.mode === 'plugin'
    } catch {
      if (current === visit) failRenderer(visit)
      return false
    }
  }

  function supportsSettlement() {
    return current?.visible === true && typeof current.instance?.handle?.settle === 'function'
  }

  function supportsAfterChoice() {
    return current?.visible === true && typeof current.instance?.handle?.afterChoice === 'function'
  }

  function afterChoice(frame: InteractionChoiceFrame) {
    return current?.instance?.handle?.afterChoice?.(frame)
  }

  function settle(frame: InteractionSettlementFrame): boolean {
    const visit = current
    const handle = visit?.instance?.handle
    if (!visit || typeof handle?.settle !== 'function') return true
    try {
      return handle.settle(frame) === true
    } catch {
      if (current === visit) failRenderer(visit)
      return true
    }
  }

  function finishSettlement(failed: boolean) {
    if (!current) return
    if (failed) failRenderer(current)
    else clear(current)
  }

  return {
    prepare,
    update,
    afterChoice,
    supportsSettlement,
    supportsAfterChoice,
    supportsFollowUp: () => current?.instance?.handle?.supportsFollowUp === true,
    settle,
    finishSettlement,
    issue: () => current?.issue,
    dispose() {
      disposed = true
      leave()
      imports.clear()
      sourceImports.clear()
    },
  }
}
