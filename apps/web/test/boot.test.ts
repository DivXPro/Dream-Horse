// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
import { bootApp } from '../src/boot.js'

/**
 * Fix-2 回归：实体播种是 write-through 的 fire-and-forget，「文档 snapshot 已
 * 落库、实体写入失败/进程崩溃」的窗口会让字典永久为空（下次 boot 见到
 * snapshot 就跳过播种）。boot 的自愈口径：只要角色+场地两表皆空就补种，
 * 无论 snapshot 是否存在。本测试用真实 server 模拟该崩溃窗口。
 */

let app: FastifyInstance
let dataDir: string
let origin: string

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'dreamloom-boot-test-'))
  app = await buildServer({
    dbPath: join(dataDir, 'app.db'),
    assetStorage: createLocalObjectStorage(join(dataDir, 'assets')),
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  if (address === null || typeof address === 'string') throw new Error('no address')
  origin = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await app.close()
  rmSync(dataDir, { recursive: true, force: true })
})

/** bootApp uses relative `/api` URLs; node fetch needs them absolutized. */
const apiFetch: typeof fetch = (input, init) =>
  fetch(new URL(String(input), origin), init as RequestInit)

/** Simulates the crash window: doc writes pass, entity writes fail. */
const entityKillingFetch: typeof fetch = (input, init) => {
  const url = String(input)
  const method = (init?.method ?? 'GET').toUpperCase()
  const isEntityWrite =
    method !== 'GET' && (url.includes('/characters') || url.includes('/locations'))
  if (isEntityWrite) return Promise.resolve(new Response('boom', { status: 500 }))
  return apiFetch(input, init)
}

async function serverCharacters(): Promise<{ characters: { name: string }[] }> {
  const res = await fetch(`${origin}/api/workspaces/workspace_dreamloom/characters`)
  return (await res.json()) as { characters: { name: string }[] }
}

test('snapshot 在但实体表为空时，boot 自愈补种实体', async () => {
  // Boot 1：实体写入全挂 —— 文档 snapshot 落库，字典为空（崩溃窗口重现）。
  const crashed = await bootApp(entityKillingFetch)
  // write-through 回滚发生在失败的 HTTP 写返回之后 —— 轮询缓存直到回滚完成。
  await expect
    .poll(() => crashed.entityStore.getCharacters().length, { timeout: 5_000 })
    .toBe(0)
  const snapshotRes = await fetch(`${origin}/api/workspaces/workspace_dreamloom/snapshot`)
  expect(snapshotRes.status).toBe(200) // 文档已播种
  expect((await serverCharacters()).characters).toHaveLength(0) // 字典为空

  // Boot 2（健康网络）：snapshot 已存在 —— 旧的「仅首启播种」会永远跳过；
  // 自愈口径检测两表皆空 → 补种，缓存与 server 最终都应有 林萧/老周。
  const healed = await bootApp(apiFetch)
  expect(healed.entityStore.getCharacters().map((c) => c.name)).toEqual(
    expect.arrayContaining(['林萧', '老周']),
  )
  expect(healed.entityStore.getLocations().map((l) => l.name)).toEqual(
    expect.arrayContaining(['旧货码头', '茶馆后门']),
  )

  // write-through 后台持久化：轮询 server 直到补种落库。
  await expect
    .poll(async () => (await serverCharacters()).characters.map((c) => c.name), {
      timeout: 5_000,
    })
    .toEqual(expect.arrayContaining(['林萧', '老周']))
})

test('字典非空时 boot 不重播种（用户自建角色不被覆盖）', async () => {
  // 上一测试已补种：再次 boot 既不报错也不重复（id 固定 → upsert 幂等）。
  const boot = await bootApp(apiFetch)
  const names = boot.entityStore.getCharacters().map((c) => c.name)
  expect(names.filter((name) => name === '林萧')).toHaveLength(1)
})
