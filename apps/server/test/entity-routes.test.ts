import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import {
  assets,
  characterLookAssets,
  characterLooks,
  characters,
  entityImageVersions,
  worldbuildingSettings,
} from '../src/db/schema.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

let app: FastifyInstance
let assetsDir: string
let storage: ReturnType<typeof createLocalObjectStorage>
beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-'))
  storage = createLocalObjectStorage(assetsDir)
  app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
  await registerTestDramas(app, ['w1', 'w-iso', 'w-other', 'w-pk', 'w-reap', 'w-styling', 'w-set-stage'])
})
afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

const character = {
  id: 'char_1',
  name: '陈默',
  color: 'slate',
  bio: '沉默的侦探',
  appearance: '瘦高，总穿一件旧风衣',
  age: 35,
  gender: 'male',
  occupation: '私家侦探',
  avatarAssetId: 'asset_1',
  createdAt: 1000,
}

const set = {
  id: 'loc_1',
  name: '旧码头',
  description: '废弃的货运码头',
  groupName: '城市',
  imageAssetId: 'asset_2',
  topViewAssetId: 'asset_top_view',
  multiViewAssetId: 'asset_multi_view',
  createdAt: 2000,
}

test('set stage bindings are drama-scoped and survive ordinary set edits', async () => {
  const root = '/api/dramas/w-set-stage'
  const setBody = { ...set, id: 'loc_stage_binding' }
  const setUrl = `${root}/sets/${setBody.id}`
  const createStage = async (dramaRoot: string, name: string) => {
    const created = await app.inject({ method: 'POST', url: `${dramaRoot}/scenes3d`, payload: { name } })
    expect(created.statusCode).toBe(201)
    return created.json().scene.id as string
  }
  const readSet = async () => (await app.inject({ method: 'GET', url: `${root}/sets` }))
    .json().sets.find((entry: { id: string }) => entry.id === setBody.id)
  const bind = (sceneId: string | null) => app.inject({ method: 'PUT', url: `${setUrl}/stage`, payload: { sceneId } })

  expect((await app.inject({ method: 'PUT', url: setUrl, payload: setBody })).statusCode).toBe(204)
  const sceneId = await createStage(root, '码头摄影棚')
  const foreignId = await createStage('/api/dramas/w-other', '别的剧目的摄影棚')
  expect((await bind(sceneId)).statusCode).toBe(204)
  expect((await bind(foreignId)).statusCode).toBe(404)
  expect((await app.inject({ method: 'PUT', url: setUrl, payload: { ...setBody, name: '码头改名' } })).statusCode).toBe(204)
  expect(await readSet()).toEqual({ ...setBody, name: '码头改名', stageSceneId: sceneId })

  expect((await bind(null)).statusCode).toBe(204)
  expect(await readSet()).not.toHaveProperty('stageSceneId')
  expect((await app.inject({ method: 'GET', url: `${root}/scenes3d/${sceneId}` })).statusCode).toBe(200)

  expect((await bind(sceneId)).statusCode).toBe(204)
  expect((await app.inject({ method: 'DELETE', url: `${root}/scenes3d/${sceneId}` })).statusCode).toBe(204)
  expect(await readSet()).toEqual({ ...setBody, name: '码头改名' })
})

const worldbuildingSetting = {
  id: 'world_1',
  name: '时代背景',
  content: '架空的九十年代',
  sortOrder: 0,
  createdAt: 1000,
}

const prop = {
  id: 'prop_1',
  name: '旧怀表',
  category: '随身物品',
  description: '停在十一点',
  imageAssetId: 'asset_prop',
  createdAt: 5000,
}

test('worldbuilding settings round-trip, stable ordering and strict validation', async () => {
  expect((await app.inject({
    method: 'PUT', url: '/api/dramas/w1/worldbuilding-settings/world_2',
    payload: { ...worldbuildingSetting, id: 'world_2', name: '社会制度', sortOrder: 1 },
  })).statusCode).toBe(204)
  expect((await app.inject({
    method: 'PUT', url: '/api/dramas/w1/worldbuilding-settings/world_1', payload: worldbuildingSetting,
  })).statusCode).toBe(204)
  expect((await app.inject({
    method: 'PUT', url: '/api/dramas/w1/worldbuilding-settings/world_1',
    payload: { ...worldbuildingSetting, content: '修改后' },
  })).statusCode).toBe(204)

  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/worldbuilding-settings' })
  expect(res.statusCode).toBe(200)
  expect(res.json().worldbuildingSettings.map((s: { id: string }) => s.id)).toEqual(['world_1', 'world_2'])
  expect(res.json().worldbuildingSettings[0].content).toBe('修改后')

  const bad = await app.inject({
    method: 'PUT', url: '/api/dramas/w1/worldbuilding-settings/world_bad',
    payload: { ...worldbuildingSetting, id: 'world_bad', bogus: true },
  })
  expect(bad.statusCode).toBe(400)
  expect(bad.json().error.code).toBe('INVALID_BODY')

  expect((await app.inject({
    method: 'DELETE', url: '/api/dramas/w1/worldbuilding-settings/world_2',
  })).statusCode).toBe(204)
})

