// @vitest-environment-options {"url":"https://film.example/view/"}

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultPluginCatalog, createHttpPluginCatalog } from '../src/plugin-catalog.js'

const ref = { id: 'incoming-call', version: '1.0.0' }
const manifest = {
  schemaVersion: 1,
  plugins: [{ ...ref, moduleUrl: './incoming-call/1.0.0/plugin.mjs', requires: ['gsap'] }],
  runtimes: { gsap: { version: '3.15.1', moduleUrl: './runtimes/gsap/3.15.1/gsap.mjs' } },
}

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
