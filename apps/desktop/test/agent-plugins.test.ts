import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { buildAgentSystemPrompt } from '@dreamloom/agent-runtime/agent/prompt'
import { loadAgentSkillDocument } from '@dreamloom/agent-runtime/agent/skills'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  fetchAgentPluginCatalog, installAgentPlugin, listInstalledAgentPlugins, readInstalledRuntime, removeAgentPlugin,
} from '../src/agent-plugins.js'
import type { AgentPluginCatalog, AgentPluginEntry, AgentPluginRuntime } from '../src/agent-plugins.js'
import { readDesktopAgentPlugins } from '../src/agent-plugin-capabilities.js'
import { attachAgentPluginIpc } from '../src/agent-plugins-ipc.js'
import { agentPluginChannels } from '../src/agent-plugins-protocol.js'
import { syncCreativeSkills } from '../src/creative-skills.js'
import { formaRuntimeManifest, formaTools, makeFormaRuntimeArchive } from './fixtures/forma-runtime.js'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dreamhorse-agent-plugins-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function pluginArchive(files: Record<string, string | Buffer>) {
  return gzipSync(JSON.stringify({
    schemaVersion: 1,
    files: Object.fromEntries(Object.entries(files).map(([name, content]) => [
      name, Buffer.from(content).toString('base64'),
    ])),
  }))
}

type TestCatalog = AgentPluginCatalog & {
  plugins: Array<AgentPluginEntry & { runtime?: AgentPluginRuntime }>
}

function catalog(overrides: Partial<AgentPluginEntry & { runtime?: AgentPluginRuntime }> = {}): TestCatalog {
  return {
    schemaVersion: 2,
    releaseTag: 'skills-v0.1.0',
    plugins: [{
      id: 'screenwriting',
      kind: 'skills-only',
      version: '1.2.0',
      description: 'Write a scene.',
      skills: [{ id: 'screenwriting', group: 'creative', version: '1.2.0' }],
      archive: 'screenwriting-1.2.0.json.gz',
      downloadUrl: 'https://example.test/screenwriting.json.gz',
      sha256: '0'.repeat(64),
      size: 1,
      ...overrides,
    }],
  } as TestCatalog
}

function skillPackage(id: string, body = 'Write a scene.') {
  return pluginArchive({
    'plugin.json': JSON.stringify({
      id, version: '1.2.0', kind: 'skills-only',
      skills: [{ id, group: 'creative', version: '1.2.0' }],
    }),
    [`skills/${id}/SKILL.md`]: `---\nname: ${id}\ndescription: ${body}\nmetadata:\n  version: "1.2.0"\n---\n\n${body}\n`,
  })
}

function formaCatalog(runtime: AgentPluginRuntime, version = '1.3.0') {
  const skills = [{ id: 'forma', group: 'system' as const, version }]
  const archive = pluginArchive({
    'plugin.json': JSON.stringify({
      id: 'forma', version, kind: 'skills+runtime',
      skills, runtime, tools: formaTools,
    }),
    'skills/forma/SKILL.md': `---\nname: forma\ndescription: Model\nmetadata:\n  version: "${version}"\n---\n`,
  })
  const forma = catalog({
    id: 'forma', kind: 'skills+runtime', version, skills, runtime, tools: formaTools,
    archive: `forma-${version}.json.gz`,
    downloadUrl: `https://example.test/forma-${version}.json.gz`,
    sha256: createHash('sha256').update(archive).digest('hex'),
    size: archive.byteLength,
  })
  return { archive, catalog: forma }
}

function response(bytes: Buffer | Uint8Array | string, status = 200) {
  return new Response(typeof bytes === 'string' ? bytes : Uint8Array.from(bytes), {
    status, headers: { 'content-type': 'application/octet-stream' },
  })
}