test('worldbuilding settings with identical sort keys use id as the deterministic tiebreaker', async () => {
  for (const id of ['world_tie_b', 'world_tie_a']) {
    expect((await app.inject({
      method: 'PUT', url: `/api/dramas/w-pk/worldbuilding-settings/${id}`,
      payload: { ...worldbuildingSetting, id, sortOrder: 7, createdAt: 7000 },
    })).statusCode).toBe(204)
  }
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w-pk/worldbuilding-settings' })
  expect(res.statusCode).toBe(200)
  expect(res.json().worldbuildingSettings.map((s: { id: string }) => s.id)).toEqual(['world_tie_a', 'world_tie_b'])
})

test('worldbuilding setting id cannot be taken over from another drama', async () => {
  await app.inject({ method: 'PUT', url: '/api/dramas/w-iso/worldbuilding-settings/world_shared', payload: { ...worldbuildingSetting, id: 'world_shared' } })
  const other = await app.inject({
    method: 'PUT', url: '/api/dramas/w-other/worldbuilding-settings/world_shared',
    payload: { ...worldbuildingSetting, id: 'world_shared', content: '越权修改' },
  })
  expect(other.statusCode).toBe(404)
  const original = await app.inject({ method: 'GET', url: '/api/dramas/w-iso/worldbuilding-settings' })
  expect(original.json().worldbuildingSettings[0].content).toBe('架空的九十年代')
  const otherList = await app.inject({ method: 'GET', url: '/api/dramas/w-other/worldbuilding-settings' })
  expect(otherList.json()).toEqual({ worldbuildingSettings: [] })
})

test('worldbuilding setting upsert rejects a cross-drama conflict immediately before insert', async () => {
  const id = 'world_conflict_before_insert'
  const db = app.db as any
  const originalInsert = db.insert
  const published: string[][] = []
  const unsubscribe = app.events.subscribe('w-other', (event) => published.push(event.kinds))
  db.insert = (table: unknown) => {
    const builder = originalInsert.call(db, table)
    if (table !== worldbuildingSettings) return builder
    const originalValues = builder.values.bind(builder)
    builder.values = (values: Record<string, unknown>) => {
      const query = originalValues(values)
      if (values.id !== id) return query
      const originalThen = query.then.bind(query)
      query.then = (...args: any[]) => originalInsert.call(db, worldbuildingSettings)
        .values({ ...worldbuildingSetting, id, dramaId: 'w-iso', content: '原工作区', updatedAt: 1 })
        .onConflictDoNothing()
        .then(() => originalThen(...args))
      return query
    }
    return builder
  }

  try {
    const other = await app.inject({
      method: 'PUT', url: `/api/dramas/w-other/worldbuilding-settings/${id}`,
      payload: { ...worldbuildingSetting, id, content: '并发越权修改' },
    })
    expect(other.statusCode).toBe(404)
    const original = await app.inject({ method: 'GET', url: '/api/dramas/w-iso/worldbuilding-settings' })
    expect(original.json().worldbuildingSettings.find((s: { id: string }) => s.id === id).content).toBe('原工作区')
    const otherList = await app.inject({ method: 'GET', url: '/api/dramas/w-other/worldbuilding-settings' })
    expect(otherList.json().worldbuildingSettings).toEqual([])
    expect(published).toEqual([])
  } finally {
    unsubscribe()
    db.insert = originalInsert
  }
})

test('prop routes round-trip and reject unknown keys', async () => {
  expect((await app.inject({ method: 'PUT', url: '/api/dramas/w1/props/prop_1', payload: prop })).statusCode).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/props' })
  expect(res.json()).toEqual({ props: [prop] })
  const bad = await app.inject({ method: 'PUT', url: '/api/dramas/w1/props/prop_bad', payload: { ...prop, id: 'prop_bad', bogus: true } })
  expect(bad.statusCode).toBe(400)
  expect(bad.json().error.code).toBe('INVALID_BODY')
  const events: string[][] = []
  const unsubscribe = app.events.subscribe('w1', (event) => events.push(event.kinds))
  await app.inject({ method: 'DELETE', url: '/api/dramas/w1/props/prop_1' })
  unsubscribe()
  expect(events).toContainEqual(['props'])
  expect((await app.inject({ method: 'GET', url: '/api/dramas/w1/props' })).json()).toEqual({ props: [] })
})

test('props are listed in createdAt order', async () => {
  await app.inject({ method: 'PUT', url: '/api/dramas/w1/props/prop_b', payload: { ...prop, id: 'prop_b', createdAt: 6000 } })
  await app.inject({ method: 'PUT', url: '/api/dramas/w1/props/prop_a', payload: { ...prop, id: 'prop_a', createdAt: 5001 } })
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/props' })
  expect(res.json().props.map((p: { id: string }) => p.id)).toEqual(['prop_a', 'prop_b'])
  await app.inject({ method: 'DELETE', url: '/api/dramas/w1/props/prop_a' })
  await app.inject({ method: 'DELETE', url: '/api/dramas/w1/props/prop_b' })
})

