import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { CHARACTER_COLOR_PRESETS } from '@dreamloom/script-core'
import { createDb } from '../src/db/index.js'
import type { Db } from '../src/db/index.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { ObjectStorage } from '../src/storage/types.js'
import { buildAgentTools } from '../src/agent/tools/registry.js'
import type { AgentToolContext } from '../src/agent/tools/registry.js'
import { unusedAgentApi } from './fixtures/unused-agent-api.js'

const WS = 'workspace_dreamloom'
const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
let db: Db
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
  tmp = mkdtempSync(join(tmpdir(), 'pi-tools-'))
  db = createDb(join(tmp, 'app.db'), migrationsFolder)
  const storage: ObjectStorage = createLocalObjectStorage(join(tmp, 'assets'))
  ctx = { workspaceId: WS, db, storage, imageGen: { providers: new Map() }, videoGen: { providers: new Map() }, agentApi: unusedAgentApi }
})
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

describe('entity tools', () => {
  test('upsert_character creates then updates; list/get reflect it', async () => {
    const created = (await callTool('upsert_character', { name: '老周', occupation: '守夜人' })) as { character: { id: string; name: string } }
    expect(created.character.name).toBe('老周')
    const updated = (await callTool('upsert_character', { id: created.character.id, name: '老周', bio: '码头守夜人' })) as { character: { bio?: string } }
    expect(updated.character.bio).toBe('码头守夜人')
    const list = (await callTool('list_characters', {})) as { characters: unknown[] }
    expect(list.characters).toHaveLength(1)
    const got = (await callTool('get_character', { id: created.character.id })) as { character: { name: string } | null }
    expect(got.character?.name).toBe('老周')
  })

  test('upsert_character auto-assigns a valid preset color when omitted, keeps it on update', async () => {
    const presetNames = new Set<string>(CHARACTER_COLOR_PRESETS.map((p) => p.name))
    const a = (await callTool('upsert_character', { name: '色甲' })) as { character: { id: string; color: string } }
    const b = (await callTool('upsert_character', { name: '色乙' })) as { character: { color: string } }
    expect(presetNames.has(a.character.color)).toBe(true)
    expect(presetNames.has(b.character.color)).toBe(true)
    // 显式传预设色名直接生效
    const c = (await callTool('upsert_character', { name: '色丙', color: 'azure' })) as { character: { color: string } }
    expect(c.character.color).toBe('azure')
    // 更新不带 color 时保留原色
    const a2 = (await callTool('upsert_character', { id: a.character.id, name: '色甲', bio: '守夜人' })) as { character: { color: string } }
    expect(a2.character.color).toBe(a.character.color)
  })

  test('upsert_character rejects invalid input', async () => {
    await expect(callTool('upsert_character', { name: '' })).rejects.toThrow()
  })

  test('delete_character removes the row', async () => {
    const created = (await callTool('upsert_character', { name: '临时' })) as { character: { id: string } }
    await callTool('delete_character', { id: created.character.id })
    const list = (await callTool('list_characters', {})) as { characters: { id: string }[] }
    expect(list.characters.map((c) => c.id)).not.toContain(created.character.id)
  })

  test('locations round-trip', async () => {
    await callTool('upsert_location', { name: '旧货码头', description: '废弃渔港', groupName: '外景' })
    const list = (await callTool('list_locations', {})) as { locations: { name: string }[] }
    expect(list.locations.map((l) => l.name)).toContain('旧货码头')
  })
})