describe('agent plugin installer', () => {
  test('installs a skills-only plugin and records the active version', async () => {
    const archive = skillPackage('screenwriting')
    const localizations = {
      en: { name: 'Screenwriting', description: 'Write a scene.' },
      'zh-CN': { name: '剧本创作' },
    }
    const entry = catalog({ localizations }).plugins[0]!
    entry.sha256 = createHash('sha256').update(archive).digest('hex')
    entry.size = archive.byteLength
    const fetcher = vi.fn(async () => response(archive))

    const installed = await installAgentPlugin({
      catalog: catalog(entry),
      pluginId: entry.id,
      rootDir: root,
      fetcher,
    })

    expect(installed.version).toBe('1.2.0')
    expect(await readFile(join(root, 'packages/screenwriting/1.2.0/skills/screenwriting/SKILL.md'), 'utf8'))
      .toContain('Write a scene.')
    expect((await listInstalledAgentPlugins(root)).screenwriting?.version).toBe('1.2.0')
    expect((await listInstalledAgentPlugins(root)).screenwriting?.localizations).toEqual(localizations)
    expect(fetcher).toHaveBeenCalledTimes(1)
    const { skills } = await readDesktopAgentPlugins(root)
    expect(buildAgentSystemPrompt(undefined, 'zh-CN', undefined, undefined, skills))
      .toContain('[creative] screenwriting (version 1.2.0): Write a scene.')
    expect(loadAgentSkillDocument('screenwriting', undefined, undefined, 'zh-CN', undefined, skills).content)
      .toBe('Write a scene.')
    await removeAgentPlugin(root, 'screenwriting')
    expect((await readDesktopAgentPlugins(root)).skills).toEqual([])
  })

  test('reads optional presentation fields from the published catalog', async () => {
    const json = catalog({
      localizations: {
        en: { name: ' Screenwriting ', description: 'Write a scene.' },
        'zh-CN': { name: '剧本创作', description: ' ' },
      },
    })
    await expect(fetchAgentPluginCatalog('https://example.test/index.json', async () => Response.json(json)))
      .resolves.toMatchObject({
        plugins: [
          { localizations: {
            en: { name: 'Screenwriting', description: 'Write a scene.' },
            'zh-CN': { name: '剧本创作' },
          } },
        ],
      })
  })

  test('lists installed plugins locally and caches catalog translations for offline use', async () => {
    const archive = skillPackage('screenwriting')
    const entry = catalog({
      sha256: createHash('sha256').update(archive).digest('hex'),
      size: archive.byteLength,
    }).plugins[0]!
    await installAgentPlugin({ catalog: catalog(entry), pluginId: entry.id, rootDir: root, fetcher: async () => response(archive) })
    const localizations = {
      en: { name: 'Screenwriting', description: 'Develop screenplay scenes.' },
      'zh-CN': { name: '剧本创作', description: '撰写剧本场次。' },
    }

    type ListHandler = (event: IpcMainInvokeEvent, cacheOnly?: boolean) => Promise<unknown>
    const handlers = new Map<string, ListHandler>()
    const webContents = {
      ipc: { handle: (channel: string, handler: ListHandler) => handlers.set(channel, handler) },
    }
    const origin = 'http://127.0.0.1:3000'
    const fetcher = vi.fn(async () => Response.json(catalog({ ...entry, localizations })))
    attachAgentPluginIpc({ webContents } as unknown as BrowserWindow, {
      origin, rootDir: root, fetcher,
    })
    const event = { sender: webContents, senderFrame: { parent: null, url: origin } } as unknown as IpcMainInvokeEvent
    const list = handlers.get(agentPluginChannels.list)!
    const installed = { plugins: [{ id: entry.id, installedVersion: entry.version }] }
    await expect(list(event, true)).resolves.toMatchObject(installed)
    expect(fetcher).not.toHaveBeenCalled()

    const refreshed = { releaseTag: 'skills-v0.1.0', plugins: [{ ...installed.plugins[0], localizations }] }
    await expect(list(event)).resolves.toMatchObject(refreshed)
    await expect(list(event, true)).resolves.toMatchObject(refreshed)
    expect(fetcher).toHaveBeenCalledTimes(1)

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }))
      await expect(list(event)).resolves.toMatchObject({ ...refreshed, catalogUnavailable: true })
    } finally {
      warn.mockRestore()
    }
  })

  test('downloads and verifies the Forma runtime during installation', async () => {
    const runtime = await makeFormaRuntimeArchive(root)
    const metadata = formaRuntimeManifest(runtime)
    const forma = formaCatalog(metadata)
    const fetcher = vi.fn(async (input: string | URL | Request) => (
      String(input) === metadata.url ? response(runtime) : response(forma.archive)
    ))

    const installed = await installAgentPlugin({
      catalog: forma.catalog, pluginId: 'forma', rootDir: root, fetcher,
    })

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(installed.runtime).toMatchObject({ id: 'forma-3d', version: '0.4.5', sha512: metadata.sha512 })
    expect(await readInstalledRuntime(root, 'forma')).toEqual(runtime)
    expect((await readDesktopAgentPlugins(root)).tools).toEqual(new Set(formaTools))
  })

  test('keeps the active Forma version until a verified update succeeds', async () => {
    const runtime = await makeFormaRuntimeArchive(root)
    const metadata = formaRuntimeManifest(runtime)
    const initial = formaCatalog(metadata)
    const update = formaCatalog(metadata, '1.3.1')
    await installAgentPlugin({
      catalog: initial.catalog, pluginId: 'forma', rootDir: root,
      fetcher: async (url) => response(String(url) === metadata.url ? runtime : initial.archive),
    })

    await expect(installAgentPlugin({
      catalog: update.catalog, pluginId: 'forma', rootDir: root,
      fetcher: async (url) => response(String(url) === metadata.url ? 'wrong-runtime' : update.archive),
    })).rejects.toThrow('integrity')
    expect((await listInstalledAgentPlugins(root)).forma?.version).toBe('1.3.0')
    expect(await readInstalledRuntime(root, 'forma')).toEqual(runtime)
    await expect(stat(join(root, 'packages/forma/1.3.1'))).rejects.toMatchObject({ code: 'ENOENT' })

    await installAgentPlugin({
      catalog: update.catalog, pluginId: 'forma', rootDir: root,
      fetcher: async (url) => response(String(url) === metadata.url ? runtime : update.archive),
    })
    expect((await listInstalledAgentPlugins(root)).forma?.version).toBe('1.3.1')
    expect((await readDesktopAgentPlugins(root)).skills).toEqual([
      expect.objectContaining({ id: 'forma', version: '1.3.1' }),
    ])
  })

  test('rejects a matching Forma archive with missing runtime files at installation', async () => {
    const runtime = await makeFormaRuntimeArchive(root, false)
    const metadata = formaRuntimeManifest(runtime)
    const forma = formaCatalog(metadata)
    await expect(installAgentPlugin({
      catalog: forma.catalog, pluginId: 'forma', rootDir: root,
      fetcher: async (url) => response(String(url) === metadata.url ? runtime : forma.archive),
    })).rejects.toThrow('missing its Forma runtime')
    expect(await listInstalledAgentPlugins(root)).toEqual({})
    await expect(stat(join(root, 'packages/forma/1.3.0'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('prefers a locally edited creative skill over its installed plugin', async () => {
    const archive = skillPackage('screenwriting', 'Installed writing guide')
    const editable = join(root, 'editable')
    const templates = join(root, 'templates')
    const skills = { bundledDir: pathToFileURL(templates + sep), editableDir: pathToFileURL(editable + sep) }
    const initial = catalog({ size: archive.length, sha256: createHash('sha256').update(archive).digest('hex') })
    await installAgentPlugin({ catalog: initial, pluginId: 'screenwriting', rootDir: root, fetcher: async () => response(archive) })
    await syncCreativeSkills(join(root, 'packages/screenwriting/1.2.0/skills'), editable)
    const active = () => readDesktopAgentPlugins(root, skills.editableDir)

    expect((await active()).skills[0]?.preferEditable).toBeUndefined()
    const local = join(editable, 'screenwriting', 'SKILL.md')
    await writeFile(local, (await readFile(local, 'utf8')).replace('\n\nInstalled writing guide\n', '\n\nUser writing guide\n'))
    expect(loadAgentSkillDocument('screenwriting', undefined, undefined, 'zh-CN', skills, (await active()).skills).content)
      .toBe('User writing guide')
  })

  test('rejects a runtime plugin without runtime metadata', async () => {
    await expect(fetchAgentPluginCatalog('https://example.test/index.json', async () => response(JSON.stringify(
      catalog({ kind: 'skills+runtime' }),
    )))).rejects.toThrow('runtime')
  })

  test('follows the HTTPS redirects used by GitHub release downloads', async () => {
    const latest = 'https://github.com/owner/dreamhorse-skills/releases/latest/download/skills-index.json'
    const tagged = 'https://github.com/owner/dreamhorse-skills/releases/download/skills-v0.1.0/skills-index.json'
    const asset = 'https://release-assets.githubusercontent.com/skills-index.json'
    const fetcher = vi.fn<typeof fetch>(async (url, options) => {
      if (String(url) === asset) return Response.json(catalog())
      if (options?.redirect === 'error') throw new TypeError('Unexpected redirect')
      return Response.redirect(String(url) === latest ? tagged : asset, 302)
    })

    await expect(fetchAgentPluginCatalog(latest, fetcher)).resolves.toMatchObject({ releaseTag: 'skills-v0.1.0' })
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([latest, tagged, asset])
  })
})