test('prop id cannot be taken over from another drama', async () => {
  // 与 worldbuilding-settings 相同的 setWhere upsert:跨工作区同 id 冲突必须 404,
  // 且不能改写原工作区的行。
  const isoPut = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-iso/props/prop_shared',
    payload: { ...prop, id: 'prop_shared', description: '原工作区' },
  })
  expect(isoPut.statusCode).toBe(204)
  const other = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-other/props/prop_shared',
    payload: { ...prop, id: 'prop_shared', description: '越权修改' },
  })
  expect(other.statusCode).toBe(404)
  const original = await app.inject({ method: 'GET', url: '/api/dramas/w-iso/props' })
  expect(original.json().props.find((p: { id: string }) => p.id === 'prop_shared').description).toBe('原工作区')
  const otherList = await app.inject({ method: 'GET', url: '/api/dramas/w-other/props' })
  expect(otherList.json()).toEqual({ props: [] })
})

test('character round-trip via HTTP', async () => {
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/dramas/w1/characters/char_1',
        payload: character,
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/characters' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ characters: [{
    ...character,
    look: { id: 'look_default_char_1', name: '默认造型', isDefault: true, assets: [] },
  }] })
})

test('character default look round-trips via HTTP without retired aliases', async () => {
  // 独立 drama,避免影响其他用例对 characters 列表的断言。
  const withStyling = {
    ...character,
    id: 'char_styling',
    look: {
      id: 'look_default_char_styling', name: '默认造型', stylingNote: '旧风衣、圆顶礼帽、皮质手套', isDefault: true,
      assets: [{ assetId: 'asset_styling_1', role: 'reference', sortOrder: 0 }],
    },
  }
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/dramas/w-styling/characters/char_styling',
        payload: withStyling,
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w-styling/characters' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ characters: [withStyling] })
})

test('character list embeds the default look', async () => {
  await app.db.insert(characters).values({
    id: 'char_look_styling',
    dramaId: 'w-styling',
    name: '默认造型角色',
    color: 'slate',
    createdAt: 20,
    updatedAt: 20,
  })
  await app.db.insert(characterLooks).values({
    id: 'look_default_char_look_styling',
    dramaId: 'w-styling',
    characterId: 'char_look_styling',
    name: '默认造型',
    stylingNote: '黑色风衣',
    isDefault: true,
    createdAt: 20,
    updatedAt: 20,
  })
  await app.db.insert(characterLookAssets).values({
    id: 'lookasset_ref_char_look_styling',
    dramaId: 'w-styling',
    lookId: 'look_default_char_look_styling',
    assetId: 'asset_look_styling',
    role: 'reference',
    sortOrder: 0,
    createdAt: 20,
  })

  const res = await app.inject({ method: 'GET', url: '/api/dramas/w-styling/characters' })
  const dto = res.json().characters.find((item: { id: string }) => item.id === 'char_look_styling')
  expect(dto.look).toMatchObject({
    stylingNote: '黑色风衣',
    assets: [{ assetId: 'asset_look_styling', role: 'reference' }],
  })
  expect(dto).not.toHaveProperty('stylingAssetId')
  expect(dto).not.toHaveProperty('stylingNote')
})

test('character looks keep one default and nested look saves update the current default', async () => {
  for (const id of ['look_asset_a', 'look_asset_b', 'look_asset_c']) {
    await seedAsset(id, 'character_styling', 'w-styling')
  }
  const base = { id: 'char_looks', name: '林晚', color: 'slate', createdAt: 10 }
  expect((await putCharacter('w-styling', {
    ...base,
    look: {
      id: 'look_default_char_looks', name: '默认造型', stylingNote: '初始造型', isDefault: true,
      assets: [{ assetId: 'look_asset_a', role: 'reference', sortOrder: 0 }],
    },
  })).statusCode).toBe(204)

  let looks = (await app.inject({
    method: 'GET',
    url: '/api/dramas/w-styling/characters/char_looks/looks',
  })).json().looks as { id: string; isDefault: boolean; assets: { assetId: string }[] }[]
  expect(looks).toHaveLength(1)
  expect(looks[0]).toMatchObject({
    id: 'look_default_char_looks',
    isDefault: true,
    assets: [{ assetId: 'look_asset_a' }],
  })

  const alt = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-styling/characters/char_looks/looks/look_alt',
    payload: {
      name: '雨夜造型',
      stylingNote: '湿发风衣',
      isDefault: true,
      assets: [{ assetId: 'look_asset_b', role: 'reference', sortOrder: 0 }],
    },
  })
  expect(alt.statusCode).toBe(200)
  looks = (await app.inject({
    method: 'GET',
    url: '/api/dramas/w-styling/characters/char_looks/looks',
  })).json().looks
  expect(looks.filter((look) => look.isDefault)).toHaveLength(1)
  expect(looks.find((look) => look.isDefault)?.id).toBe('look_alt')

  // Saving the nested look must update the current default look,
  // not create a second default or fail the partial unique index.
  expect((await putCharacter('w-styling', {
    ...base,
    look: {
      id: 'look_alt', name: '雨夜造型', stylingNote: '最终造型', isDefault: true,
      assets: [{ assetId: 'look_asset_c', role: 'reference', sortOrder: 0 }],
    },
  })).statusCode).toBe(204)
  looks = (await app.inject({
    method: 'GET',
    url: '/api/dramas/w-styling/characters/char_looks/looks',
  })).json().looks
  expect(looks.filter((look) => look.isDefault)).toHaveLength(1)
  expect(looks.find((look) => look.isDefault)).toMatchObject({
    id: 'look_alt',
    stylingNote: '最终造型',
  })
  expect(looks.find((look) => look.isDefault)?.assets.map((asset) => asset.assetId)).toEqual(['look_asset_c'])
  expect(looks.find((look) => look.id === 'look_default_char_looks')?.assets.map((asset) => asset.assetId)).toEqual(['look_asset_a'])
  expect(new Set((await app.db.select().from(entityImageVersions).where(eq(entityImageVersions.entityId, base.id)))
    .map((version) => version.assetId))).toEqual(new Set(['look_asset_a', 'look_asset_b', 'look_asset_c']))
})

