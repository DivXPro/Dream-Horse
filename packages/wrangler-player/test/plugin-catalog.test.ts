// @vitest-environment-options {"url":"https://film.example/view/"}

import { afterEach, describe, expect, it, vi } from 'vitest'
import * as player from '../src/plugin-catalog.js'

const { createDefaultPluginCatalog, createHttpPluginCatalog } = player

const ref = { id: 'incoming-call', version: '1.0.0' }
const manifest = {
  schemaVersion: 1,
  plugins: [{ ...ref, moduleUrl: './incoming-call/1.0.0/plugin.mjs', requires: ['gsap'] }],
  runtimes: { gsap: { version: '3.15.1', moduleUrl: './runtimes/gsap/3.15.1/gsap.mjs' } },
}
const authoredRef = { id: 'incoming-call', version: '1.1.0' }
const authoring = {
  schemaVersion: 1,
  name: 'Incoming call',
  templates: ['choice-with-follow-up'],
  paramsSchema: {
    type: 'object',
    properties: { caller: { type: 'string' } },
    required: ['caller'],
    additionalProperties: false,
  },
  uiSchema: { fields: { '/caller': { label: 'Caller' } } },
  defaultConfig: { caller: 'Lin' },
  choiceSlots: [{ id: 'answer', label: 'Answer', followUp: 'required' }, { id: 'decline', label: 'Decline' }],
  preview: {
    manifestUrl: './samples/phone.json',
    startAt: { flowId: 'sample', nodeId: 'call' },
    media: { hallway: './samples/hall.webm', intro: '../audio/intro.wav' },
  },
}
const authoredEntry = { ...authoredRef, moduleUrl: './incoming-call/1.1.0/plugin.mjs', authoring }

afterEach(() => {
  document.head.querySelector('base')?.remove()
  vi.unstubAllGlobals()
})

