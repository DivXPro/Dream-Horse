import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDb } from '../src/db/index.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { buildAgentTools } from '../src/agent/tools/registry.js'
import type { AgentToolContext } from '../src/agent/tools/registry.js'
import type { ImageGenProvider } from '../src/imagegen/types.js'
import { unusedAgentApi } from './fixtures/unused-agent-api.js'

const WS = 'workspace_dreamloom'
const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function fakeImageProvider(): ImageGenProvider {
  return {
    id: 'fake',
    capabilities: {
      modes: ['text_to_image'],
      sizeHandling: 'arbitrary',
      maxReferences: 4,
      supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
      execution: 'sync',
    },
    async generate() {
      return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
    },
  }
}

let ctx: AgentToolContext
let tmp: string

async function callTool(name: string, input: unknown) {
  const tools = buildAgentTools(ctx)
  const tool = tools[name]
  if (!tool?.execute) throw new Error(`tool ${name} has no execute`)
  // ai v7: ToolExecutionOptions carries a required `context` field.
  return tool.execute(input as never, { toolCallId: 't', messages: [], context: {} })
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-gen-'))
  ctx = {
    workspaceId: WS,
    db: createDb(join(tmp, 'app.db'), migrationsFolder),
    storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: { providers: new Map([['fake', fakeImageProvider()]]), defaultProvider: 'fake' },
    videoGen: { providers: new Map() },
    agentApi: unusedAgentApi,
  }
})
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

describe('generation / assets / preferences tools', () => {
  test('list_image_providers advertises capabilities', async () => {
    const out = (await callTool('list_image_providers', {})) as { providers: { id: string }[]; defaultProvider: string }
    expect(out.providers.map((p) => p.id)).toEqual(['fake'])
    expect(out.defaultProvider).toBe('fake')
  })

  test('create_image_job runs to success; get_job_status reads it; list_assets sees the result', async () => {
    const job = (await callTool('create_image_job', {
      prompt: '码头夜景,雾中孤灯',
      targetAssetType: 'location_image',
    })) as { jobId: string; status: string }
    expect(job.status).toBe('succeeded')
    const status = (await callTool('get_job_status', { kind: 'image', jobId: job.jobId })) as { status: string; assetIds: string[] | null }
    expect(status.status).toBe('succeeded')
    expect(status.assetIds).toHaveLength(1)
    const assets = (await callTool('list_assets', { type: 'location_image' })) as { assets: { id: string; url: string }[] }
    expect(assets.assets.map((a) => a.id)).toContain(status.assetIds?.[0])
    expect(assets.assets[0]?.url).toContain(`/api/workspaces/${WS}/assets/`)
  })

  test('create_image_job without a configured provider surfaces a tool error', async () => {
    await expect(
      callTool('create_image_job', { prompt: 'x', targetAssetType: 'location_image', provider: 'nope' }),
    ).rejects.toThrow(/provider/i)
  })

  test('preferences set/get round-trip with prefix filter', async () => {
    await callTool('set_preference', { key: 'production.aspectRatio', value: '16:9' })
    await callTool('set_preference', { key: 'production.style', value: '学院派' })
    await callTool('set_preference', { key: 'other.key', value: 1 })
    const out = (await callTool('get_preferences', { prefix: 'production.' })) as { preferences: Record<string, unknown> | { key: string; value: unknown }[] }
    const entries = Array.isArray(out.preferences)
      ? out.preferences.map((p) => [p.key, p.value])
      : Object.entries(out.preferences)
    expect(Object.fromEntries(entries)).toEqual({ 'production.aspectRatio': '16:9', 'production.style': '学院派' })
  })
})