test('PUT /characters/:id upserts (overwrites existing row)', async () => {
  const put = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w1/characters/char_1',
    payload: { ...character, name: '陈默（化名）', createdAt: 1001 },
  })
  expect(put.statusCode).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/characters' })
  expect(res.json().characters).toHaveLength(1)
  expect(res.json().characters[0].name).toBe('陈默（化名）')
  expect(res.json().characters[0].createdAt).toBe(1001)
})

test('DELETE /characters/:id removes the character', async () => {
  const del = await app.inject({
    method: 'DELETE',
    url: '/api/dramas/w1/characters/char_1',
  })
  expect(del.statusCode).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/characters' })
  expect(res.json()).toEqual({ characters: [] })
})

test('PUT /characters/:id without color returns 400 INVALID_BODY', async () => {
  const { color: _color, ...noColor } = character
  const res = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w1/characters/char_bad',
    payload: noColor,
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('INVALID_BODY')
})

test('set round-trip via HTTP', async () => {
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/dramas/w1/sets/loc_1',
        payload: set,
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/sets' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ sets: [set] })
})

test('PUT /sets/:id with unknown key returns 400 INVALID_BODY (strict schema)', async () => {
  const res = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w1/sets/loc_bad',
    payload: { ...set, id: 'loc_bad', bogus: 1 },
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('INVALID_BODY')
})

test('DELETE /sets/:id removes the set', async () => {
  const del = await app.inject({
    method: 'DELETE',
    url: '/api/dramas/w1/sets/loc_1',
  })
  expect(del.statusCode).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/sets' })
  expect(res.json()).toEqual({ sets: [] })
})

test('character relation round-trip via HTTP', async () => {
  const relation = {
    id: 'rel_1',
    fromId: 'char_1',
    toId: 'char_2',
    label: '师徒',
    createdAt: 3000,
  }
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/dramas/w1/characters/relations/rel_1',
        payload: relation,
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({
    method: 'GET',
    url: '/api/dramas/w1/characters/relations',
  })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ relations: [relation] })

  const del = await app.inject({
    method: 'DELETE',
    url: '/api/dramas/w1/characters/relations/rel_1',
  })
  expect(del.statusCode).toBe(204)
  const after = await app.inject({
    method: 'GET',
    url: '/api/dramas/w1/characters/relations',
  })
  expect(after.json()).toEqual({ relations: [] })
})

test('PUT /characters/relations/:id with invalid body returns 400 INVALID_BODY', async () => {
  const res = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w1/characters/relations/rel_bad',
    payload: { id: 'rel_bad', fromId: 'a' },
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('INVALID_BODY')
})

test('PUT /characters/relations/:id keeps the path id on upsert conflict (body id ignored)', async () => {
  const body = { id: 'rel_body', fromId: 'a', toId: 'b', label: 'x', createdAt: 1 }
  const put = () =>
    app.inject({
      method: 'PUT',
      url: '/api/dramas/w-pk/characters/relations/rel_path',
      payload: body,
    })
  expect((await put()).statusCode).toBe(204)
  expect((await put()).statusCode).toBe(204) // conflict path: must not rewrite the PK
  const res = await app.inject({
    method: 'GET',
    url: '/api/dramas/w-pk/characters/relations',
  })
  expect(res.json()).toEqual({ relations: [{ ...body, id: 'rel_path' }] })
})

test('set relation round-trip via HTTP', async () => {
  const relation = {
    id: 'rel_2',
    fromId: 'loc_1',
    toId: 'loc_2',
    label: '毗邻',
    createdAt: 4000,
  }
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/dramas/w1/sets/relations/rel_2',
        payload: relation,
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({
    method: 'GET',
    url: '/api/dramas/w1/sets/relations',
  })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ relations: [relation] })

  const del = await app.inject({
    method: 'DELETE',
    url: '/api/dramas/w1/sets/relations/rel_2',
  })
  expect(del.statusCode).toBe(204)
})

test('entities are isolated per drama', async () => {
  await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-iso/characters/char_iso',
    payload: { ...character, id: 'char_iso' },
  })
  await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-iso/characters/relations/rel_iso',
    payload: { id: 'rel_iso', fromId: 'a', toId: 'b', label: 'x', createdAt: 1 },
  })
  const chars = await app.inject({ method: 'GET', url: '/api/dramas/w-other/characters' })
  expect(chars.json()).toEqual({ characters: [] })
  const rels = await app.inject({
    method: 'GET',
    url: '/api/dramas/w-other/characters/relations',
  })
  expect(rels.json()).toEqual({ relations: [] })
  const locs = await app.inject({ method: 'GET', url: '/api/dramas/w-other/sets' })
  expect(locs.json()).toEqual({ sets: [] })
})

