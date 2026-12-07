import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { installAgentPlugin } from '../src/agent-plugins.js'
import { loadFormaPackage } from '../src/forma-package.js'
import type { AgentPluginRuntime } from '../src/agent-plugins.js'
import { formaRuntimeManifest, formaTools, makeFormaRuntimeArchive } from './fixtures/forma-runtime.js'

let profile: string

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'dreamhorse-forma-package-'))
})

afterEach(async () => {
  await rm(profile, { recursive: true, force: true })
})

function formaPackage(runtime: AgentPluginRuntime) {
  return gzipSync(JSON.stringify({
    schemaVersion: 1,
    files: {
      'plugin.json': Buffer.from(JSON.stringify({
        id: 'forma', version: '1.3.0', kind: 'skills+runtime', runtime, tools: formaTools,
        skills: [{ id: 'forma', group: 'system', version: '1.3.0' }],
      })).toString('base64'),
      'skills/forma/SKILL.md': Buffer.from(
        '---\nname: forma\ndescription: Model\nmetadata:\n  version: "1.3.0"\n---\n',
      ).toString('base64'),
    },
  }))
}

function entry(archive: Buffer, runtime: AgentPluginRuntime) {
  return {
    schemaVersion: 2 as const,
    releaseTag: 'skills-v0.1.0',
    plugins: [{
      id: 'forma',
      kind: 'skills+runtime' as const,
      version: '1.3.0',
      description: 'Model',
      skills: [{ id: 'forma', group: 'system' as const, version: '1.3.0' }],
      runtime,
      tools: formaTools,
      archive: 'forma-1.3.0.json.gz',
      downloadUrl: 'https://example.test/forma.json.gz',
      sha256: createHash('sha256').update(archive).digest('hex'),
      size: archive.byteLength,
    }],
  }
}

test('uses the Forma runtime prepared by plugin installation without downloading again', async () => {
  const runtime = await makeFormaRuntimeArchive(profile)
  const metadata = formaRuntimeManifest(runtime)
  const archive = formaPackage(metadata)
  const catalog = entry(archive, metadata)
  await installAgentPlugin({
    catalog,
    pluginId: 'forma',
    rootDir: join(profile, 'agent-plugins'),
    fetcher: vi.fn(async (input: string | URL | Request) => (
      String(input) === catalog.plugins[0]!.runtime!.url
        ? new Response(Uint8Array.from(runtime))
        : new Response(Uint8Array.from(archive))
    )),
  })

  expect(await loadFormaPackage(profile)).toEqual(runtime)
})

test('reports that the Forma plugin must be installed instead of downloading on first use', async () => {
  await expect(loadFormaPackage(profile)).rejects.toThrow('Install the Forma plugin')
})
