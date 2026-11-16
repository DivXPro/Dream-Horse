import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerDrama } from '../src/tenancy.js'

let app: FastifyInstance

beforeAll(async () => {
  app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(':memory:'),
  })
  await registerDrama(app.db, 'series-a', '剧集 A', undefined, 'series')
  await registerDrama(app.db, 'series-b', '剧集 B', undefined, 'series')
  await registerDrama(app.db, 'film-a', '电影 A', undefined, 'film')
})

afterAll(async () => {
  await app.close()
})

test('drama creation and listing expose the story medium', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    payload: { name: '新电影', medium: 'film' },
  })
  expect(created.statusCode).toBe(201)
  expect(created.json()).toMatchObject({ name: '新电影', medium: 'film' })

  const legacy = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    payload: { name: '旧客户端剧目' },
  })
  expect(legacy.statusCode).toBe(201)
  expect(legacy.json()).toMatchObject({ name: '旧客户端剧目', medium: 'series' })

  const invalid = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    payload: { name: '错误形态', medium: 'novel' },
  })
  expect(invalid.statusCode).toBe(400)

  const list = await app.inject({ method: 'GET', url: '/api/dramas' })
  expect(list.json().dramas.find((row: { id: string }) => row.id === 'film-a')).toMatchObject({
    medium: 'film',
  })
})

test('series episode outlines upsert, list and isolate by drama', async () => {
  expect(
    (await app.inject({
      method: 'PUT',
      url: '/api/dramas/series-a/episode-outlines/episode_1',
      payload: { synopsis: '第一集初稿', durationMinutes: 48 },
    })).statusCode,
  ).toBe(204)
  expect(
    (await app.inject({
      method: 'PUT',
      url: '/api/dramas/series-a/episode-outlines/episode_1',
      payload: { synopsis: '第一集定稿', durationMinutes: null },
    })).statusCode,
  ).toBe(204)
  expect(
    (await app.inject({
      method: 'PUT',
      url: '/api/dramas/series-b/episode-outlines/episode_2',
      payload: { synopsis: '另一个剧目' },
    })).statusCode,
  ).toBe(204)

  const first = await app.inject({ method: 'GET', url: '/api/dramas/series-a/episode-outlines' })
  expect(first.json().outlines).toEqual([
    expect.objectContaining({
      episodeId: 'episode_1',
      synopsis: '第一集定稿',
      durationMinutes: null,
    }),
  ])
  const second = await app.inject({ method: 'GET', url: '/api/dramas/series-b/episode-outlines' })
  expect(second.json().outlines).toHaveLength(1)

  const wrong = await app.inject({ method: 'GET', url: '/api/dramas/film-a/episode-outlines' })
  expect(wrong.statusCode).toBe(409)
  expect(wrong.json().error.code).toBe('WRONG_DRAMA_MEDIUM')

  expect(
    (await app.inject({
      method: 'DELETE',
      url: '/api/dramas/series-a/episode-outlines/episode_1',
    })).statusCode,
  ).toBe(204)
  expect(
    (await app.inject({ method: 'GET', url: '/api/dramas/series-a/episode-outlines' })).json()
      .outlines,
  ).toEqual([])
})

test('film blueprint and beats support overview, CRUD and ordering', async () => {
  expect(
    (await app.inject({
      method: 'PUT',
      url: '/api/dramas/film-a/film-blueprint',
      payload: {
        logline: '一封来自未来的信。',
        synopsis: '码头调度员追查旧表。',
        runtimeMinutes: 118,
      },
    })).statusCode,
  ).toBe(204)

  const first = await app.inject({
    method: 'POST',
    url: '/api/dramas/film-a/film-blueprint/beats',
    payload: {
      actLabel: '第一幕',
      title: '雨夜尾随',
      summary: '林萧捡到旧表。',
      beatType: '开场',
      approxMinute: 0,
    },
  })
  const second = await app.inject({
    method: 'POST',
    url: '/api/dramas/film-a/film-blueprint/beats',
    payload: { actLabel: '第二幕', title: '身份错位' },
  })
  expect(first.statusCode).toBe(201)
  expect(second.statusCode).toBe(201)

  const loaded = await app.inject({ method: 'GET', url: '/api/dramas/film-a/film-blueprint' })
  expect(loaded.json().blueprint).toMatchObject({
    logline: '一封来自未来的信。',
    runtimeMinutes: 118,
  })
  expect(loaded.json().beats.map((beat: { title: string }) => beat.title)).toEqual([
    '雨夜尾随',
    '身份错位',
  ])

  const reordered = await app.inject({
    method: 'PUT',
    url: '/api/dramas/film-a/film-blueprint/beats/order',
    payload: { beatIds: [second.json().id, first.json().id] },
  })
  expect(reordered.statusCode).toBe(204)
  const afterOrder = await app.inject({ method: 'GET', url: '/api/dramas/film-a/film-blueprint' })
  expect(afterOrder.json().beats.map((beat: { title: string }) => beat.title)).toEqual([
    '身份错位',
    '雨夜尾随',
  ])

  expect(
    (await app.inject({
      method: 'PATCH',
      url: `/api/dramas/film-a/film-blueprint/beats/${first.json().id}`,
      payload: { title: '雨夜尾随（修订）', approxMinute: 3 },
    })).statusCode,
  ).toBe(200)
  expect(
    (await app.inject({
      method: 'DELETE',
      url: `/api/dramas/film-a/film-blueprint/beats/${second.json().id}`,
    })).statusCode,
  ).toBe(204)

  const wrong = await app.inject({ method: 'GET', url: '/api/dramas/series-a/film-blueprint' })
  expect(wrong.statusCode).toBe(409)
})

test('deleting a drama removes its outline sidecar rows', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    payload: { name: '待删剧集', medium: 'series' },
  })
  const dramaId = created.json().id as string
  await app.inject({
    method: 'PUT',
    url: `/api/dramas/${dramaId}/episode-outlines/episode_1`,
    payload: { synopsis: '会被一起删掉' },
  })
  expect((await app.inject({ method: 'DELETE', url: `/api/dramas/${dramaId}` })).statusCode).toBe(204)
  expect(
    (await app.inject({ method: 'GET', url: `/api/dramas/${dramaId}/episode-outlines` })).statusCode,
  ).toBe(404)
})