// ─── orphan asset reaping ────────────────────────────────────────────────────
// Seed real asset rows + objects through the storage/db directly (the HTTP
// POST path is exercised in asset-routes.test.ts) so entity edits can reap.

type AssetTypeSql = 'character_avatar' | 'character_styling' | 'set_image' | 'prop_image' | 'storyboard_shot'

async function seedAsset(id: string, type: AssetTypeSql, dramaId = 'w-reap') {
  await app.storage.put(id, Buffer.from('img-bytes'), 'image/png')
  await app.db.insert(assets).values({
    id,
    dramaId,
    type,
    mimeType: 'image/png',
    createdAt: Date.now(),
  })
}

async function assetRow(id: string) {
  return (await app.db.select().from(assets).where(eq(assets.id, id)))[0]
}

function putCharacter(dramaId: string, body: Record<string, unknown>) {
  return app.inject({ method: 'PUT', url: `/api/dramas/${dramaId}/characters/${body.id}`, payload: body })
}

function putSet(dramaId: string, body: Record<string, unknown>) {
  return app.inject({ method: 'PUT', url: `/api/dramas/${dramaId}/sets/${body.id}`, payload: body })
}

function putProp(dramaId: string, body: Record<string, unknown>) {
  return app.inject({ method: 'PUT', url: `/api/dramas/${dramaId}/props/${body.id}`, payload: body })
}

test('deleting a character preserves a legacy image owned by another drama', async () => {
  const assetId = 'legacy_foreign_avatar'
  const characterId = 'character_with_legacy_avatar'
  await seedAsset(assetId, 'character_avatar', 'w-iso')
  await app.db.insert(characters).values({
    id: characterId, dramaId: 'w-other', name: '角色', color: 'slate', avatarAssetId: assetId, createdAt: 1, updatedAt: 1,
  })

  const deleted = await app.inject({ method: 'DELETE', url: `/api/dramas/w-other/characters/${characterId}` })
  expect(deleted.statusCode).toBe(204)
  expect((await assetRow(assetId))?.dramaId).toBe('w-iso')
  expect(existsSync(join(assetsDir, assetId))).toBe(true)
})

test('replacing a character avatar retains the old image bytes', async () => {
  await seedAsset('reap_a', 'character_avatar')
  await seedAsset('reap_b', 'character_avatar')
  await putCharacter('w-reap', { id: 'c_avatar', name: 'X', color: 'slate', avatarAssetId: 'reap_a', createdAt: 1 })
  await putCharacter('w-reap', { id: 'c_avatar', name: 'X', color: 'slate', avatarAssetId: 'reap_b', createdAt: 1 })
  expect(await assetRow('reap_a')).toBeDefined()
  expect(existsSync(join(assetsDir, 'reap_a'))).toBe(true)
  expect(await assetRow('reap_b')).toBeDefined()
  expect(existsSync(join(assetsDir, 'reap_b'))).toBe(true)
})

test('updating a character styling asset retains the old one', async () => {
  await seedAsset('reap_style_a', 'character_styling')
  await seedAsset('reap_style_b', 'character_styling')
  await putCharacter('w-reap', {
    id: 'c_style',
    name: 'X',
    color: 'slate',
    look: { id: 'look_default_c_style', name: '默认造型', isDefault: true, assets: [{ assetId: 'reap_style_a', role: 'reference', sortOrder: 0 }] },
    createdAt: 1,
  })
  await putCharacter('w-reap', {
    id: 'c_style',
    name: 'X',
    color: 'slate',
    look: { id: 'look_default_c_style', name: '默认造型', isDefault: true, assets: [{ assetId: 'reap_style_b', role: 'reference', sortOrder: 0 }] },
    createdAt: 1,
  })
  expect(await assetRow('reap_style_a')).toBeDefined()
  expect(await assetRow('reap_style_b')).toBeDefined()
})

test('an asset shared by two characters is kept until the last reference is gone', async () => {
  await seedAsset('reap_shared', 'character_avatar')
  await putCharacter('w-reap', { id: 's1', name: 'X', color: 'slate', avatarAssetId: 'reap_shared', createdAt: 1 })
  await putCharacter('w-reap', { id: 's2', name: 'Y', color: 'slate', avatarAssetId: 'reap_shared', createdAt: 1 })
  // s1 drops it — s2 still references it, so it survives.
  await putCharacter('w-reap', { id: 's1', name: 'X', color: 'slate', createdAt: 1 })
  expect(await assetRow('reap_shared')).toBeDefined()
  // s2 drops it too — nothing left, reaped.
  await putCharacter('w-reap', { id: 's2', name: 'Y', color: 'slate', createdAt: 1 })
  expect(await assetRow('reap_shared')).toBeUndefined()
  expect(existsSync(join(assetsDir, 'reap_shared'))).toBe(false)
})

test('deleting a character reaps its avatar asset', async () => {
  await seedAsset('reap_char', 'character_avatar')
  await putCharacter('w-reap', { id: 'c_gone', name: 'X', color: 'slate', avatarAssetId: 'reap_char', createdAt: 1 })
  const del = await app.inject({ method: 'DELETE', url: '/api/dramas/w-reap/characters/c_gone' })
  expect(del.statusCode).toBe(204)
  expect(await assetRow('reap_char')).toBeUndefined()
  expect(existsSync(join(assetsDir, 'reap_char'))).toBe(false)
})