describe('default plugin catalog', () => {
  it('loads lazily relative to the base URL and resolves versioned entries', async () => {
    const base = document.createElement('base')
    base.href = '/assets/'
    document.head.append(base)
    const fetch = vi.fn().mockResolvedValue(Response.json(manifest))
    vi.stubGlobal('fetch', fetch)
    const catalog = createDefaultPluginCatalog(window)
    const { signal } = new AbortController()
    expect(fetch).not.toHaveBeenCalled()
    expect(await catalog.resolve(ref, signal)).toEqual({
      moduleUrl: new URL('https://film.example/assets/wrangler-plugins/incoming-call/1.0.0/plugin.mjs'),
      requires: ['gsap'],
    })
    expect(await catalog.resolveRuntime?.('gsap', signal)).toEqual({
      version: '3.15.1',
      moduleUrl: new URL('https://film.example/assets/wrangler-plugins/runtimes/gsap/3.15.1/gsap.mjs'),
    })
    expect(await catalog.resolve({ ...ref, version: '2.0.0' }, signal)).toBeUndefined()
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://film.example/assets/wrangler-plugins/catalog.json', {
      signal,
      redirect: 'error',
    })
  })

  it('lets the next visit retry after an aborted lookup', async () => {
    const fetch = vi.fn()
      .mockImplementationOnce(async (_url: string, { signal }: RequestInit) => {
        await new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
      })
      .mockResolvedValueOnce(Response.json({
        schemaVersion: 1,
        plugins: [{ ...ref, moduleUrl: './plugin.mjs' }],
      }))
    vi.stubGlobal('fetch', fetch)
    const first = new AbortController()
    const catalog = createDefaultPluginCatalog(window)
    const pending = catalog.resolve(ref, first.signal)
    first.abort()
    await expect(pending).rejects.toHaveProperty('name', 'AbortError')
    const { signal } = new AbortController()
    expect(await catalog.resolve(ref, signal)).toEqual({
      moduleUrl: new URL('https://film.example/view/wrangler-plugins/plugin.mjs'),
    })
    expect(await catalog.resolveRuntime?.('gsap', signal)).toBeUndefined()
  })

  it('resolves a source endpoint alongside a regular module entry', async () => {
    const sourceRef = { id: 'incoming-call-blob', version: '1.0.0' }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      ...manifest,
      plugins: [...manifest.plugins, { ...sourceRef, sourceUrl: './api/source', requires: ['gsap'] }],
    })))
    const catalog = createDefaultPluginCatalog(window)
    const { signal } = new AbortController()

    await expect(catalog.resolve(sourceRef, signal)).resolves.toEqual({
      sourceUrl: new URL('https://film.example/view/wrangler-plugins/api/source'),
      requires: ['gsap'],
    })
    await expect(catalog.resolve(ref, signal)).resolves.toHaveProperty('moduleUrl.pathname',
      '/view/wrangler-plugins/incoming-call/1.0.0/plugin.mjs')
  })

  it('rejects entries with two competing code sources', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      ...manifest,
      plugins: [{ ...manifest.plugins[0], sourceUrl: './api/source' }],
    })))
    const catalog = createDefaultPluginCatalog(window)

    await expect(catalog.resolve(ref, new AbortController().signal)).rejects.toHaveProperty('code', 'load-failed')
  })

  it('resolves the exact runtime declared by each plugin version', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      ...manifest,
      plugins: [manifest.plugins[0], {
        ...authoredEntry,
        requires: ['gsap'],
        runtimeModules: { gsap: { version: '3.16.0', moduleUrl: './runtimes/3.16.0/gsap.mjs' } },
      }],
    })))
    const catalog = createHttpPluginCatalog({ window, url: '/plugins/catalog.json' })
    const { signal } = new AbortController()

    await expect(catalog.resolve(ref, signal)).resolves.not.toHaveProperty('runtimeModules')
    await expect(catalog.resolve(authoredRef, signal)).resolves.toHaveProperty('runtimeModules.gsap', {
      version: '3.16.0', moduleUrl: new URL('https://film.example/plugins/runtimes/3.16.0/gsap.mjs'),
    })
  })

  it('rejects incomplete runtime pins instead of silently selecting a shared version', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      ...manifest,
      plugins: [{ ...manifest.plugins[0], runtimeModules: {} }],
    })))
    const catalog = createHttpPluginCatalog({ window, url: '/plugins/catalog.json' })

    await expect(catalog.resolve(ref, new AbortController().signal)).rejects.toHaveProperty('code', 'runtime-unavailable')
  })

  it('rejects a catalog redirected by the document base to an untrusted origin', async () => {
    const base = document.createElement('base')
    base.href = 'https://elsewhere.example/assets/'
    document.head.append(base)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const catalog = createDefaultPluginCatalog(window)
    await expect(catalog.resolve(ref, new AbortController().signal)).rejects.toHaveProperty('code', 'untrusted-url')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('can resolve a newly published version on the next visit after a catalog miss', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ schemaVersion: 1, plugins: [] }))
      .mockResolvedValueOnce(Response.json(manifest))
    vi.stubGlobal('fetch', fetch)
    const catalog = createHttpPluginCatalog({
      window,
      url: 'https://cdn.example/assets/catalog.json',
      trustedOrigins: ['https://cdn.example'],
    })
    expect(await catalog.resolve(ref, new AbortController().signal)).toBeUndefined()
    expect(await catalog.resolve(ref, new AbortController().signal)).toEqual({
      moduleUrl: new URL('https://cdn.example/assets/incoming-call/1.0.0/plugin.mjs'),
      requires: ['gsap'],
    })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('interaction workshop catalog', () => {
  it('lists deeply immutable versioned descriptions with URLs relative to the catalog', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({
      ...manifest,
      plugins: [...manifest.plugins, authoredEntry, {
        ...authoredEntry, version: '1.2.0', authoring: { ...authoring, defaultConfig: { caller: 'Mei' } },
      }],
    }))
    vi.stubGlobal('fetch', fetch)
    const catalog = createHttpPluginCatalog({ window, url: '/assets/plugins/catalog.json' })
    const { signal } = new AbortController()

    const components = await catalog.listComponents(signal)
    expect(components.map(({ id, version }) => [id, version])).toEqual([
      ['incoming-call', '1.1.0'], ['incoming-call', '1.2.0'],
    ])
    expect(components[0]?.authoring).toMatchObject({
      defaultConfig: { caller: 'Lin' },
      choiceSlots: [{ id: 'answer', followUp: 'required' }, { id: 'decline', followUp: 'allowed' }],
      preview: {
        manifestUrl: 'https://film.example/assets/plugins/samples/phone.json',
        startAt: { flowId: 'sample', nodeId: 'call' },
        media: {
          hallway: 'https://film.example/assets/plugins/samples/hall.webm',
          intro: 'https://film.example/assets/audio/intro.wav',
        },
      },
    })
    expect(components[1]?.authoring.defaultConfig).toEqual({ caller: 'Mei' })
    expect(Object.isFrozen(components)).toBe(true)
    expect(Object.isFrozen(components[0])).toBe(true)
    expect(Object.isFrozen(components[0]?.authoring.defaultConfig)).toBe(true)
    expect(Object.isFrozen(components[0]?.authoring.paramsSchema.properties.caller)).toBe(true)
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://film.example/assets/plugins/catalog.json', {
      signal, redirect: 'error',
    })
    expect(await catalog.resolve(ref, signal)).toHaveProperty('requires', ['gsap'])
  })

  it('reads the exact module or source endpoint as text for a fixed version', async () => {
    const sourceRef = { ...authoredRef, version: '2.0.0' }
    const moduleSource = 'throw new Error("module must stay inert")\n'
    const endpointSource = '/* published artifact */\nexport default null\n'
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({
        ...manifest,
        plugins: [authoredEntry, { ...sourceRef, sourceUrl: './api/source', authoring }],
      }))
      .mockResolvedValueOnce(new Response(moduleSource))
      .mockResolvedValueOnce(new Response(endpointSource))
    vi.stubGlobal('fetch', fetch)
    const catalog = createHttpPluginCatalog({ window, url: '/plugins/catalog.json' })
    const { signal } = new AbortController()

    await expect(catalog.readSource(authoredRef, signal)).resolves.toBe(moduleSource)
    await expect(catalog.readSource(sourceRef, signal)).resolves.toBe(endpointSource)
    await expect(catalog.readSource({ ...authoredRef, version: '9.0.0' }, signal)).resolves.toBeUndefined()
    expect(fetch.mock.calls).toEqual([
      ['https://film.example/plugins/catalog.json', { signal, redirect: 'error' }],
      ['https://film.example/plugins/incoming-call/1.1.0/plugin.mjs', { signal, redirect: 'error' }],
      ['https://film.example/plugins/api/source', { signal, redirect: 'error' }],
    ])
  })

  it('reads custom source providers with the same abort signal', async () => {
    const { signal } = new AbortController()
    const catalog: player.PluginCatalog = {
      async resolve(request, received) {
        if (request.version !== authoredRef.version || received !== signal) return undefined
        return {
          loadSource: async (providerSignal) => providerSignal === signal ? 'throw new Error("inert")' : '',
          requires: ['three'],
        }
      },
    }

    await expect(player.readPluginSource(catalog, authoredRef, { window, signal }))
      .resolves.toBe('throw new Error("inert")')
  })

  it('supports a fresh listing after an invalid descriptor while preserving legacy resolution', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({
        ...manifest,
        plugins: [{ ...manifest.plugins[0], authoring: { ...authoring, schemaVersion: 2 } }],
      }))
      .mockResolvedValueOnce(Response.json({ ...manifest, plugins: [authoredEntry] }))
    vi.stubGlobal('fetch', fetch)
    const catalog = createHttpPluginCatalog({ window, url: '/plugins/catalog.json' })

    await expect(catalog.resolve(ref, new AbortController().signal)).resolves.toHaveProperty('moduleUrl')
    await expect(catalog.listComponents()).rejects.toThrow(/schemaVersion/)
    await expect(catalog.listComponents()).resolves.toHaveLength(1)
  })

  it('resolves a pinned module independently of malformed authoring metadata', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      ...manifest,
      plugins: [{
        ...authoredEntry,
        authoring: {
          ...authoring,
          paramsSchema: { ...authoring.paramsSchema, properties: { caller: { type: 'array' } } },
        },
      }],
    })))
    const catalog = createHttpPluginCatalog({ window, url: '/plugins/catalog.json' })

    await expect(catalog.resolve(authoredRef, new AbortController().signal))
      .resolves.toHaveProperty('moduleUrl.pathname', '/plugins/incoming-call/1.1.0/plugin.mjs')
    await expect(catalog.listComponents()).rejects.toThrow(/paramsSchema/)
  })

  it('lists valid remote components even when a different release has invalid authoring', async () => {
    const plugins = [
      { ...authoredEntry, id: 'invalid', authoring: { ...authoring, schemaVersion: 2 } },
      authoredEntry,
    ]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ schemaVersion: 1, plugins })))
    const catalog = createHttpPluginCatalog({
      window,
      url: '/catalog.json',
      ignoreInvalidComponents: true,
    })
    await expect(catalog.listComponents()).resolves.toMatchObject([authoredRef])
  })

  it('rejects ambiguous authoring for the same published version', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      ...manifest, plugins: [authoredEntry, { ...authoredRef, moduleUrl: './other.mjs' }],
    })))
    const catalog = createHttpPluginCatalog({ window, url: '/plugins/catalog.json' })

    await expect(catalog.listComponents()).rejects.toThrow(/incoming-call@1\.1\.0/)
  })

  it('applies the origin policy to preview media and source reads before fetching them', async () => {
    const fetch = vi.fn().mockImplementation(async () => Response.json({
      ...manifest,
      plugins: [
        { ...authoredEntry, authoring: {
          ...authoring, preview: { ...authoring.preview, media: { hallway: 'https://elsewhere.example/hall.webm' } },
        } },
        { ...ref, sourceUrl: 'https://elsewhere.example/plugin.mjs' },
      ],
    }))
    vi.stubGlobal('fetch', fetch)
    const catalog = createHttpPluginCatalog({ window, url: '/plugins/catalog.json' })
    const { signal } = new AbortController()

    await expect(catalog.readSource(ref, signal)).rejects.toHaveProperty('code', 'untrusted-url')
    await expect(catalog.listComponents(signal)).rejects.toHaveProperty('code', 'untrusted-url')
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://film.example/plugins/catalog.json', { signal, redirect: 'error' })
  })

  it('rejects an aborted source read even after the response headers arrive', async () => {
    const controller = new AbortController()
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ...manifest, plugins: [authoredEntry] }))
      .mockResolvedValueOnce({
        ok: true,
        text: async () => {
          controller.abort()
          return 'export default null'
        },
      })
    vi.stubGlobal('fetch', fetch)
    const catalog = createHttpPluginCatalog({ window, url: '/plugins/catalog.json' })

    await expect(catalog.readSource(authoredRef, controller.signal)).rejects.toHaveProperty('name', 'AbortError')
  })
})
