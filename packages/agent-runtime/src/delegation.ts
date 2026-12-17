import { createPublicKey, sign, verify } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { z } from 'zod'

export const AGENT_DELEGATION_HEADER = 'x-dreamloom-agent-delegation'
export const AGENT_API_DELEGATION_HEADER = 'x-dreamloom-agent-api-delegation'

type Purpose = 'chat' | 'title' | 'providers' | 'app-api' | 'mcp-client' | 'mcp' | 'mcp-app-api'

export type AgentDelegationScope = {
  dramaId: string
  userId: string
  sessionId?: string
  cameraTurnId?: string
  mcpCameraEditor?: true
  scopes?: string[]
  resource?: string
}

export const AGENT_DELEGATION_TTL_MS = 15 * 60 * 1000
const prefix = 'dreamloom-agent-delegation-v1.'
const cameraTurnIdSchema = z.string().uuid()

export function createAgentDelegationSigner(privateKey: KeyObject) {
  if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Agent delegation requires an Ed25519 private key')
  }
  return (purpose: Purpose, scope: AgentDelegationScope, now = Date.now(), expiresAt = now + AGENT_DELEGATION_TTL_MS): string => {
    const payload = Buffer.from(JSON.stringify({ ...scope, purpose, expiresAt })).toString('base64url')
    const signature = sign(null, Buffer.from(prefix + payload), privateKey).toString('base64url')
    return `${payload}.${signature}`
  }
}

export function createAgentDelegationVerifier(key: KeyObject) {
  const publicKey = key.type === 'private' ? createPublicKey(key) : key
  if (publicKey.type !== 'public' || publicKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Agent delegation requires an Ed25519 public key')
  }
  return (token: unknown, purpose: Purpose): AgentDelegationScope | null => {
    if (typeof token !== 'string' || token.length > 8192) return null
    const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})$/.exec(token)
    const payload = match?.[1]
    const signature = match?.[2]
    if (!payload || !signature) return null
    if (!verify(null, Buffer.from(prefix + payload), publicKey, Buffer.from(signature, 'base64url'))) return null
    try {
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<AgentDelegationScope> & {
        purpose?: unknown
        expiresAt?: unknown
      }
      if (claims.purpose !== purpose || typeof claims.expiresAt !== 'number' || !Number.isSafeInteger(claims.expiresAt)
        || claims.expiresAt <= Date.now() || typeof claims.dramaId !== 'string' || !claims.dramaId
        || typeof claims.userId !== 'string' || !claims.userId
        || (purpose !== 'providers' && (typeof claims.sessionId !== 'string' || !claims.sessionId))
        || (claims.cameraTurnId !== undefined && (
          (purpose !== 'chat' && purpose !== 'app-api') || !cameraTurnIdSchema.safeParse(claims.cameraTurnId).success
        ))
        || (claims.mcpCameraEditor !== undefined && (purpose !== 'mcp' || claims.mcpCameraEditor !== true))
        || (claims.resource !== undefined && (purpose !== 'mcp-client' || typeof claims.resource !== 'string'))
        || (claims.scopes !== undefined && (!Array.isArray(claims.scopes) || claims.scopes.some((scope) => typeof scope !== 'string')))) return null
      return claims as AgentDelegationScope
    } catch {
      return null
    }
  }
}