test('deleting a set reaps its image asset', async () => {
  await seedAsset('reap_loc', 'set_image')
  await putSet('w-reap', { id: 'loc_gone', name: '码头', imageAssetId: 'reap_loc', createdAt: 1 })
  const del = await app.inject({ method: 'DELETE', url: '/api/dramas/w-reap/sets/loc_gone' })
  expect(del.statusCode).toBe(204)
  expect(await assetRow('reap_loc')).toBeUndefined()
  expect(existsSync(join(assetsDir, 'reap_loc'))).toBe(false)
})

test('replacing a prop image retains the old asset until the prop is deleted', async () => {
  await seedAsset('reap_prop_a', 'prop_image')
  await seedAsset('reap_prop_b', 'prop_image')
  await putProp('w-reap', { id: 'p_reap', name: '怀表', imageAssetId: 'reap_prop_a', createdAt: 1 })
  await putProp('w-reap', { id: 'p_reap', name: '怀表', imageAssetId: 'reap_prop_b', createdAt: 1 })
  expect(await assetRow('reap_prop_a')).toBeDefined()
  expect(existsSync(join(assetsDir, 'reap_prop_a'))).toBe(true)
  expect(await assetRow('reap_prop_b')).toBeDefined()
  const del = await app.inject({ method: 'DELETE', url: '/api/dramas/w-reap/props/p_reap' })
  expect(del.statusCode).toBe(204)
  expect(await assetRow('reap_prop_a')).toBeUndefined()
  expect(existsSync(join(assetsDir, 'reap_prop_a'))).toBe(false)
  expect(await assetRow('reap_prop_b')).toBeUndefined()
  expect(existsSync(join(assetsDir, 'reap_prop_b'))).toBe(false)
})

test.each(['prop', 'character_styling'] as const)('restore cannot resurrect a removed %s image after reading its bytes', async (slot) => {
  const assetId = 'cleared_' + slot
  const id = 'raced_' + slot
  const isProp = slot === 'prop'
  await seedAsset(assetId, isProp ? 'prop_image' : 'character_styling')
  const entity = { id, name: 'R', createdAt: 1 }
  if (isProp) await putProp('w-reap', { ...entity, imageAssetId: assetId })
  else await putCharacter('w-reap', {
    ...entity, color: 'slate', look: { id: 'look_default_' + id, name: '默认造型', isDefault: true,
      assets: [{ role: 'reference', assetId, sortOrder: 0 }] },
  })
  let didRead!: () => void
  let resume!: () => void
  const read = new Promise<void>(resolve => { didRead = resolve })
  const paused = new Promise<void>(resolve => { resume = resolve })
  const get = app.storage.get.bind(app.storage)
  const spy = vi.spyOn(app.storage, 'get').mockImplementationOnce(async key => {
    const bytes = await get(key)
    didRead()
    await paused
    return bytes
  })
  try {
    const restore = app.inject({
      method: 'PUT', url: '/api/dramas/w-reap/image-gen/entity-image-history', payload: { entityId: id, slot, assetId },
    }).then(response => response)
    await read
    if (isProp) await putProp('w-reap', entity)
    else {
      await app.inject({ method: 'DELETE', url: '/api/dramas/w-reap/characters/' + id })
      await putCharacter('w-reap', { ...entity, color: 'slate' })
    }
    resume()
    expect((await restore).statusCode).toBe(404)
    const kind = isProp ? 'props' : 'characters'
    const response = await app.inject({ method: 'GET', url: '/api/dramas/w-reap/' + kind })
    const current = response.json()[kind].find((row: { id: string }) => row.id === id)
    if (isProp) expect(current.imageAssetId).toBeUndefined()
    else expect(current.look.assets).toEqual([])
  } finally {
    resume()
    spy.mockRestore()
  }
})

test('explicitly clearing a prop removes the displayed version and keeps earlier choices', async () => {
  for (const id of ['prop_saved', 'prop_removed']) await seedAsset(id, 'prop_image')
  const body = { id: 'p_clear', name: '怀表', createdAt: 1 }
  await putProp('w-reap', { ...body, imageAssetId: 'prop_saved' })
  await putProp('w-reap', { ...body, imageAssetId: 'prop_removed' })
  await putProp('w-reap', body)
  const history = await app.db.select({ assetId: entityImageVersions.assetId }).from(entityImageVersions)
    .where(eq(entityImageVersions.entityId, body.id))
  expect(history).toEqual([{ assetId: 'prop_saved' }])
  expect(await assetRow('prop_removed')).toBeUndefined()
  const list = await app.inject({ method: 'GET', url: '/api/dramas/w-reap/props' })
  expect(list.json().props.find((item: { id: string }) => item.id === body.id)).not.toHaveProperty('imageAssetId')
})

