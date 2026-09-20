import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDb } from '../src/db/index.js'
import { characters, locations } from '../src/db/schema.js'
import { createEventBus } from '../src/realtime/event-bus.js'
import type { EventBus } from '../src/realtime/event-bus.js'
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
      modes: ['text_to_image', 'image_to_image'],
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
let bus: EventBus
let publishedKinds: string[][]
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
  bus = createEventBus()
  publishedKinds = []
  bus.subscribe(WS, (event) => publishedKinds.push(event.kinds))
  ctx = {
    workspaceId: WS,
    db: createDb(join(tmp, 'app.db'), migrationsFolder),
    storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: { providers: new Map([['fake', fakeImageProvider()]]), defaultProvider: 'fake' },
    videoGen: { providers: new Map() },
    events: bus,
    agentApi: unusedAgentApi,
  }
})
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const insertCharacter = (id: string) =>
  ctx.db.insert(characters).values({ id, workspaceId: WS, name: '阿黎', color: 'slate', createdAt: 1, updatedAt: 1 })
const insertLocation = (id: string) =>
  ctx.db.insert(locations).values({ id, workspaceId: WS, name: '旧货码头', createdAt: 1, updatedAt: 1 })

describe('generation / assets / preferences tools', () => {
  test('list_image_providers advertises capabilities', async () => {
    const out = (await callTool('list_image_providers', {})) as { providers: { id: string }[]; defaultProvider: string }
    expect(out.providers.map((p) => p.id)).toEqual(['fake'])
    expect(out.defaultProvider).toBe('fake')
  })

  test('raw create_image_job is no longer exposed to the agent', () => {
    const tools = buildAgentTools(ctx)
    expect(tools['create_image_job']).toBeUndefined()
  })

  test('generate_character_image(avatar) fills avatarAssetId on completion and broadcasts', async () => {
    await insertCharacter('character_gen_1')
    const out = (await callTool('generate_character_image', {
      characterId: 'character_gen_1',
      slot: 'avatar',
      prompt: '码头边的少女,晨雾',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('succeeded')
    expect(out.applied).toBe(true)

    const row = (await ctx.db.select().from(characters).where(eq(characters.id, 'character_gen_1')))[0]
    expect(row?.avatarAssetId).toMatch(/^asset_/)
    expect(publishedKinds).toContainEqual(['characters'])
  })

  test('generate_character_image(styling) uses the avatar as reference and fills stylingAssetId', async () => {
    // character_gen_1 got its avatar from the previous test.
    const out = (await callTool('generate_character_image', {
      characterId: 'character_gen_1',
      slot: 'styling',
      prompt: '三视图定妆照,纯色背景',
    })) as { status: string; applied: boolean }
    expect(out.status).toBe('succeeded')
    expect(out.applied).toBe(true)
    const row = (await ctx.db.select().from(characters).where(eq(characters.id, 'character_gen_1')))[0]
    expect(row?.stylingAssetId).toMatch(/^asset_/)
  })

  test('generate_character_image(styling) without an avatar is rejected', async () => {
    await insertCharacter('character_gen_2')
    await expect(
      callTool('generate_character_image', { characterId: 'character_gen_2', slot: 'styling', prompt: 'x' }),
    ).rejects.toThrow(/形象图/)
  })

  test('generate_character_image with an unknown character is rejected', async () => {
    await expect(
      callTool('generate_character_image', { characterId: 'character_nope', slot: 'avatar', prompt: 'x' }),
    ).rejects.toThrow(/not found/)
  })

  test('generate_location_image fills imageAssetId; get_job_status reads the job; list_assets sees the result', async () => {
    await insertLocation('location_gen_1')
    const out = (await callTool('generate_location_image', {
      locationId: 'location_gen_1',
      prompt: '码头夜景,雾中孤灯',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('succeeded')
    expect(out.applied).toBe(true)

    const row = (await ctx.db.select().from(locations).where(eq(locations.id, 'location_gen_1')))[0]
    expect(row?.imageAssetId).toMatch(/^asset_/)
    expect(publishedKinds).toContainEqual(['locations'])

    const status = (await callTool('get_job_status', { kind: 'image', jobId: out.jobId })) as { status: string; assetIds: string[] | null }
    expect(status.status).toBe('succeeded')
    expect(status.assetIds?.[0]).toBe(row?.imageAssetId)
    const assets = (await callTool('list_assets', { type: 'location_image' })) as { assets: { id: string; url: string }[] }
    expect(assets.assets.map((a) => a.id)).toContain(row?.imageAssetId)
  })

  test('generate_location_image without a configured provider surfaces a tool error', async () => {
    await insertLocation('location_gen_2')
    await expect(
      callTool('generate_location_image', { locationId: 'location_gen_2', prompt: 'x', provider: 'nope' }),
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
