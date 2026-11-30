import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { LIBTV_MCP_URL, record, text } from './client.js'

export const LIBTV_OAUTH_ISSUER = 'https://mcp.liblib.tv'
export const LIBTV_OAUTH_SCOPES = 'libtv:account:read libtv:project:read libtv:project:write libtv:media:write libtv:task:write'

type Credentials = { clientId: string; accessToken: string; refreshToken: string; expiresAt: number }
type Environment = Record<string, string | undefined>

export function libtvCredentialPath(env: Environment): string | undefined {
  const path = env['LIBTV_OAUTH_FILE']?.trim()
  return path && existsSync(path) ? resolve(path) : undefined
}

export async function requestLibTVCredentials(
  clientId: string,
  params: Record<string, string>,
  previousRefreshToken?: string,
): Promise<Credentials> {
  const response = await fetch(`${LIBTV_OAUTH_ISSUER}/token`, {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, ...params }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`LibTV OAuth token exchange failed (HTTP ${response.status})`)
  }
  const result = record(await response.json())
  const accessToken = text(result['access_token'])
  const refreshToken = text(result['refresh_token']) ?? previousRefreshToken
  const expiresIn = result['expires_in']
  if (!accessToken || !refreshToken || typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new Error('LibTV did not return renewable OAuth credentials')
  }
  return { clientId, accessToken, refreshToken, expiresAt: Date.now() + expiresIn * 1000 }
}

export async function writeLibTVCredentials(path: string, credentials: Credentials) {
  const pending = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(pending, JSON.stringify(credentials), { flag: 'wx', mode: 0o600 })
    await rename(pending, path)
  } finally {
    await rm(pending, { force: true })
  }
}

async function accessToken(path: string): Promise<string> {
  const saved = record(JSON.parse(await readFile(path, 'utf8')))
  const clientId = text(saved['clientId'])
  const access = text(saved['accessToken'])
  const refresh = text(saved['refreshToken'])
  const expiresAt = saved['expiresAt']
  if (!clientId || !access || !refresh || typeof expiresAt !== 'number') {
    throw new Error('Invalid LibTV OAuth file. Run libtv:authorize again.')
  }
  if (expiresAt > Date.now() + 60_000) return access
  const renewed = await requestLibTVCredentials(clientId, {
    grant_type: 'refresh_token',
    refresh_token: refresh,
    resource: LIBTV_MCP_URL,
  }, refresh)
  await writeLibTVCredentials(path, renewed)
  return renewed.accessToken
}

const activeTokenReads = new Map<string, Promise<string>>()

export function libtvAccessTokenFromEnv(env: Environment) {
  const supplied = env['LIBTV_ACCESS_TOKEN']?.trim()
  if (supplied) return async () => supplied
  const path = libtvCredentialPath(env)
  if (!path) return undefined
  return () => {
    const current = activeTokenReads.get(path)
    if (current) return current
    const lookup = accessToken(path).finally(() => activeTokenReads.delete(path))
    activeTokenReads.set(path, lookup)
    return lookup
  }
}