test('an asset shared by two props is kept until the last reference is gone', async () => {
  await seedAsset('reap_prop_shared', 'prop_image')
  await putProp('w-reap', { id: 'p_shared_1', name: 'X', imageAssetId: 'reap_prop_shared', createdAt: 1 })
  await putProp('w-reap', { id: 'p_shared_2', name: 'Y', imageAssetId: 'reap_prop_shared', createdAt: 1 })
  // p_shared_1 drops it — p_shared_2 still references it, so it survives.
  await putProp('w-reap', { id: 'p_shared_1', name: 'X', createdAt: 1 })
  expect(await assetRow('reap_prop_shared')).toBeDefined()
  // p_shared_2 is deleted — nothing left, reaped.
  const del = await app.inject({ method: 'DELETE', url: '/api/dramas/w-reap/props/p_shared_2' })
  expect(del.statusCode).toBe(204)
  expect(await assetRow('reap_prop_shared')).toBeUndefined()
  expect(existsSync(join(assetsDir, 'reap_prop_shared'))).toBe(false)
})

test('set multi-view history is retained until the set is deleted', async () => {
  await seedAsset('reap_loc_main', 'set_image')
  await seedAsset('reap_loc_multi_a', 'set_image')
  await seedAsset('reap_loc_multi_b', 'set_image')
  const base = { id: 'loc_multi_reap', name: '码头', imageAssetId: 'reap_loc_main', createdAt: 1 }
  await putSet('w-reap', { ...base, multiViewAssetId: 'reap_loc_multi_a' })
  await putSet('w-reap', { ...base, multiViewAssetId: 'reap_loc_multi_b' })
  expect(await assetRow('reap_loc_multi_a')).toBeDefined()
  expect(await assetRow('reap_loc_main')).toBeDefined()
  await app.inject({ method: 'DELETE', url: '/api/dramas/w-reap/sets/loc_multi_reap' })
  expect(await assetRow('reap_loc_main')).toBeUndefined()
  expect(await assetRow('reap_loc_multi_a')).toBeUndefined()
  expect(await assetRow('reap_loc_multi_b')).toBeUndefined()
})

test('set main replacement clears derived fields even when stale ids are submitted', async () => {
  for (const id of ['reap_main_old', 'reap_main_top', 'reap_main_multi', 'reap_main_new']) {
    await seedAsset(id, 'set_image')
  }
  const base = { id: 'loc_main_cascade', name: '码头', createdAt: 1 }
  await putSet('w-reap', {
    ...base,
    imageAssetId: 'reap_main_old',
    topViewAssetId: 'reap_main_top',
    multiViewAssetId: 'reap_main_multi',
  })
  await putSet('w-reap', {
    ...base,
    imageAssetId: 'reap_main_new',
    topViewAssetId: 'reap_main_top',
    multiViewAssetId: 'reap_main_multi',
  })

  const res = await app.inject({ method: 'GET', url: '/api/dramas/w-reap/sets' })
  const row = res.json().sets.find((item: { id: string }) => item.id === base.id)
  expect(row.imageAssetId).toBe('reap_main_new')
  expect(row.topViewAssetId).toBeUndefined()
  expect(row.multiViewAssetId).toBeUndefined()
  for (const id of ['reap_main_old', 'reap_main_top', 'reap_main_multi']) {
    expect(await assetRow(id)).toBeDefined()
  }
  expect(await assetRow('reap_main_new')).toBeDefined()
})

test('set top replacement clears multi-view, while top deletion preserves it', async () => {
  for (const id of ['reap_top_main', 'reap_top_a', 'reap_top_b', 'reap_top_multi']) {
    await seedAsset(id, 'set_image')
  }
  const base = { id: 'loc_top_cascade', name: '码头', imageAssetId: 'reap_top_main', createdAt: 1 }
  await putSet('w-reap', { ...base, topViewAssetId: 'reap_top_a', multiViewAssetId: 'reap_top_multi' })
  await putSet('w-reap', { ...base, topViewAssetId: 'reap_top_b', multiViewAssetId: 'reap_top_multi' })

  let res = await app.inject({ method: 'GET', url: '/api/dramas/w-reap/sets' })
  let row = res.json().sets.find((item: { id: string }) => item.id === base.id)
  expect(row).toMatchObject({ imageAssetId: 'reap_top_main', topViewAssetId: 'reap_top_b' })
  expect(row.multiViewAssetId).toBeUndefined()
  expect(await assetRow('reap_top_a')).toBeDefined()
  expect(await assetRow('reap_top_multi')).toBeDefined()

  await seedAsset('reap_top_multi_kept', 'set_image')
  await putSet('w-reap', { ...base, topViewAssetId: 'reap_top_b', multiViewAssetId: 'reap_top_multi_kept' })
  await putSet('w-reap', { ...base, multiViewAssetId: 'reap_top_multi_kept' })
  res = await app.inject({ method: 'GET', url: '/api/dramas/w-reap/sets' })
  row = res.json().sets.find((item: { id: string }) => item.id === base.id)
  expect(row.topViewAssetId).toBeUndefined()
  expect(row.multiViewAssetId).toBe('reap_top_multi_kept')
  expect(await assetRow('reap_top_b')).toBeUndefined()
  expect(await assetRow('reap_top_multi_kept')).toBeDefined()
})

