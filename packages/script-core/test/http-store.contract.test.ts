import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll } from 'vitest'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
import { registerWorkspace } from '@dreamloom/server/src/tenancy.js'
import { describeWorkspaceStoreContract } from './contracts/workspace-store.contract.js'
import { createHttpWorkspaceStore } from '../src/storage/http-store.js'

let baseUrl = ''
let assetsDir = ''
let app: Awaited<ReturnType<typeof buildServer>>

beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-http-store-assets-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(assetsDir) })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  if (typeof address === 'string' || !address) throw new Error('no address')
  baseUrl = `http://127.0.0.1:${address.port}/api`
})

afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

// All contract cases share one server; each store gets a fresh workspace id so
// no data leaks between cases (the suite reuses ids like 'w1' internally).
// tenancy 钩子对未注册工作区一律 404:契约套件内部的逻辑 id('w1'/'w2')
// 被 http store 拼成 `<boundId>~<id>`,这两个派生 id 一并注册('missing'
// 只读,readSnapshot 把 404 视为 undefined,无需注册)。
describeWorkspaceStoreContract('http', async () => {
  const workspaceId = `w-${crypto.randomUUID()}`
  await registerWorkspace(app.db, `${workspaceId}~w1`)
  await registerWorkspace(app.db, `${workspaceId}~w2`)
  return {
    store: createHttpWorkspaceStore(baseUrl, workspaceId),
    close: async () => {},
  }
})
