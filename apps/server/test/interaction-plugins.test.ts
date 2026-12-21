import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createHttpAgentApi } from '@dreamloom/agent-runtime'
import { AGENT_DELEGATION_HEADER, createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import { createScriptRunner } from '@dreamloom/agent-runtime/agent/script-runner'
import { buildAgentTools } from '@dreamloom/agent-runtime/agent/tools/registry'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
import { createServerRuntime, type ServerRuntime } from '../src/runtime.js'

const api = '/api/interaction-plugins'
const catalogPath = `${api}/catalog.json`
const pluginPath = `${api}/plugins/registry-phone/1.2.0`
const threePath = `${api}/runtimes/three/0.185.1/runtime.mjs`
const gsapPath = `${api}/runtimes/gsap/3.15.1/runtime.mjs`
const officialCatalog = 'https://raw.githubusercontent.com/DivXPro/Dream-Horse-Plugins/main/catalog.json'
const officialReleases = 'https://github.com/DivXPro/Dream-Horse-Plugins/releases/download'
const pluginRelease = `${officialReleases}/registry-phone-v1.2.0/plugin.json.gz`
const threeRelease = `${officialReleases}/runtime-three-v0.185.1/runtime.mjs`
const gsapRelease = `${officialReleases}/runtime-gsap-v3.15.1/runtime.mjs`
const moduleSource = 'export default { hostApi: 1 }'
const threeSource = 'export const three = {}'
const gsapSource = 'export const gsap = {}'

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const encode = (value: Buffer | string) => Buffer.from(value).toString('base64')
const media = Buffer.from([1, 2, 3, 4, 5])
const packageFiles = {
  'plugin.mjs': encode(moduleSource),
  'samples/phone.json': encode('{"flows":[]}'),
  'samples/phone.webm': encode(media),
  'samples/dialogue.mp3': encode(media),
  'samples/phone.webp': encode(media),
}
const pack = (files: Record<string, unknown>) => gzipSync(JSON.stringify({ schemaVersion: 1, files }))
const packageBytes = pack(packageFiles)
const authoring = {
  schemaVersion: 1,
  name: 'Registry phone',
  thumbnailUrl: './samples/phone.webp',
  templates: ['choice'],
  paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
  uiSchema: {},
  defaultConfig: {},
  preview: {
    manifestUrl: './samples/phone.json',
    startAt: { flowId: 'phone', nodeId: 'ringing' },
    media: { clip: './samples/phone.webm', dialogue: 'samples/dialogue.mp3' },
  },
}
const plugin = {
  id: 'registry-phone', version: '1.2.0', hostApi: 1, sha256: digest(packageBytes),
  requires: { three: '0.185.1', gsap: '3.15.1' },
  authoring,
}
const three = { id: 'three', version: '0.185.1', sha256: digest(threeSource) }
const gsap = { id: 'gsap', version: '3.15.1', sha256: digest(gsapSource) }
const upstreamCatalog = { schemaVersion: 1, plugins: [plugin], runtimes: [three, gsap] }

function packageResponse(bytes = packageBytes) {
  return new Response(Uint8Array.from(bytes), { headers: { 'content-type': 'application/octet-stream' } })
}

function github(respond: (url: string) => Response | Promise<Response> = () => new Response(null, { status: 404 })) {
  return vi.fn<typeof fetch>(async (url) => respond(String(url)))
}

function isCatalogRequest(url: string) {
  return url.split('?', 1)[0] === officialCatalog
}

function fixtureResponse(url: string) {
  if (isCatalogRequest(url)) return Response.json(upstreamCatalog)
  if (url === pluginRelease) return packageResponse()
  if (url === threeRelease) return new Response(threeSource)
  if (url === gsapRelease) return new Response(gsapSource)
  return new Response(null, { status: 404 })
}

let dataDir: string
const runtimes: ServerRuntime[] = []

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'dreamloom-plugin-registry-'))
})

afterEach(async () => {
  try {
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.close()))
  } finally {
    await rm(dataDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  }
})

async function start(
  fetcher: typeof fetch,
  options: Partial<Parameters<typeof createServerRuntime>[0]> = {},
) {
  const runtime = await createServerRuntime({
    dataDir, env: {}, enableJobSweep: false, interactionPluginFetch: fetcher, ...options,
  })
  runtimes.push(runtime)
  return runtime
}