test('an asset shared by set image and multi-view is reaped when main deletion cascades', async () => {
  await seedAsset('reap_loc_shared', 'set_image')
  const base = { id: 'loc_shared_reap', name: '码头', createdAt: 1 }
  await putSet('w-reap', {
    ...base,
    imageAssetId: 'reap_loc_shared',
    multiViewAssetId: 'reap_loc_shared',
  })
  await putSet('w-reap', { ...base, multiViewAssetId: 'reap_loc_shared' })
  expect(await assetRow('reap_loc_shared')).toBeUndefined()
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w-reap/sets' })
  const row = res.json().sets.find((item: { id: string }) => item.id === base.id)
  expect(row.imageAssetId).toBeUndefined()
  expect(row.multiViewAssetId).toBeUndefined()
})

test('an entity referencing a never-uploaded asset id still PUTs cleanly', async () => {
  const countBefore = (await app.db.select().from(assets)).length
  const put = await putCharacter('w-reap', {
    id: 'c_phantom',
    name: 'X',
    color: 'slate',
    avatarAssetId: 'never_uploaded',
    createdAt: 1,
  })
  expect(put.statusCode).toBe(204)
  expect((await app.db.select().from(assets)).length).toBe(countBefore)
})

test('prop PUT rejects another drama image without persisting an association or publishing', async () => {
  await seedAsset('foreign_prop_create', 'prop_image', 'w-iso')
  const events: string[][] = []
  const unsubscribe = app.events.subscribe('w-other', (event) => events.push(event.kinds))

  const put = await putProp('w-other', {
    id: 'p_foreign_create',
    name: '越权道具',
    imageAssetId: 'foreign_prop_create',
    createdAt: 1,
  })

  expect(put.statusCode).toBe(400)
  expect(put.json().error.code).toBe('INVALID_BODY')
  expect((await assetRow('foreign_prop_create'))?.dramaId).toBe('w-iso')
  expect(existsSync(join(assetsDir, 'foreign_prop_create'))).toBe(true)
  const otherProps = await app.inject({ method: 'GET', url: '/api/dramas/w-other/props' })
  expect(otherProps.json().props.find((p: { id: string }) => p.id === 'p_foreign_create')).toBeUndefined()
  expect(events).toEqual([])
  unsubscribe()
})

test('prop image replacement rejects another drama image and preserves both existing assets', async () => {
  await seedAsset('foreign_prop_replace', 'prop_image', 'w-iso')
  await seedAsset('own_prop_replace', 'prop_image', 'w-other')
  expect((await putProp('w-other', {
    id: 'p_foreign_replace',
    name: '怀表',
    imageAssetId: 'own_prop_replace',
    createdAt: 1,
  })).statusCode).toBe(204)
  const events: string[][] = []
  const unsubscribe = app.events.subscribe('w-other', (event) => events.push(event.kinds))

  const put = await putProp('w-other', {
    id: 'p_foreign_replace',
    name: '怀表',
    imageAssetId: 'foreign_prop_replace',
    createdAt: 1,
  })

  expect(put.statusCode).toBe(400)
  expect(put.json().error.code).toBe('INVALID_BODY')
  const otherProps = await app.inject({ method: 'GET', url: '/api/dramas/w-other/props' })
  expect(otherProps.json().props.find((p: { id: string }) => p.id === 'p_foreign_replace').imageAssetId)
    .toBe('own_prop_replace')
  expect(await assetRow('own_prop_replace')).toBeDefined()
  expect(existsSync(join(assetsDir, 'own_prop_replace'))).toBe(true)
  expect(await assetRow('foreign_prop_replace')).toBeDefined()
  expect(existsSync(join(assetsDir, 'foreign_prop_replace'))).toBe(true)
  expect(events).toEqual([])
  unsubscribe()
})

test('prop deletion after a rejected cross-drama replacement never reaps the foreign image', async () => {
  await seedAsset('foreign_prop_delete', 'prop_image', 'w-iso')
  await seedAsset('own_prop_delete', 'prop_image', 'w-other')
  expect((await putProp('w-other', {
    id: 'p_foreign_delete',
    name: '怀表',
    imageAssetId: 'own_prop_delete',
    createdAt: 1,
  })).statusCode).toBe(204)
  const rejected = await putProp('w-other', {
    id: 'p_foreign_delete',
    name: '怀表',
    imageAssetId: 'foreign_prop_delete',
    createdAt: 1,
  })
  expect(rejected.statusCode).toBe(400)
  const beforeDelete = await app.inject({ method: 'GET', url: '/api/dramas/w-other/props' })
  expect(beforeDelete.json().props.find((p: { id: string }) => p.id === 'p_foreign_delete').imageAssetId)
    .toBe('own_prop_delete')

  const del = await app.inject({ method: 'DELETE', url: '/api/dramas/w-other/props/p_foreign_delete' })

  expect(del.statusCode).toBe(204)
  expect(await assetRow('own_prop_delete')).toBeUndefined()
  expect((await assetRow('foreign_prop_delete'))?.dramaId).toBe('w-iso')
  expect(existsSync(join(assetsDir, 'foreign_prop_delete'))).toBe(true)
  const afterDelete = await app.inject({ method: 'GET', url: '/api/dramas/w-other/props' })
  expect(afterDelete.json().props.find((p: { id: string }) => p.id === 'p_foreign_delete')).toBeUndefined()
})
