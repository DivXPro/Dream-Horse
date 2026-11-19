import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { CHARACTER_COLOR_PRESETS } from '@dreamloom/script-core'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { storeAsset } from '../src/storage/assets.js'
import { buildAgentTools } from '../src/agent/tools/registry.js'
import type { AgentToolContext } from '../src/agent/tools/registry.js'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
import { unusedDb } from './fixtures/unused-db.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

// 集成测试:工具经真实 buildServer + inject AgentApi 落库;ctx.db 置为
// 访问即抛错的守卫,从测试侧坐实「工具不直写库」。
const WS = 'dreamloom'
let app: FastifyInstance
let ctx: AgentToolContext
let tmp: string

async function callTool(name: string, input: unknown) {
  const tools = buildAgentTools(ctx)
  const tool = tools[name]
  if (!tool?.execute) throw new Error(`tool ${name} has no execute`)
  // ai v7: ToolExecutionOptions carries a required `context` field.
  return tool.execute(input as never, { toolCallId: 't', messages: [], context: {} })
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-tools-'))
  app = await buildServer({
    dbPath: join(tmp, 'app.db'),
    assetStorage: createLocalObjectStorage(join(tmp, 'assets')),
  })
  await registerTestDramas(app, [WS])
  ctx = {
    dramaId: WS,
    db: unusedDb,
    storage: app.storage,
    imageGen: { providers: new Map() },
    videoGen: { providers: new Map() },
    agentApi: createInjectAgentApi(app, WS),
    locale: 'zh-CN',
  }
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

describe('entity tools', () => {
  test('upsert_character creates then updates; list/get reflect it', async () => {
    const created = (await callTool('upsert_character', { name: '老周', occupation: '守夜人' })) as { character: { id: string; name: string } }
    expect(created.character.name).toBe('老周')
    const updated = (await callTool('upsert_character', { id: created.character.id, name: '老周', bio: '码头守夜人' })) as { character: { bio?: string } }
    expect(updated.character.bio).toBe('码头守夜人')
    const list = (await callTool('list_characters', {})) as { characters: { id: string }[] }
    expect(list.characters.map((c) => c.id)).toContain(created.character.id)
    const got = (await callTool('get_character', { id: created.character.id })) as { character: { name: string } | null }
    expect(got.character?.name).toBe('老周')
  })

  test('upsert_character writes, preserves, and clears look.stylingNote without losing look images', async () => {
    const stored = await storeAsset(
      { db: app.db, storage: app.storage },
      { dramaId: WS, type: 'character_styling', buffer: Buffer.from('look'), mimeType: 'image/png' },
    )
    const created = (await callTool('upsert_character', {
      name: '林晓',
      appearance: '鹅蛋脸,杏眼,黑色长发',
      look: { stylingNote: '青色长衫,袖口绣云纹' },
    })) as { character: { id: string; look?: { stylingNote?: string } } }
    expect(created.character.look?.stylingNote).toBe('青色长衫,袖口绣云纹')
    expect(created.character).not.toHaveProperty('stylingNote')

    const image = await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/characters/${created.character.id}/looks/look_default_${created.character.id}`,
      payload: {
        name: '默认造型', stylingNote: '青色长衫,袖口绣云纹', isDefault: true,
        assets: [{ assetId: stored.assetId, role: 'reference', sortOrder: 0 }],
      },
    })
    expect(image.statusCode).toBe(200)

    const updated = (await callTool('upsert_character', {
      id: created.character.id,
      name: '林晓',
      bio: '药铺掌柜',
    })) as { character: { bio?: string; look?: { stylingNote?: string; assets: { assetId: string }[] } } }
    expect(updated.character.bio).toBe('药铺掌柜')
    expect(updated.character.look?.stylingNote).toBe('青色长衫,袖口绣云纹')
    expect(updated.character.look?.assets[0]?.assetId).toBe(stored.assetId)

    const restyled = (await callTool('upsert_character', {
      id: created.character.id,
      name: '林晓',
      look: { stylingNote: '青色长衫,袖口绣云纹,腰悬玉佩' },
    })) as { character: { look?: { stylingNote?: string } } }
    expect(restyled.character.look?.stylingNote).toBe('青色长衫,袖口绣云纹,腰悬玉佩')

    const cleared = (await callTool('upsert_character', {
      id: created.character.id,
      name: '林晓',
      look: { stylingNote: '   ' },
    })) as { character: { look?: { stylingNote?: string; assets: { assetId: string }[] } } }
    expect(cleared.character.look?.stylingNote).toBeUndefined()
    expect(cleared.character.look?.assets[0]?.assetId).toBe(stored.assetId)

    const got = (await callTool('get_character', { id: created.character.id })) as {
      character: { look?: { stylingNote?: string } } | null
    }
    expect(got.character?.look?.stylingNote).toBeUndefined()
    expect(got.character).not.toHaveProperty('stylingNote')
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

  test('delete_character removes the row; deleting a missing id reports deleted:false', async () => {
    const created = (await callTool('upsert_character', { name: '临时' })) as { character: { id: string } }
    const gone = (await callTool('delete_character', { id: created.character.id })) as { deleted: boolean }
    expect(gone.deleted).toBe(true)
    const list = (await callTool('list_characters', {})) as { characters: { id: string }[] }
    expect(list.characters.map((c) => c.id)).not.toContain(created.character.id)
    const again = (await callTool('delete_character', { id: created.character.id })) as { deleted: boolean }
    expect(again.deleted).toBe(false)
  })

  test('sets round-trip', async () => {
    const created = (await callTool('upsert_set', { name: '旧货码头', description: '废弃渔港', groupName: '外景' })) as {
      set: { id: string }
    }
    const list = (await callTool('list_sets', {})) as { sets: { id: string; name: string }[] }
    expect(list.sets.map((l) => l.id)).toContain(created.set.id)
    const gone = (await callTool('delete_set', { id: created.set.id })) as { deleted: boolean }
    expect(gone.deleted).toBe(true)
  })

  test('upsert_set preserves the multi-view asset on update', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/sets/loc_agent_multi`,
      payload: {
        id: 'loc_agent_multi',
        name: '旧名字',
        multiViewAssetId: 'asset_agent_multi',
        createdAt: 1,
      },
    })
    expect(put.statusCode).toBe(204)
    const updated = (await callTool('upsert_set', { id: 'loc_agent_multi', name: '新名字' })) as {
      set: { multiViewAssetId?: string }
    }
    expect(updated.set.multiViewAssetId).toBe('asset_agent_multi')
  })

  test('props round-trip and partial update preserves category and image', async () => {
    const created = (await callTool('upsert_prop', {
      name: '青铜罗经', category: '航海器物', description: '指针微微颤动',
    })) as { prop: { id: string; name: string } }
    expect(created.prop.name).toBe('青铜罗经')

    const withImage = await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/props/${created.prop.id}`,
      payload: {
        id: created.prop.id,
        name: '青铜罗经',
        category: '航海器物',
        description: '指针微微颤动',
        imageAssetId: 'asset_agent_prop',
        createdAt: 1,
      },
    })
    expect(withImage.statusCode).toBe(204)

    const updated = (await callTool('upsert_prop', {
      id: created.prop.id, description: '靠近遗迹时逆向旋转',
    })) as { prop: { name: string; category?: string; description?: string; imageAssetId?: string } }
    expect(updated.prop).toMatchObject({
      name: '青铜罗经',
      category: '航海器物',
      description: '靠近遗迹时逆向旋转',
      imageAssetId: 'asset_agent_prop',
    })

    const got = (await callTool('get_prop', { id: created.prop.id })) as { prop: { name: string } | null }
    expect(got.prop?.name).toBe('青铜罗经')
    const list = (await callTool('list_props', {})) as { props: { id: string }[] }
    expect(list.props.map((item) => item.id)).toContain(created.prop.id)

    expect(((await callTool('delete_prop', { id: created.prop.id })) as { deleted: boolean }).deleted).toBe(true)
    expect(((await callTool('delete_prop', { id: created.prop.id })) as { deleted: boolean }).deleted).toBe(false)
  })

  test('upsert_prop requires a non-empty name when creating', async () => {
    await expect(callTool('upsert_prop', { description: '缺少名称' })).rejects.toThrow()
    await expect(callTool('upsert_prop', { name: '  ' })).rejects.toThrow()
  })

  test('worldbuilding settings round-trip and partial update preserves content', async () => {
    const created = (await callTool('upsert_worldbuilding_setting', {
      name: '力量体系', content: '共鸣术', sortOrder: 0,
    })) as { worldbuildingSetting: { id: string; name: string; content: string } }
    expect(created.worldbuildingSetting.name).toBe('力量体系')

    const updated = (await callTool('upsert_worldbuilding_setting', {
      id: created.worldbuildingSetting.id, sortOrder: 3,
    })) as { worldbuildingSetting: { name: string; content: string; sortOrder: number } }
    expect(updated.worldbuildingSetting.name).toBe('力量体系')
    expect(updated.worldbuildingSetting.content).toBe('共鸣术')
    expect(updated.worldbuildingSetting.sortOrder).toBe(3)

    const contentUpdated = (await callTool('upsert_worldbuilding_setting', {
      id: created.worldbuildingSetting.id, content: '灵能共鸣',
    })) as { worldbuildingSetting: { name: string; content: string; sortOrder: number } }
    expect(contentUpdated.worldbuildingSetting).toMatchObject({
      name: '力量体系', content: '灵能共鸣', sortOrder: 3,
    })

    const got = (await callTool('get_worldbuilding_setting', { id: created.worldbuildingSetting.id })) as {
      worldbuildingSetting: { name: string } | null
    }
    expect(got.worldbuildingSetting?.name).toBe('力量体系')
    const list = (await callTool('list_worldbuilding_settings', {})) as { worldbuildingSettings: { id: string }[] }
    expect(list.worldbuildingSettings.map((item) => item.id)).toContain(created.worldbuildingSetting.id)

    expect(((await callTool('delete_worldbuilding_setting', { id: created.worldbuildingSetting.id })) as { deleted: boolean }).deleted).toBe(true)
    expect(((await callTool('delete_worldbuilding_setting', { id: created.worldbuildingSetting.id })) as { deleted: boolean }).deleted).toBe(false)
  })

  test('upsert_worldbuilding_setting still requires a non-empty name when creating', async () => {
    await expect(callTool('upsert_worldbuilding_setting', { content: '缺少名称' })).rejects.toThrow()
    await expect(callTool('upsert_worldbuilding_setting', { name: '  ' })).rejects.toThrow()
  })
})
