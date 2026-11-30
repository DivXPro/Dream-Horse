import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { createHash } from 'node:crypto'
import { LIBTV_OAUTH_ISSUER } from '../src/libtv/oauth.js'
import { createServerRuntime, type ServerRuntime } from '../src/runtime.js'

const token = 'desktop-token'
const host = '127.0.0.1:8787'
const settingsHeaders = { host, origin: `http://${host}`, 'x-dreamloom-local-token': token }

describe('LibTV browser authorization', () => {
  let app: FastifyInstance
  let runtime: ServerRuntime
  let directory: string
  let credentialFile: string
  let upstream: ReturnType<typeof vi.fn<typeof fetch>>

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dreamloom-libtv-oauth-'))
    credentialFile = join(directory, 'libtv-oauth.json')
    upstream = vi.fn<typeof fetch>(async (target) => {
      if (String(target) === `${LIBTV_OAUTH_ISSUER}/register`) {
        return Response.json({ client_id: 'libtv-client' }, { status: 201 })
      }
      if (String(target) === `${LIBTV_OAUTH_ISSUER}/token`) {
        return Response.json({
          access_token: 'libtv-access',
          refresh_token: 'libtv-refresh',
          expires_in: 3600,
        })
      }
      throw new Error(`Unexpected LibTV OAuth request: ${String(target)}`)
    })
    vi.stubGlobal('fetch', upstream)
    runtime = await createServerRuntime({
      dataDir: directory,
      env: {},
      enableJobSweep: false,
      localApiToken: token,
    })
    app = runtime.app
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  })

  test('starts OAuth, accepts the browser callback without a desktop token, and disconnects', async () => {
    const started = await app.inject({
      method: 'POST',
      url: '/api/settings/providers/libtv/authorize',
      headers: settingsHeaders,
    })
    expect(started.statusCode).toBe(200)
    const authorizeUrl = new URL(started.json().authorizeUrl)
    expect(authorizeUrl.origin).toBe(LIBTV_OAUTH_ISSUER)
    expect(authorizeUrl.searchParams.get('redirect_uri'))
      .toBe('http://127.0.0.1:8787/api/settings/providers/libtv/callback')
    const state = authorizeUrl.searchParams.get('state')
    expect(state).toBeTruthy()

    const registration = JSON.parse(String(upstream.mock.calls[0]?.[1]?.body))
    expect(registration.redirect_uris).toEqual(['http://127.0.0.1:8787/api/settings/providers/libtv/callback'])

    const callbackRequest = {
      method: 'GET',
      url: `/api/settings/providers/libtv/callback?state=${encodeURIComponent(state!)}&code=code-1`,
      headers: { host, 'sec-fetch-site': 'cross-site' },
    } as const
    const callback = await app.inject(callbackRequest)
    expect(callback.statusCode).toBe(200)
    expect(await readFile(credentialFile, 'utf8')).toContain('"refreshToken":"libtv-refresh"')
    if (process.platform !== 'win32') expect((await stat(credentialFile)).mode & 0o777).toBe(0o600)
    const exchange = new URLSearchParams(String(upstream.mock.calls[1]?.[1]?.body))
    expect(exchange.get('grant_type')).toBe('authorization_code')
    expect(exchange.get('code')).toBe('code-1')
    expect(createHash('sha256').update(exchange.get('code_verifier')!).digest('base64url'))
      .toBe(authorizeUrl.searchParams.get('code_challenge'))
    expect((await app.inject(callbackRequest)).statusCode).toBe(400)
    expect(upstream).toHaveBeenCalledTimes(2)

    const view = await app.inject({
      method: 'GET',
      url: '/api/settings/providers',
      headers: { host, 'x-dreamloom-local-token': token },
    })
    expect(view.statusCode).toBe(200)
    for (const module of ['imageGen', 'videoGen']) {
      expect(view.json().modules[module].providers.find(({ id }: { id: string }) => id === 'libtv'))
        .toMatchObject({ hasKey: true, oauthConnected: true, authMode: 'oauth', keySource: 'env', added: false })
    }
    const projectId = '95336c8227484b99a408e3a32341c9ff'
    const configured = await app.inject({
      method: 'PUT',
      url: '/api/settings/providers',
      headers: settingsHeaders,
      payload: {
        imageGen: { providers: { libtv: { added: true, projectId } } },
        videoGen: { providers: { libtv: { added: true, projectId } } },
      },
    })
    expect(configured.statusCode).toBe(200)
    expect(app.imageGen.providers.has('libtv')).toBe(true)
    expect(app.videoGen.providers.has('libtv')).toBe(true)
    expect(app.videoGen.referencePublisher).toBeDefined()

    const disconnected = await app.inject({
      method: 'DELETE',
      url: '/api/settings/providers/libtv/connection',
      headers: settingsHeaders,
    })
    expect(disconnected.statusCode).toBe(200)
    expect(disconnected.json().modules.videoGen.providers.find(({ id }: { id: string }) => id === 'libtv'))
      .toMatchObject({ hasKey: false, oauthConnected: false, added: true, projectId })
    expect(app.imageGen.providers.has('libtv')).toBe(false)
    expect(app.videoGen.providers.has('libtv')).toBe(false)
    expect(app.videoGen.referencePublisher).toBeUndefined()
    await expect(readFile(credentialFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('rejects an unknown authorization state', async () => {
    const callback = await app.inject({
      method: 'GET',
      url: '/api/settings/providers/libtv/callback?state=unknown&code=code-1',
      headers: { host },
    })
    expect(callback.statusCode).toBe(400)
    expect(upstream).not.toHaveBeenCalled()
  })

  test('rejects authorization from an external page and preserves the desktop API guard', async () => {
    const url = '/api/settings/providers/libtv/authorize'
    expect((await app.inject({ method: 'POST', url, headers: { host } })).statusCode).toBe(401)
    expect((await app.inject({
      method: 'POST', url, headers: { ...settingsHeaders, origin: 'https://example.com' },
    })).statusCode).toBe(403)
    expect((await app.inject({
      url: '/api/settings/providers/libtv/callback?state=unknown',
      headers: { host: 'example.com' },
    })).statusCode).toBe(401)
    expect(upstream).not.toHaveBeenCalled()
  })
})