describe('interaction plugin registry', () => {
  test('loads the official catalog lazily and publishes package-relative asset and runtime URLs', async () => {
    const fetcher = github(fixtureResponse)
    const { app } = await start(fetcher)
    expect(fetcher).not.toHaveBeenCalled()

    const response = await app.inject(catalogPath)
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      schemaVersion: 1,
      plugins: [{
        id: 'registry-phone', version: '1.2.0', moduleUrl: `${pluginPath}/plugin.mjs`,
        requires: ['three', 'gsap'],
        runtimeModules: {
          three: { version: '0.185.1', moduleUrl: threePath },
          gsap: { version: '3.15.1', moduleUrl: gsapPath },
        },
        authoring: {
          ...authoring,
          thumbnailUrl: `${pluginPath}/samples/phone.webp`,
          preview: {
            ...authoring.preview,
            manifestUrl: `${pluginPath}/samples/phone.json`,
            media: { clip: `${pluginPath}/samples/phone.webm`, dialogue: `${pluginPath}/samples/dialogue.mp3` },
          },
        },
      }],
    })
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([officialCatalog])
  })

  test('filters incompatible and ambiguous records without hiding the usable versions', async () => {
    const fetcher = github(() => Response.json({
      ...upstreamCatalog,
      runtimes: [three, gsap, { ...three, version: '9.0.0', sha256: 'bad' }, { ...three, id: 'outside' }],
      plugins: [
        null,
        plugin,
        { ...plugin, id: 'future', hostApi: 2 },
        { ...plugin, id: 'not-pinned', requires: ['three'] },
        { ...plugin, id: 'unlisted-runtime', requires: { three: '9.0.0' } },
        { ...plugin, id: 'unknown-runtime', requires: { outside: '0.185.1' } },
        { ...plugin, id: 'ambiguous' },
        { ...plugin, id: 'ambiguous', sha256: digest('different') },
        { ...plugin, id: 'unsafe-art', authoring: { ...authoring, thumbnailUrl: 'https://example.test/phone.webp' } },
      ],
    }))
    const { app } = await start(fetcher)

    const response = await app.inject(catalogPath)
    expect(response.statusCode).toBe(200)
    expect(response.json().plugins).toMatchObject([
      { id: 'registry-phone', authoring: { name: 'Registry phone' } },
      { id: 'unsafe-art', moduleUrl: `${api}/plugins/unsafe-art/1.2.0/plugin.mjs` },
    ])
    expect(response.json().plugins[1]).not.toHaveProperty('authoring')
  })

  test('publishes a draw limit only for valid draw authoring metadata', async () => {
    const fetcher = github(() => Response.json({
      ...upstreamCatalog,
      plugins: [
        { ...plugin, id: 'draw', authoring: { ...authoring, templates: ['draw'], maxDrawOutcomes: 8 } },
        { ...plugin, id: 'invalid-limit', authoring: { ...authoring, templates: ['draw'], maxDrawOutcomes: 0 } },
        { ...plugin, id: 'choice-limit', authoring: { ...authoring, maxDrawOutcomes: 8 } },
      ],
    }))
    const { app } = await start(fetcher)

    const response = await app.inject(catalogPath)
    expect(response.statusCode).toBe(200)
    const [draw, invalid, choice] = response.json().plugins
    expect(draw.authoring).toMatchObject({ templates: ['draw'], maxDrawOutcomes: 8 })
    expect(invalid).not.toHaveProperty('authoring')
    expect(choice).not.toHaveProperty('authoring')
  })

  test('publishes path-choice authoring with project-authored response groups', async () => {
    const interactionPaths = [
      { path: 'answer', label: 'Answer', kind: 'group' },
      { path: 'decline', label: 'Decline' },
    ]
    const fetcher = github(() => Response.json({
      ...upstreamCatalog,
      plugins: [{
        ...plugin,
        authoring: { ...authoring, templates: ['path-choice'], interactionPaths },
      }],
    }))
    const { app } = await start(fetcher)

    const response = await app.inject(catalogPath)
    expect(response.statusCode).toBe(200)
    expect(response.json().plugins[0].authoring).toMatchObject({
      templates: ['path-choice'],
      interactionPaths,
    })
  })

  test('lists component versions and reads only the exact guide through the verified plugin release', async () => {
    const guide = '# 3D 来电\n\n用接听槽位绑定后续回应。'
    const bytes = pack({ ...packageFiles, 'agent-guide.md': encode(guide) })
    const withGuide = { ...plugin, sha256: digest(bytes), authoring: { ...authoring, agentGuide: './agent-guide.md' } }
    const legacy = { ...plugin, version: '1.1.0' }
    const fetcher = github((url) => isCatalogRequest(url)
      ? Response.json({ ...upstreamCatalog, plugins: [withGuide, legacy] })
      : url === pluginRelease ? packageResponse(bytes) : fixtureResponse(url))
    const { app } = await start(fetcher)
    const created = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'Guide test', medium: 'interactive' } })
    const route = `/api/dramas/${created.json().id}/agent/interaction-component-guide`

    const listing = await app.inject(route)
    expect(listing.statusCode).toBe(200)
    expect(listing.json()).toEqual({
      components: [
        { id: plugin.id, version: '1.2.0', name: authoring.name, templates: ['choice'], hasGuide: true },
        { id: plugin.id, version: '1.1.0', name: authoring.name, templates: ['choice'], hasGuide: false },
      ],
    })
    expect(fetcher).toHaveBeenCalledTimes(1)

    const exact = `${route}?id=${plugin.id}&version=1.2.0`
    expect((await app.inject(`${exact}&metadataOnly=1`)).json().component).toMatchObject({
      authoring: { agentGuide: `${pluginPath}/agent-guide.md` }, guide: null,
    })
    expect(fetcher).toHaveBeenCalledTimes(1)

    expect((await app.inject(`${route}?id=${plugin.id}&version=1.1.0`)).json().component).toMatchObject({
      id: plugin.id, version: '1.1.0', authoring: { name: authoring.name }, guide: null,
    })
    expect((await app.inject(`${route}?id=${plugin.id}&version=1.0.0`)).statusCode).toBe(404)
    expect((await app.inject(`${route}?id=${plugin.id}`)).statusCode).toBe(400)

    const detail = await app.inject(exact)
    expect(detail.statusCode).toBe(200)
    expect(detail.json().component).toMatchObject({
      id: plugin.id, version: '1.2.0',
      authoring: { paramsSchema: authoring.paramsSchema, agentGuide: `${pluginPath}/agent-guide.md` },
      guide,
    })
    const asset = await app.inject(`${pluginPath}/agent-guide.md`)
    expect(asset.headers['content-type']).toBe('text/markdown; charset=utf-8')
    expect(asset.body).toBe(guide)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([officialCatalog, pluginRelease])
  })

  test.each([undefined, encode(Buffer.from([0xff])), encode('a'.repeat(64 * 1024 + 1))])(
    'reports an unusable declared guide even when the release digest matches', async (encodedGuide) => {
      const bytes = pack({ ...packageFiles, 'agent-guide.md': encodedGuide })
      const withGuide = { ...plugin, sha256: digest(bytes), authoring: { ...authoring, agentGuide: './agent-guide.md' } }
      const { app } = await start(github((url) => isCatalogRequest(url)
        ? Response.json({ ...upstreamCatalog, plugins: [withGuide] })
        : packageResponse(bytes)))
      const created = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'Guide test', medium: 'interactive' } })
      const detail = await app.inject(`/api/dramas/${created.json().id}/agent/interaction-component-guide?id=${plugin.id}&version=1.2.0`)
      expect(detail.statusCode).toBe(502)
      expect(detail.json().error.code).toBe('INTERACTION_PLUGIN_RELEASE_UNAVAILABLE')
    },
  )

  test('lets delegated chat and MCP tools read guides with their original drama scope', async () => {
    const guide = '# 3D 来电'
    const bytes = pack({ ...packageFiles, 'agent-guide.md': encode(guide) })
    const withGuide = { ...plugin, sha256: digest(bytes), authoring: { ...authoring, agentGuide: './agent-guide.md' } }
    const { privateKey } = generateKeyPairSync('ed25519')
    const origin = new URL('http://system.test')
    const { app } = await start(github((url) => isCatalogRequest(url)
      ? Response.json({ ...upstreamCatalog, plugins: [withGuide] })
      : packageResponse(bytes)), { remoteAgent: { origin, privateKey, mcpOnly: true } })
    const created = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'Guide test', medium: 'interactive' } })
    const dramaId = created.json().id as string
    const { session } = (await app.inject({
      method: 'POST', url: `/api/dramas/${dramaId}/agent/sessions`, payload: {},
    })).json()

    for (const purpose of ['app-api', 'mcp-app-api'] as const) {
      const token = createAgentDelegationSigner(privateKey)(purpose, { dramaId, sessionId: session.id, userId: 'user_local' })
      const transport: typeof fetch = async (input) => {
        const url = new URL(String(input))
        expect(url.origin).toBe(origin.origin)
        const res = await app.inject({
          url: `${url.pathname}${url.search}`, headers: { [AGENT_DELEGATION_HEADER]: token },
        })
        return new Response(res.body, { status: res.statusCode })
      }
      const build = (id: string) => buildAgentTools({
        agentApi: createHttpAgentApi(id, origin, transport),
        listAssets: async () => [], executeScript: async () => undefined, interactive: true, locale: 'en',
      })
      const options = { toolCallId: 'guide', messages: [], context: {} }
      const tool = build(dramaId).get_interaction_component_guide
      expect(tool?.execute).toBeTypeOf('function')
      await expect(tool!.execute!({ id: plugin.id, version: plugin.version }, options)).resolves.toMatchObject({
        component: { id: plugin.id, version: plugin.version, guide },
      })
      await expect(build('other').get_interaction_component_guide!.execute!({}, options)).rejects.toThrow('403')
    }
  })

  test('rejects an oversized draw against its saved component version using catalog metadata alone', async () => {
    const draw = { ...plugin, id: 'draw', authoring: { ...authoring, templates: ['draw'], maxDrawOutcomes: 2 } }
    const fetcher = github(() => Response.json({ ...upstreamCatalog, plugins: [draw] }))
    const { app } = await start(fetcher)
    const created = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'Draw test', medium: 'interactive' } })
    const dramaId = created.json().id as string
    const execute = createScriptRunner()({
      dramaId, agentApi: createInjectAgentApi(app, dramaId), locale: 'en', agentMessageId: 'draw-limit',
      onHistoryError: (error) => { throw error },
    })
    const project = await execute('read_interactive_flow', {}) as { flows: { id: string }[] }
    const { flowId, nodeId } = await execute('create_interactive_node', {
      flowId: project.flows[0]!.id, name: 'Draw',
    }) as { flowId: string; nodeId: string }
    await execute('update_interactive_node', {
      ref: { flowId, nodeId },
      patch: { interactionTemplate: 'draw', interactionPlugin: { id: draw.id, version: draw.version, config: {} } },
    })
    await expect(execute('update_interactive_node', {
      ref: { flowId, nodeId },
      patch: { challenge: {
        kind: 'draw', id: 'game', label: 'Draw', openAtMs: 0,
        outcomes: ['sun', 'moon', 'stars'].map((id) => ({ id, label: id, weight: 1 })),
      } },
    })).rejects.toThrow('supports at most 2 draw outcomes')
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([officialCatalog])
  })

  test('uses the catalog TTL and reports a failed forced refresh while keeping the last catalog', async () => {
    const now = vi.spyOn(Date, 'now')
    let upstream = () => Response.json(upstreamCatalog)
    const fetcher = github(() => upstream())
    const runtime = await start(fetcher)
    const original = await runtime.app.inject(catalogPath)
    expect(original.statusCode).toBe(200)
    expect((await runtime.app.inject(catalogPath)).body).toBe(original.body)
    expect(fetcher).toHaveBeenCalledTimes(1)

    const offline = () => new Response(null, { status: 503 })
    upstream = offline
    const failedRefresh = await runtime.app.inject(`${catalogPath}?refresh=1`)
    expect(failedRefresh.statusCode).toBe(503)
    expect((await runtime.app.inject(catalogPath)).body).toBe(original.body)
    expect(fetcher).toHaveBeenCalledTimes(2)

    await runtime.close()
    const restarted = await start(github(offline))
    now.mockReturnValue(Date.now() + 86_400_000)
    const fallback = await restarted.app.inject(catalogPath)
    expect(fallback.statusCode).toBe(200)
    expect(fallback.body).toBe(original.body)
    expect((await restarted.app.inject(`${catalogPath}?refresh=1`)).statusCode).toBe(503)
  })

  test('recovers missing cached guide metadata only for the same package digest and runtime pins', async () => {
    const guide = '# Versioned configuration'
    const bytes = pack({ ...packageFiles, 'agent-guide.md': encode(guide) })
    const release = { ...plugin, sha256: digest(bytes), authoring: { ...authoring, agentGuide: './agent-guide.md' } }
    let current: unknown[] = [{ ...release, authoring: { ...release.authoring, unsupportedField: true } }]
    const fetcher = github((url) => isCatalogRequest(url)
      ? Response.json({ ...upstreamCatalog, plugins: current })
      : packageResponse(bytes))
    const original = await start(fetcher)
    expect((await original.app.inject(catalogPath)).json().plugins[0]).not.toHaveProperty('authoring')
    await original.close()

    const { app } = await start(fetcher)
    for (const disputed of [
      { ...release, sha256: digest(packageBytes) },
      { ...release, requires: { ...release.requires, gsap: undefined } },
    ]) {
      current = [disputed]
      expect((await app.inject(`${catalogPath}?refresh=1`)).json().plugins[0]).not.toHaveProperty('authoring')
    }

    current = [release]
    const refreshed = await app.inject(`${catalogPath}?refresh=1`)
    expect(refreshed.json().plugins[0].authoring.agentGuide).toBe(`${pluginPath}/agent-guide.md`)

    const drama = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'Cached guide', medium: 'interactive' } })
    const guidePath = `/api/dramas/${drama.json().id}/agent/interaction-component-guide?id=${release.id}&version=${release.version}`
    expect((await app.inject(guidePath)).json().component.guide).toBe(guide)
  })

  test('uses a fresh CDN cache key for each manual refresh and leaves the ordinary catalog URL stable', async () => {
    const fetcher = github((url) => Response.json(url === officialCatalog
      ? { ...upstreamCatalog, plugins: [] }
      : upstreamCatalog))
    const { app } = await start(fetcher)
    expect((await app.inject(catalogPath)).json().plugins).toEqual([])

    for (const attempt of [1, 2]) {
      const manual = await app.inject(`${catalogPath}?refresh=1`)
      expect(manual.statusCode).toBe(200)
      expect(manual.json().plugins).toMatchObject([{ id: plugin.id }])
      const [url, options] = fetcher.mock.calls[attempt]!
      expect(isCatalogRequest(String(url))).toBe(true)
      expect(new URL(String(url)).searchParams.get('refresh')).toBeTruthy()
      expect(new Headers(options?.headers).get('cache-control')).toBe('no-cache')
    }
    const urls = fetcher.mock.calls.map(([url]) => url)
    expect(urls[0]).toBe(officialCatalog)
    expect(new Set(urls).size).toBe(3)
  })

  test('serves cached metadata for a saved plugin version after the catalog expires', async () => {
    const now = vi.spyOn(Date, 'now')
    const fetcher = github(fixtureResponse)
    const { app } = await start(fetcher)
    expect((await app.inject(catalogPath)).statusCode).toBe(200)

    now.mockReturnValue(Date.now() + 86_400_000)
    const savedVersion = await app.inject(`${catalogPath}?id=${plugin.id}&version=${plugin.version}`)
    expect(savedVersion.statusCode).toBe(200)
    expect(savedVersion.json().plugins).toMatchObject([{ id: plugin.id, version: plugin.version }])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  test('a manual refresh still bypasses the CDN when the normal catalog fetch is in flight', async () => {
    let startNormal!: () => void
    const started = new Promise<void>((resolve) => { startNormal = resolve })
    let respondToNormal!: (response: Response) => void
    const pendingNormal = new Promise<Response>((resolve) => { respondToNormal = resolve })
    const fetcher = github((url) => {
      if (url !== officialCatalog) return fixtureResponse(url)
      startNormal()
      return pendingNormal
    })
    const { app } = await start(fetcher)
    const normal = app.inject(catalogPath)
    await started
    const manual = app.inject(`${catalogPath}?refresh=1`)
    await setImmediate()
    respondToNormal(Response.json({ ...upstreamCatalog, plugins: [] }))

    expect((await normal).json().plugins).toEqual([])
    expect((await manual).json().plugins).toMatchObject([{ id: plugin.id }])
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  test('deduplicates installs and keeps verified packages and their pins after removal and restart', async () => {
    const cdnUrl = 'https://release-assets.githubusercontent.com/github-production-release-asset/123/898c13eb-07ce-4cd8-af28-6f034651781a?sig=fixture'
    let current = upstreamCatalog
    const fetcher = github(async (url) => {
      if (isCatalogRequest(url)) return Response.json(current)
      if (url === pluginRelease) return Response.redirect(cdnUrl)
      if (url === cdnUrl) return packageResponse()
      return fixtureResponse(url)
    })
    const runtime = await start(fetcher)
    const install = () => runtime.app.inject({ method: 'POST', url: `${pluginPath}/install` })
    const responses = await Promise.all([install(), install(), runtime.app.inject(`${pluginPath}/plugin.mjs`)])
    expect(responses.map((response) => response.statusCode)).toEqual([204, 204, 200])
    expect(responses[2]?.body).toBe(moduleSource)
    expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual([
      cdnUrl, officialCatalog, pluginRelease, threeRelease, gsapRelease,
    ].sort())
    expect(fetcher.mock.calls.every(([, options]) => options?.redirect === 'manual')).toBe(true)

    current = { ...upstreamCatalog, plugins: [], runtimes: [] }
    expect((await runtime.app.inject(`${catalogPath}?refresh=1`)).json().plugins).toMatchObject([{ id: plugin.id }])
    await runtime.close()

    const offline = github(() => { throw new Error('offline') })
    const { app } = await start(offline)
    expect(await app.inject({ method: 'POST', url: `${pluginPath}/install` })).toMatchObject({ statusCode: 204 })
    const restoredModule = await app.inject(`${pluginPath}/plugin.mjs`)
    expect(restoredModule.body).toBe(moduleSource)
    expect(restoredModule.headers['content-type']).toMatch(/^text\/javascript/)
    expect(restoredModule.headers['x-content-type-options']).toBe('nosniff')
    expect((await app.inject(threePath)).body).toBe(threeSource)
    expect((await app.inject(gsapPath)).body).toBe(gsapSource)
    expect(offline).not.toHaveBeenCalled()
  })

  test('serves preview JSON and media by GET before installation', async () => {
    const fetcher = github(fixtureResponse)
    const { app } = await start(fetcher)
    const manifest = await app.inject(`${pluginPath}/samples/phone.json`)
    expect(manifest.statusCode).toBe(200)
    expect(manifest.headers['content-type']).toMatch(/^application\/json/)
    expect(manifest.json()).toEqual({ flows: [] })

    const video = await app.inject({ url: `${pluginPath}/samples/phone.webm`, headers: { range: 'bytes=1-3' } })
    expect(video.statusCode).toBe(206)
    expect(video.headers['content-type']).toBe('video/webm')
    expect(video.headers['content-range']).toBe('bytes 1-3/5')
    expect(video.rawPayload).toEqual(media.subarray(1, 4))
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([officialCatalog, pluginRelease])
  })

  test('keeps installed releases offline when the desktop data root moves', async () => {
    const destination = join(dataDir, 'moved')
    await mkdir(destination)
    const options = {
      dataDir: join(dataDir, 'initial'),
      env: { APP_RUNTIME: 'desktop', ASSET_DIR_CONFIGURABLE: '1' },
    }
    const runtime = await start(github(fixtureResponse), options)
    const install = { method: 'POST', url: `${pluginPath}/install` } as const
    expect((await runtime.app.inject(install)).statusCode).toBe(204)
    expect((await runtime.app.inject({
      method: 'PUT', url: '/api/settings/data-root', payload: { directory: destination },
    })).statusCode).toBe(200)
    await runtime.close()

    const offline = github(() => { throw new Error('offline') })
    const restarted = await start(offline, options)
    expect(restarted.dataDir).toBe(await realpath(destination))
    expect((await restarted.app.inject(install)).statusCode).toBe(204)
    expect(offline).not.toHaveBeenCalled()
  })

  test('keeps the first accepted digest for an immutable version', async () => {
    let current = upstreamCatalog
    const fetcher = github((url) => isCatalogRequest(url) ? Response.json(current) : fixtureResponse(url))
    const { app } = await start(fetcher)
    expect((await app.inject(catalogPath)).statusCode).toBe(200)
    current = { ...upstreamCatalog, plugins: [{ ...plugin, sha256: digest('unexpected bytes') }] }
    expect((await app.inject(`${catalogPath}?refresh=1`)).statusCode).toBe(200)
    expect((await app.inject(`${pluginPath}/plugin.mjs`)).body).toBe(moduleSource)
  })

  test('retries a rejected digest and reuses pinned runtimes across partial installs', async () => {
    let broken = true
    const fetcher = github((url) => {
      if (url === gsapRelease && broken) return new Response('wrong runtime')
      return fixtureResponse(url)
    })
    const { app } = await start(fetcher)
    const failed = await app.inject({ method: 'POST', url: `${pluginPath}/install` })
    expect(failed.statusCode).toBe(502)
    broken = false
    expect((await app.inject({ method: 'POST', url: `${pluginPath}/install` })).statusCode).toBe(204)
    expect((await app.inject(gsapPath)).body).toBe(gsapSource)
    expect(fetcher.mock.calls.filter(([url]) => url === gsapRelease)).toHaveLength(2)
    expect(fetcher.mock.calls.filter(([url]) => url === pluginRelease)).toHaveLength(1)
    expect(fetcher.mock.calls.filter(([url]) => url === threeRelease)).toHaveLength(1)
  })

  test.each([
    ['a path outside the package', { ...packageFiles, '../outside.mjs': encode(moduleSource) }],
    ['an active document', { ...packageFiles, 'samples/phone.html': encode('<html>') }],
    ['noncanonical base64', { ...packageFiles, 'samples/phone.webp': '%%%bad' }],
    ['a missing entry module', { 'samples/phone.json': packageFiles['samples/phone.json'] }],
  ])('rejects a verified archive containing %s', async (_label, files) => {
    const malformed = pack(files)
    const fetcher = github((url) => url === officialCatalog
      ? Response.json({ ...upstreamCatalog, plugins: [{ ...plugin, sha256: digest(malformed) }] })
      : packageResponse(malformed))
    const { app } = await start(fetcher)
    expect((await app.inject(`${pluginPath}/plugin.mjs`)).statusCode).toBe(502)
  })

  test.each([
    'https://release-assets.githubusercontent.com.example.test/github-production-release-asset/123/898c13eb-07ce-4cd8-af28-6f034651781a',
    'https://objects.githubusercontent.com/other-path',
  ])('refuses an unexpected release redirect before requesting it', async (target) => {
    const fetcher = github((url) => url === pluginRelease ? Response.redirect(target) : fixtureResponse(url))
    const { app } = await start(fetcher)
    expect((await app.inject(`${pluginPath}/plugin.mjs`)).statusCode).toBe(502)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([officialCatalog, pluginRelease])
  })

  test('rejects oversized and unexpected upstream responses without replacing saved metadata', async () => {
    let current = () => Response.json(upstreamCatalog)
    const fetcher = github((url) => isCatalogRequest(url) ? current()
      : new Response('html', { headers: { 'content-type': 'text/html' } }))
    const { app } = await start(fetcher)
    const original = await app.inject(catalogPath)
    expect(original.statusCode).toBe(200)
    current = () => new Response(new Uint8Array(3 * 1024 * 1024), { headers: { 'content-type': 'application/json' } })
    expect((await app.inject(`${catalogPath}?refresh=1`)).statusCode).toBe(503)
    expect((await app.inject(catalogPath)).body).toBe(original.body)
    expect((await app.inject(`${pluginPath}/plugin.mjs`)).statusCode).toBe(502)
  })

  test('uses the runtime environment to override the repository and disable remote catalog and assets', async () => {
    const fetcher = github(fixtureResponse)
    const override = await start(fetcher, { env: { INTERACTION_PLUGIN_REGISTRY_REPO: 'Team/Test-Plugins' } })
    expect((await override.app.inject(catalogPath)).statusCode).toBe(503)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      'https://raw.githubusercontent.com/Team/Test-Plugins/main/catalog.json',
    ])
    await override.close()
    fetcher.mockClear()

    const token = 'desktop-registry-token'
    const disabled = await start(fetcher, {
      env: { APP_RUNTIME: 'desktop', INTERACTION_PLUGIN_REGISTRY_ENABLED: '0' },
      localApiToken: token,
    })
    const headers = { host: '127.0.0.1:12345', 'x-dreamloom-local-token': token }
    expect((await disabled.app.inject({ url: catalogPath, headers: { host: headers.host } })).statusCode).toBe(401)
    expect((await disabled.app.inject({ url: `${catalogPath}?refresh=1`, headers })).json())
      .toEqual({ schemaVersion: 1, plugins: [] })
    expect((await disabled.app.inject({ url: `${pluginPath}/plugin.mjs`, headers })).statusCode).toBe(404)
    expect(fetcher).not.toHaveBeenCalled()
  })
})
