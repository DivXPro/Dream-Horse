import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { LIBTV_MCP_URL, record, text } from './client.js'

export const LIBTV_OAUTH_ISSUER = 'https://mcp.liblib.tv'
export const LIBTV_OAUTH_SCOPES = 'libtv:account:read libtv:project:read libtv:project:write libtv:media:write libtv:task:write'
export const LIBTV_OAUTH_CALLBACK_PATH = '/api/settings/providers/libtv/callback'
export const LIBTV_OAUTH_FILENAME = 'libtv-oauth.json'

export type LibTVCredentials = { clientId: string; accessToken: string; refreshToken: string; expiresAt: number }
type Environment = Record<string, string | undefined>

export function libtvCredentialFilePath(env: Environment): string | undefined {
  const path = env['LIBTV_OAUTH_FILE']?.trim()
  return path ? resolve(path) : undefined
}

export function libtvCredentialPath(env: Environment): string | undefined {
  const path = libtvCredentialFilePath(env)
  return path && existsSync(path) ? path : undefined
}

export async function registerLibTVOAuthClient(
  redirectUri: string,
  signal = AbortSignal.timeout(15_000),
): Promise<string> {
  const response = await fetch(`${LIBTV_OAUTH_ISSUER}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'DreamLoom',
      redirect_uris: [redirectUri],
      response_types: ['code'],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: 'none',
      scope: LIBTV_OAUTH_SCOPES,
    }),
    redirect: 'error',
    signal,
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`LibTV OAuth registration failed (HTTP ${response.status})`)
  }
  const clientId = text(record(await response.json())['client_id'])
  if (!clientId) throw new Error('LibTV did not return an OAuth client ID')
  return clientId
}

export function libtvAuthorizeUrl(input: {
  clientId: string
  redirectUri: string
  verifier: string
  state: string
}): string {
  const url = new URL(`${LIBTV_OAUTH_ISSUER}/authorize`)
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    code_challenge: createHash('sha256').update(input.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: input.state,
    resource: LIBTV_MCP_URL,
    scope: LIBTV_OAUTH_SCOPES,
  }).toString()
  return url.href
}

export async function requestLibTVCredentials(
  clientId: string,
  params: Record<string, string>,
  previousRefreshToken?: string,
): Promise<LibTVCredentials> {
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

export async function writeLibTVCredentials(path: string, credentials: LibTVCredentials) {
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
const credentialChanges = new Map<string, Promise<void>>()

export function changeLibTVCredentials(path: string, credentials?: LibTVCredentials): Promise<void> {
  const priorChange = credentialChanges.get(path)
  const priorRead = activeTokenReads.get(path)
  activeTokenReads.delete(path)
  const change = Promise.allSettled([priorChange, priorRead]).then(async () => {
    if (credentials) await writeLibTVCredentials(path, credentials)
    else await rm(path, { force: true })
  }).finally(() => {
    if (credentialChanges.get(path) === change) credentialChanges.delete(path)
  })
  credentialChanges.set(path, change)
  return change
}

export function libtvAccessTokenFromEnv(env: Environment) {
  const supplied = env['LIBTV_ACCESS_TOKEN']?.trim()
  if (supplied) return async () => supplied
  const path = libtvCredentialPath(env)
  if (!path) return undefined
  return () => {
    const current = activeTokenReads.get(path)
    if (current) return current
    const lookup = Promise.resolve(credentialChanges.get(path)).then(() => accessToken(path)).finally(() => {
      if (activeTokenReads.get(path) === lookup) activeTokenReads.delete(path)
    })
    activeTokenReads.set(path, lookup)
    return lookup
  }
}
