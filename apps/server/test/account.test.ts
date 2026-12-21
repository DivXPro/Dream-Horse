import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('account facade', () => {
  test('exposes the local user and disables cloud-only actions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dreamloom-account-'))
    dirs.push(dir)
    const app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(dir) })
    try {
      const res = await app.inject({ method: 'GET', url: '/api/account' })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({
        mode: 'local',
        authenticated: false,
        user: { id: 'user_local', name: '本地用户', avatarUrl: null },
        plan: { id: 'local', label: '本地版', status: 'active' },
        features: { billing: false, signOut: false, managePlan: false },
        billingUrl: null,
        helpUrl: null,
        usage: null,
      })
    } finally {
      await app.close()
    }
  })

  test('sign-out is rejected in local mode', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dreamloom-account-'))
    dirs.push(dir)
    const app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(dir) })
    try {
      const res = await app.inject({ method: 'POST', url: '/api/account/sign-out' })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('ACCOUNT_NOT_CONFIGURED')
    } finally {
      await app.close()
    }
  })
})
