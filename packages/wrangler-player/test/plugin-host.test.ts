// @vitest-environment-options {"url":"https://film.example/view/"}

import type { FilmPluginRef } from '@dreamloom/wrangler'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  GsapTimeline,
  InteractionFrame,
  PluginMountContext,
  WranglerInteractionPlugin,
} from '@dreamloom/wrangler-plugin-sdk'
import { createHttpPluginCatalog, type PluginCatalog } from '../src/plugin-catalog.js'
import { createPluginHost } from '../src/plugin-host.js'

const ref = { id: 'incoming-call', version: '1.0.0', config: { callerName: 'Lin' } }
const pluginUrl = new URL('https://film.example/plugin.mjs')
const runtimeUrl = new URL('https://film.example/gsap.mjs')
const gsap = {
  timeline(): GsapTimeline {
    return { to() { return this }, totalTime() { return this }, kill() {} }
  },
}
const visible: InteractionFrame = {
  options: [{ edgeId: 'decline', label: 'Decline' }],
  actions: [],
  mediaTimeMs: 20,
  paused: false,
  reducedMotion: false,
  viewport: { width: 400, height: 600, pixelRatio: 2 },
}
const closed: InteractionFrame = { ...visible, options: [], mediaTimeMs: 40 }
const choose = { type: 'choose', edgeId: 'decline' } as const
const staleMedia = { accepted: false, reason: 'stale-media' }
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => { resolve = next })
  return { promise, resolve }
}

function renderer() {
  const update = vi.fn()
  const dispose = vi.fn()
  const mount = vi.fn(({ container }: PluginMountContext<unknown>) => {
    container.append(container.ownerDocument.createElement('button'))
    return { update, dispose }
  })
  const plugin = {
    apiVersion: 1,
    parseConfig: vi.fn((config: unknown) => config),
    renderer: { mount },
  } satisfies WranglerInteractionPlugin<unknown>
  return { plugin, mount, update, dispose }
}

function harness(
  catalog: PluginCatalog,
  importer: (href: string) => Promise<unknown>,
  options?: { renderers?: Readonly<Record<string, WranglerInteractionPlugin<unknown>>>; trustedOrigins?: string[] },
) {
  const container = document.createElement('div')
  const dispatch = vi.fn(() => ({ accepted: true }) as const)
  const onChange = vi.fn()
  const host = createPluginHost({ window, catalog, onChange, ...options }, importer)
  const prepare = (next: FilmPluginRef = ref) => host.prepare(next, container, dispatch)
  return { host, prepare, container, dispatch, onChange }
}

const catalog: PluginCatalog = { resolve: async () => ({ moduleUrl: pluginUrl }) }

afterEach(() => vi.unstubAllGlobals())

