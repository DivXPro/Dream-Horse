import { createHash, createPublicKey, randomBytes, sign, verify } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { z } from 'zod'
import { agentMcpRoute } from './delegated-routes.js'

export const mcpResourceMetadataPrefix = '/.well-known/oauth-protected-resource'
export const mcpOAuthScope = 'mcp:tools'
export const mcpOAuthGrantTypes = ['authorization_code', 'refresh_token'] as const
const resourcePath = /^\/api\/dramas\/([^/]+)\/agent\/sessions\/([^/]+)\/mcp$/
const loopback = new Set(['localhost', '127.0.0.1', '[::1]'])

function oauthUrl(value: string) {
  if (!/^https?:\/\/[!-~]+$/.test(value) || /[\\#]/.test(value)) return null
  const url = URL.parse(value)
  if (!url || url.username || url.password) return null
  return url.protocol === 'https:' || (url.protocol === 'http:' && loopback.has(url.hostname)) ? url : null
}

export function normalizeMcpOAuthOrigin(value: string): string {
  const url = oauthUrl(value)
  if (!url || (value !== url.origin && value !== `${url.origin}/`)) {
    throw new Error('MCP_OAUTH_ORIGIN must be an HTTPS origin or a loopback HTTP origin')
  }
  return url.origin
}

export function mcpResourcePath(dramaId: string, sessionId: string) {
  return agentMcpRoute.replace(':dramaId', encodeURIComponent(dramaId)).replace(':sessionId', encodeURIComponent(sessionId))
}

export function parseMcpResource(origin: string, value: string | null) {
  if (!value?.startsWith(`${origin}/`)) return null
  const match = resourcePath.exec(value.slice(origin.length))
  if (!match) return null
  try {
    const dramaId = decodeURIComponent(match[1]!)
    const sessionId = decodeURIComponent(match[2]!)
    if ([dramaId, sessionId].some((id) => id === '.' || id === '..')) return null
    return value === origin + mcpResourcePath(dramaId, sessionId) ? { dramaId, sessionId } : null
  } catch {
    return null
  }
}

export const oauthDigest = (value: string) => createHash('sha256').update(value).digest('base64url')
export const newOAuthSecret = () => randomBytes(32).toString('base64url')

const clientMetadata = z.object({
  client_name: z.string().trim().min(1).max(120).optional(),
  redirect_uris: z.array(z.string().max(512).refine((uri) => {
    const url = oauthUrl(uri)
    return !!url && !['code', 'state', 'error', 'error_description', 'error_uri'].some((key) => url.searchParams.has(key))
  })).min(1).max(5),
  token_endpoint_auth_method: z.literal('none'),
  grant_types: z.array(z.enum(mcpOAuthGrantTypes)).min(1).max(2).optional(),
  response_types: z.tuple([z.literal('code')]).optional(),
  scope: z.literal(mcpOAuthScope).optional(),
})

export function createMcpClientRegistry(origin: string, privateKey: KeyObject) {
  const publicKey = createPublicKey(privateKey)
  const signedPayload = (payload: string) => Buffer.from(`dreamloom-mcp-oauth-client-v1\n${origin}\n${payload}`)
  return {
    register(body: unknown) {
      const parsed = clientMetadata.safeParse(body)
      if (!parsed.success) return null
      const { grant_types: grants = ['authorization_code'], ...metadata } = parsed.data
      if (!grants.includes('authorization_code')) return null
      const client = { ...metadata, grant_types: [...new Set(grants)], response_types: ['code'] }
      const payload = Buffer.from(JSON.stringify({ ...client, nonce: newOAuthSecret() })).toString('base64url')
      const signature = sign(null, signedPayload(payload), privateKey).toString('base64url')
      return { ...client, client_id: `${payload}.${signature}` }
    },

    get(clientId: string | null) {
      if (!clientId || clientId.length > 8192) return null
      const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})$/.exec(clientId)
      const payload = match?.[1]
      const encodedSignature = match?.[2]
      if (!payload || !encodedSignature) return null
      const signature = Buffer.from(encodedSignature, 'base64url')
      if (signature.toString('base64url') !== encodedSignature || !verify(null, signedPayload(payload), publicKey, signature)) {
        return null
      }
      const parsed = clientMetadata.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')))
      return parsed.success ? parsed.data : null
    },
  }
}
