import { and, eq, gt, lte } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { KeyObject } from 'node:crypto'
import type { McpCredentials } from '@dreamloom/agent-runtime/mcp-credentials'
import { agentMcpRoute } from '../agent/delegated-routes.js'
import type { McpCredentialStore } from '../agent/mcp-credentials.js'
import {
  createMcpClientRegistry, mcpOAuthGrantTypes, mcpOAuthScope, mcpResourceMetadataPrefix,
  mcpResourcePath, newOAuthSecret, oauthDigest, parseMcpResource,
} from '../agent/mcp-oauth.js'
import { AgentSessionsStore } from '../agent/sessions.js'
import { agentMcpOAuthRequests } from '../db/schema.js'
import type { PrincipalProvider } from '../identity.js'
import { dramaRoleFor } from '../tenancy.js'

const authorizePath = '/oauth/authorize'
const tokenPath = '/oauth/token'
const registerPath = '/oauth/register'
const formType = 'application/x-www-form-urlencoded'
const requestLifetime = 5 * 60_000
const secretPattern = /^[A-Za-z0-9_-]{43}$/
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/

declare module 'fastify' {
  interface FastifyContextConfig {
    mcpOAuth?: true
  }
}

function paramsFrom(value: string) {
  const params = new URLSearchParams(value)
  return new Set(params.keys()).size === params.size ? params : null
}

function formParams(request: FastifyRequest) {
  return request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() === formType
    && typeof request.body === 'string' ? paramsFrom(request.body) : null
}

function oauthError(reply: FastifyReply, error: string, status = 400) {
  return reply.code(status).send({ error })
}

function authorizationRedirect(reply: FastifyReply, redirectUri: string, state: string | null, result: Record<string, string>) {
  const callback = new URL(redirectUri)
  for (const [key, value] of Object.entries(result)) callback.searchParams.set(key, value)
  if (state !== null) callback.searchParams.set('state', state)
  return reply.redirect(callback.href, 303)
}

const escapeHtml = (value: string) => value
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