describe('createPluginHost', () => {
  it('keeps a trusted plugin authoritative for configurations that predate its authoring schema', async () => {
    const { plugin, mount } = renderer()
    const importer = vi.fn(async () => ({ default: plugin }))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      schemaVersion: 1,
      plugins: [{
        id: ref.id,
        version: ref.version,
        moduleUrl: pluginUrl.href,
        authoring: {
          schemaVersion: 1,
          name: 'Incoming call',
          templates: ['choice'],
          paramsSchema: {
            type: 'object',
            properties: { callerName: { type: 'string', minLength: 2 } },
            required: ['callerName'],
            additionalProperties: false,
          },
          defaultConfig: ref.config,
          preview: { manifestUrl: './sample.json', startAt: { flowId: 'demo', nodeId: 'opening' }, media: {} },
        },
      }],
    })))
    const { host, prepare } = harness(createHttpPluginCatalog({ window, url: '/catalog.json' }), importer)
    prepare({ ...ref, config: { callerName: 'L' } })
    await flush()

    expect(host.update(visible)).toBe(true)
    expect(mount).toHaveBeenCalledOnce()
    expect(importer).toHaveBeenCalledOnce()
    host.dispose()
  })

  it('mounts on the first available frame and hides until an action reopens the overlay', async () => {
    const { plugin, mount, update, dispose } = renderer()
    const resolveRuntime = vi.fn()
    const { host, prepare, container, dispatch, onChange } = harness(
      { ...catalog, resolveRuntime }, async () => ({ default: plugin }),
    )
    prepare()
    await flush()
    expect(mount).not.toHaveBeenCalled()
    expect(host.update(closed)).toBe(false)
    expect(host.update(visible)).toBe(true)
    const context = mount.mock.calls[0]?.[0]
    expect(context).toMatchObject({ config: { callerName: 'Lin' }, runtimes: {} })
    expect(context).not.toHaveProperty('choiceSlots')
    expect(container.contains(context?.container ?? null)).toBe(true)
    expect(container.hidden).toBe(false)
    expect(context?.dispatch(choose)).toEqual({ accepted: true })
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(choose)
    expect(host.update(closed)).toBe(false)
    expect(host.update({ ...closed, mediaTimeMs: 45 })).toBe(false)
    expect(container.hidden).toBe(true)
    expect(context?.dispatch(choose)).toEqual(staleMedia)
    const actionFrame = { ...closed, actions: [{ actionId: 'answer', label: 'Answer' }] }
    expect(host.update(actionFrame)).toBe(true)
    expect(mount).toHaveBeenCalledOnce()
    expect(update.mock.calls).toEqual([[visible], [closed], [actionFrame]])
    expect(resolveRuntime).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    host.dispose()
    host.dispose()
    expect(dispose).toHaveBeenCalledOnce()
    expect(context?.dispatch(choose)).toEqual(staleMedia)
    expect(container.children).toHaveLength(0)
  })

  it('mounts with an immutable copy of the visit choice bindings', () => {
    const { plugin, mount } = renderer()
    const { host, prepare, dispatch } = harness(catalog, vi.fn(), { renderers: { 'incoming-call@1.0.0': plugin } })
    const slotBindings = { answer: 'answer-edge', decline: 'decline-edge' }
    prepare({ ...ref, slotBindings })
    expect(host.update(visible)).toBe(true)
    const context = mount.mock.calls[0]![0]
    expect(context.choiceSlots).toEqual(slotBindings)
    expect(Object.isFrozen(context.choiceSlots)).toBe(true)
    expect(context.choiceSlots).not.toBe(slotBindings)
    slotBindings.decline = 'other-edge'
    context.dispatch({ type: 'choose', edgeId: context.choiceSlots!.decline! })
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'choose', edgeId: 'decline-edge' })
    host.dispose()
  })

  it('keeps default controls for the visit when a module arrives late and reuses it on reentry', async () => {
    const pending = deferred<unknown>()
    const importer = vi.fn(() => pending.promise)
    const { plugin, mount } = renderer()
    const { host, prepare, onChange } = harness(catalog, importer)
    prepare()
    await flush()
    expect(host.update(visible)).toBe(false)
    expect(host.issue()).toEqual({ ref: { id: ref.id, version: ref.version }, code: 'not-ready' })
    pending.resolve({ default: plugin })
    await flush()
    expect(host.update(visible)).toBe(false)
    expect(mount).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    prepare()
    await flush()
    expect(host.update(visible)).toBe(true)
    expect(importer).toHaveBeenCalledExactlyOnceWith(pluginUrl.href)
  })

  it('aborts an in-flight directory lookup and ignores its result on replacement', async () => {
    const pending = deferred<{ moduleUrl: URL }>()
    const resolve = vi.fn<PluginCatalog['resolve']>().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
    const importer = vi.fn()
    const { host, prepare, onChange } = harness({ resolve }, importer)
    prepare()
    prepare({ ...ref, id: 'next' })
    expect(resolve.mock.calls[0]?.[1].aborted).toBe(true)
    pending.resolve({ moduleUrl: pluginUrl })
    await flush()
    expect(host.update(visible)).toBe(false)
    expect(host.issue()).toEqual({ ref: { id: 'next', version: ref.version }, code: 'not-found' })
    expect(importer).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledOnce()
  })

  it('ignores an import that finishes after disposal', async () => {
    const pending = deferred<unknown>()
    const { plugin, mount } = renderer()
    const { host, prepare, onChange } = harness(catalog, () => pending.promise)
    prepare()
    await flush()
    host.dispose()
    pending.resolve({ default: plugin })
    await flush()
    expect(host.update(visible)).toBe(false)
    expect(mount).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('prefers a local override and invalidates its dispatch even on restarting the same ref', () => {
    const { plugin, mount, dispose } = renderer()
    const resolve = vi.fn()
    const { host, prepare } = harness({ resolve }, vi.fn(), { renderers: { 'incoming-call@1.0.0': plugin } })
    prepare()
    expect(host.update(visible)).toBe(true)
    const previous = mount.mock.calls[0]?.[0]
    expect(previous?.runtimes).toEqual({})
    prepare()
    expect(dispose).toHaveBeenCalledOnce()
    expect(previous?.dispatch(choose)).toEqual(staleMedia)
    expect(host.update(visible)).toBe(true)
    expect(resolve).not.toHaveBeenCalled()
  })

  it.each([
    ['incompatible', async () => ({ default: { apiVersion: 2 } })],
    ['invalid-config', async () => ({
      default: { ...renderer().plugin, parseConfig() { throw new Error('bad config') } },
    })],
    ['load-failed', async () => { throw new Error('404') }],
  ])('reports %s before the first visible frame', async (code, importer) => {
    const { host, prepare, onChange } = harness(catalog, importer)
    prepare()
    await flush()
    expect(host.update(visible)).toBe(false)
    expect(host.issue()?.code).toBe(code)
    expect(onChange).toHaveBeenCalledOnce()
  })

  it.each(['mount', 'update'] as const)('clears plugin DOM and retains fallback after %s fails', (failure) => {
    const { plugin, mount, update, dispose } = renderer()
    if (failure === 'mount') {
      mount.mockImplementationOnce(({ container }) => {
        container.append(container.ownerDocument.createElement('button'))
        throw new Error('mount failed')
      })
    } else {
      update.mockImplementationOnce(() => { throw new Error('update failed') })
      dispose.mockImplementationOnce(() => { throw new Error('dispose failed') })
    }
    const { host, prepare, container, dispatch, onChange } = harness(catalog, vi.fn(), {
      renderers: { 'incoming-call@1.0.0': plugin },
    })
    prepare()
    expect(host.update(visible)).toBe(false)
    expect(host.issue()?.code).toBe('renderer-failed')
    expect(container.children).toHaveLength(0)
    expect(container.hidden).toBe(true)
    expect(mount.mock.calls[0]?.[0].dispatch(choose)).toEqual(staleMedia)
    expect(host.update(visible)).toBe(false)
    expect(mount).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenCalledTimes(failure === 'update' ? 1 : 0)
    expect(dispatch).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each(['https://other.example/p.mjs', 'http://film.example/p.mjs', 'data:text/javascript,0'])(
    'rejects %s before calling the importer', async (href) => {
      const importer = vi.fn()
      const { host, prepare } = harness({ resolve: async () => ({ moduleUrl: new URL(href) }) }, importer)
      prepare()
      await flush()
      expect(host.update(visible)).toBe(false)
      expect(host.issue()?.code).toBe('untrusted-url')
      expect(importer).not.toHaveBeenCalled()
    },
  )

  it('rejects an untrusted source endpoint before requesting its text', async () => {
    const fetch = vi.spyOn(window, 'fetch')
    try {
      const { host, prepare } = harness({
        resolve: async () => ({ sourceUrl: new URL('https://other.example/source') }),
      }, vi.fn())
      prepare()
      await flush()

      expect(host.update(visible)).toBe(false)
      expect(host.issue()?.code).toBe('untrusted-url')
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      fetch.mockRestore()
    }
  })

  it('shares an in-flight import and injects the same declared runtime across two plugin URLs', async () => {
    const first = renderer()
    const second = renderer()
    const secondUrl = 'https://cdn.example/second.mjs'
    const pending = deferred<unknown>()
    const importer = vi.fn(async (href: string) => {
      if (href === runtimeUrl.href) return pending.promise
      return { default: href === secondUrl ? second.plugin : first.plugin }
    })
    const resolveRuntime = vi.fn(async () => ({ version: '3.15.1', moduleUrl: runtimeUrl }))
    const { host, prepare } = harness({
      resolve: async ({ id }) => ({ moduleUrl: id === 'other' ? new URL(secondUrl) : pluginUrl, requires: ['gsap'] }),
      resolveRuntime,
    }, importer, { trustedOrigins: ['https://cdn.example'] })

    prepare()
    await flush()
    prepare({ ...ref, id: 'other' })
    await flush()
    pending.resolve({ default: gsap, version: '3.15.1' })
    await flush()
    expect(host.update(visible)).toBe(true)
    expect(first.mount).not.toHaveBeenCalled()
    expect(second.mount.mock.calls[0]?.[0].runtimes.gsap).toBe(gsap)
    prepare()
    await flush()
    expect(host.update(visible)).toBe(true)
    expect(first.mount.mock.calls[0]?.[0].runtimes.gsap).toBe(gsap)
    expect(importer.mock.calls).toEqual([[pluginUrl.href], [runtimeUrl.href], [secondUrl]])
    expect(resolveRuntime).toHaveBeenCalledTimes(3)
  })

  it('keeps each plugin visit on its own pinned runtime version', async () => {
    const { plugin, mount } = renderer()
    const newerRuntimeUrl = new URL('https://film.example/gsap-3.16.0.mjs')
    const newerGsap = { ...gsap }
    const resolveRuntime = vi.fn(async () => ({ version: '3.15.1', moduleUrl: runtimeUrl }))
    const { host, prepare } = harness({
      resolveRuntime,
      async resolve({ version }) {
        return version === '1.0.0' ? { moduleUrl: pluginUrl, requires: ['gsap'] } : {
          moduleUrl: pluginUrl, requires: ['gsap'],
          runtimeModules: { gsap: { version: '3.16.0', moduleUrl: newerRuntimeUrl } },
        }
      },
    }, async (href) => {
      if (href === runtimeUrl.href) return { version: '3.15.1', default: gsap }
      if (href === newerRuntimeUrl.href) return { version: '3.16.0', default: newerGsap }
      return { default: plugin }
    })

    prepare({ ...ref, version: '1.1.0' })
    await flush()
    expect(host.update(visible)).toBe(true)
    expect(mount.mock.lastCall?.[0].runtimes.gsap).toBe(newerGsap)

    prepare()
    await flush()
    expect(host.update(visible)).toBe(true)
    expect(mount.mock.lastCall?.[0].runtimes.gsap).toBe(gsap)
    expect(resolveRuntime).toHaveBeenCalledTimes(1)
    host.dispose()
  })

  it.each([
    { code: 'runtime-unavailable', entry: undefined, load: async () => ({}) },
    { code: 'runtime-unavailable', entry: runtimeUrl, load: async () => ({ default: gsap, version: 'wrong' }) },
    { code: 'runtime-unavailable', entry: runtimeUrl, load: async () => ({ default: {}, version: '3.15.1' }) },
    { code: 'runtime-unavailable', entry: runtimeUrl, load: async () => { throw new Error('404') } },
    { code: 'untrusted-url', entry: new URL('https://other.example/gsap.mjs'), load: async () => ({}) },
  ])('reports $code for an invalid required runtime', async ({ code, entry, load }) => {
    const loadRuntime = vi.fn(load)
    const { host, prepare, onChange } = harness({
      resolve: async () => ({ moduleUrl: pluginUrl, requires: ['gsap'] }),
      resolveRuntime: async () => entry && ({ version: '3.15.1', moduleUrl: entry }),
    }, async (href) => href === pluginUrl.href ? { default: renderer().plugin } : loadRuntime())
    prepare()
    expect(host.update(visible)).toBe(false)
    expect(host.issue()?.code).toBe('not-ready')
    await flush()
    expect(host.update(visible)).toBe(false)
    expect(host.issue()?.code).toBe(code)
    expect(onChange).toHaveBeenCalledOnce()
    expect(loadRuntime).toHaveBeenCalledTimes(entry === runtimeUrl ? 1 : 0)
  })
})
