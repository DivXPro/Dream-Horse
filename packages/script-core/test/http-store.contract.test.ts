import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll } from 'vitest'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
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
describeWorkspaceStoreContract('http', async () => ({
  store: createHttpWorkspaceStore(baseUrl, `w-${crypto.randomUUID()}`),
  close: async () => {},
}))