function consentPage(ticket: string, client: string, callback: string, dramaId: string, sessionId: string, role: string) {
  const access = role === 'viewer' ? 'read access' : 'read and write access'
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Connect to DreamHorse</title>
<main><h1>Connect to DreamHorse</h1>
<p><strong>${escapeHtml(client)}</strong> requests access to DreamHorse tools for this session.
Your current drama role allows ${access}. Tool permissions follow your drama role.</p>
<dl><dt>Drama</dt><dd>${escapeHtml(dramaId)}</dd>
<dt>Session</dt><dd>${escapeHtml(sessionId)}</dd>
<dt>Callback host</dt><dd>${escapeHtml(new URL(callback).host)}</dd></dl>
<form method="post" action="${authorizePath}">
<input type="hidden" name="ticket" value="${ticket}">
<button name="decision" value="allow">Allow access</button>
<button name="decision" value="deny">Deny access</button>
</form></main></html>`
}

function sendTokens(reply: FastifyReply, credentials: McpCredentials | null, refresh: boolean) {
  if (!credentials) return oauthError(reply, 'invalid_grant')
  return reply.send({
    access_token: credentials.accessToken,
    token_type: credentials.tokenType,
    expires_in: Math.max(0, Math.floor((credentials.accessTokenExpiresAt - Date.now()) / 1000)),
    ...(refresh ? { refresh_token: credentials.refreshToken } : {}),
    scope: mcpOAuthScope,
  })
}

export function registerMcpOAuthRoutes(
  app: FastifyInstance,
  origin: string,
  principalProvider: PrincipalProvider,
  credentials: McpCredentialStore,
  privateKey: KeyObject,
) {
  const db = app.db
  const sessions = new AgentSessionsStore(db)
  const clients = createMcpClientRegistry(origin, privateKey)
  const options = { config: { mcpOAuth: true as const }, bodyLimit: 16 * 1024 }
  const bindingFor = (clientId: string, resource: string) => oauthDigest(JSON.stringify([clientId, resource]))
  const activeRequest = (requestHash: string, approved: boolean) => and(
    eq(agentMcpOAuthRequests.requestHash, requestHash),
    eq(agentMcpOAuthRequests.approved, approved),
    gt(agentMcpOAuthRequests.expiresAt, Date.now()),
  )

  async function sessionRole(dramaId: string, userId: string, sessionId: string) {
    const role = await dramaRoleFor(db, dramaId, userId)
    return role && await sessions.get(dramaId, userId, sessionId) ? role : null
  }

  app.addContentTypeParser(formType, { parseAs: 'string' }, (_request, body, done) => done(null, body))
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('cache-control', 'no-store').header('pragma', 'no-cache').header('referrer-policy', 'no-referrer')
  })

  app.get<{ Params: { dramaId: string; sessionId: string } }>(
    `${mcpResourceMetadataPrefix}${agentMcpRoute}`, options, async ({ params: { dramaId, sessionId } }) => ({
      resource: origin + mcpResourcePath(dramaId, sessionId),
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
      scopes_supported: [mcpOAuthScope],
    }),
  )

  app.get('/.well-known/oauth-authorization-server', options, async () => ({
    issuer: origin,
    authorization_endpoint: origin + authorizePath,
    token_endpoint: origin + tokenPath,
    registration_endpoint: origin + registerPath,
    response_types_supported: ['code'],
    grant_types_supported: mcpOAuthGrantTypes,
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [mcpOAuthScope],
  }))

  app.post(registerPath, options, async (request, reply) => {
    const client = clients.register(request.body)
    return client ? reply.code(201).send(client) : oauthError(reply, 'invalid_client_metadata')
  })

  app.get(authorizePath, options, async (request, reply) => {
    const principal = await principalProvider.resolve(request)
    if (principal.actorType !== 'user') return oauthError(reply, 'access_denied', 403)
    const queryStart = request.url.indexOf('?')
    const params = paramsFrom(queryStart < 0 ? '' : request.url.slice(queryStart + 1))
    const clientId = params?.get('client_id')
    const client = clients.get(clientId ?? null)
    const redirectUri = params?.get('redirect_uri')
    if (!params || !clientId || !client || !redirectUri || !client.redirect_uris.includes(redirectUri)) {
      return oauthError(reply, 'invalid_request')
    }
    const state = params.get('state')
    if (state && state.length > 1024) return oauthError(reply, 'invalid_request')
    const fail = (error: string) => authorizationRedirect(reply, redirectUri, state, { error })
    const resource = params.get('resource')
    const target = parseMcpResource(origin, resource)
    const challenge = params.get('code_challenge')
    const scope = params.get('scope')
    if (params.get('response_type') !== 'code') return fail('unsupported_response_type')
    if (params.get('code_challenge_method') !== 'S256' || !challenge || !secretPattern.test(challenge)) {
      return fail('invalid_request')
    }
    if (!target || !resource) return fail('invalid_target')
    if (scope !== null && scope !== mcpOAuthScope) return fail('invalid_scope')

    const { userId, scopes } = principal
    const { dramaId, sessionId } = target
    const role = await sessionRole(dramaId, userId, sessionId)
    if (!role) return oauthError(reply, 'access_denied', 404)
    const ticket = newOAuthSecret()
    const now = Date.now()
    await db.delete(agentMcpOAuthRequests).where(lte(agentMcpOAuthRequests.expiresAt, now))
    await db.insert(agentMcpOAuthRequests).values({
      requestHash: oauthDigest(ticket), dramaId, userId, sessionId, scopes, challenge, state,
      binding: bindingFor(clientId, resource), redirectUri, approved: false, expiresAt: now + requestLifetime,
    })
    return reply.header('referrer-policy', 'same-origin')
      .header('content-security-policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'")
      .type('text/html; charset=utf-8').send(consentPage(ticket, client.client_name ?? 'MCP client', redirectUri, dramaId, sessionId, role))
  })

  app.post(authorizePath, options, async (request, reply) => {
    if (request.headers.origin !== origin) return oauthError(reply, 'access_denied', 403)
    const principal = await principalProvider.resolve(request)
    if (principal.actorType !== 'user') return oauthError(reply, 'access_denied', 403)
    const params = formParams(request)
    const ticket = params?.get('ticket')
    const decision = params?.get('decision')
    if (!ticket || !secretPattern.test(ticket) || (decision !== 'allow' && decision !== 'deny')) {
      return oauthError(reply, 'invalid_request')
    }
    const [flow] = await db.select().from(agentMcpOAuthRequests).where(activeRequest(oauthDigest(ticket), false))
    if (!flow) return oauthError(reply, 'invalid_request')
    if (flow.userId !== principal.userId) return oauthError(reply, 'access_denied', 404)
    const { dramaId, userId, sessionId, redirectUri, state } = flow
    if (!await sessionRole(dramaId, userId, sessionId)) return oauthError(reply, 'access_denied', 404)
    const take = and(activeRequest(flow.requestHash, false), eq(agentMcpOAuthRequests.userId, userId))
    const returning = { requestHash: agentMcpOAuthRequests.requestHash }
    if (decision === 'deny') {
      const [removed] = await db.delete(agentMcpOAuthRequests).where(take).returning(returning)
      return removed ? authorizationRedirect(reply, redirectUri, state, { error: 'access_denied' }) : oauthError(reply, 'invalid_request')
    }
    const code = newOAuthSecret()
    const [approved] = await db.update(agentMcpOAuthRequests).set({
      requestHash: oauthDigest(code), approved: true, scopes: principal.scopes, state: null, expiresAt: Date.now() + requestLifetime,
    }).where(take).returning(returning)
    return approved ? authorizationRedirect(reply, redirectUri, state, { code }) : oauthError(reply, 'invalid_request')
  })

  app.post(tokenPath, options, async (request, reply) => {
    const params = formParams(request)
    if (!params) return oauthError(reply, 'invalid_request')
    const clientId = params.get('client_id')
    const client = clients.get(clientId)
    if (!clientId || !client || request.headers.authorization || params.has('client_secret')) {
      return oauthError(reply, 'invalid_client')
    }
    const resource = params.get('resource')
    const target = parseMcpResource(origin, resource)
    if (!resource || !target) return oauthError(reply, 'invalid_target')
    const binding = bindingFor(clientId, resource)
    const grantType = params.get('grant_type')
    const scope = params.get('scope')
    if (scope !== null && scope !== mcpOAuthScope) return oauthError(reply, 'invalid_scope')
    const canRefresh = client.grant_types?.includes('refresh_token') ?? false
    if (grantType === 'authorization_code') {
      const code = params.get('code')
      const verifier = params.get('code_verifier')
      if (!code || !secretPattern.test(code) || !verifier || !verifierPattern.test(verifier)) {
        return oauthError(reply, 'invalid_grant')
      }
      const codeHash = oauthDigest(code)
      const [grant] = await db.select().from(agentMcpOAuthRequests).where(and(
        activeRequest(codeHash, true), eq(agentMcpOAuthRequests.binding, binding),
        eq(agentMcpOAuthRequests.dramaId, target.dramaId), eq(agentMcpOAuthRequests.sessionId, target.sessionId),
      ))
      if (!grant || grant.redirectUri !== params.get('redirect_uri') || grant.challenge !== oauthDigest(verifier)
        || !await sessionRole(grant.dramaId, grant.userId, grant.sessionId)) return oauthError(reply, 'invalid_grant')
      const { dramaId, userId, sessionId, scopes } = grant
      const issued = await credentials.issueOAuth({ dramaId, userId, sessionId, scopes }, codeHash, resource, canRefresh ? binding : null)
      return sendTokens(reply, issued, canRefresh)
    }
    if (grantType === 'refresh_token') {
      if (!canRefresh) return oauthError(reply, 'unauthorized_client')
      const grant = await credentials.findOAuthRefreshGrant(params.get('refresh_token') ?? undefined, binding, target.dramaId, target.sessionId)
      if (!grant || !await sessionRole(grant.dramaId, grant.userId, grant.sessionId)) return oauthError(reply, 'invalid_grant')
      return sendTokens(reply, await credentials.rotateOAuth(grant, resource), true)
    }
    return oauthError(reply, grantType === null ? 'invalid_request' : 'unsupported_grant_type')
  })
}
