import { and, eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AsyncLocalStorage } from 'node:async_hooks'
import type { CameraAgentScope, DramaMedium, DramaPrimaryLanguage } from '@dreamloom/script-core'
import { AGENT_DELEGATION_HEADER } from '@dreamloom/agent-runtime/delegation'
import type { createAgentDelegationVerifier } from '@dreamloom/agent-runtime/delegation'
import {
  agentMcpCredentialsRoute, agentMcpRefreshRoute, agentMcpRoute, cameraExportRoute, cameraSceneDuplicateRoute, cameraScenesRoute,
  isDelegatedAgentRoute, isDelegatedCameraStudioRoute,
} from './agent/delegated-routes.js'
import type { InjectedAgentRequest } from './agent/tools/api.js'
import type { McpCredentialStore } from './agent/mcp-credentials.js'
import { mcpOAuthScope, mcpResourceMetadataPrefix, mcpResourcePath } from './agent/mcp-oauth.js'
import { AgentSessionsStore } from './agent/sessions.js'
import type { Db } from './db/index.js'
import { writeDbBatch } from './db/index.js'
import { dramaMembers, dramaSnapshot, dramas } from './db/schema.js'
import { createLocalPrincipalProvider, LOCAL_USER_ID, requestIdFrom } from './identity.js'
import type { Principal, PrincipalProvider, RequestContext } from './identity.js'

export const stageSceneRoute = '/api/dramas/:dramaId/scenes3d/:sceneId'
export const stageSessionRoute = `${stageSceneRoute}/sessions`
export const stageProtocolRoute = `${stageSceneRoute}/protocol`
export const productionPositionRoute = '/api/dramas/:dramaId/production-position'

/** 注册一个剧目(幂等)。SaaS 形态下由建剧目路由/开通流程调用。 */
export async function registerDrama(
  db: Db,
  id: string,
  name = id,
  userId = LOCAL_USER_ID,
  medium: DramaMedium = 'series',
  primaryLanguage: DramaPrimaryLanguage | null = null,
  createdAt = Date.now(),
  initialSnapshot?: Omit<typeof dramaSnapshot.$inferInsert, 'dramaId'>,
): Promise<void> {
  const create = db.insert(dramas).values({ id, userId, name, medium, primaryLanguage, createdAt })
    .onConflictDoNothing({ target: dramas.id })
    .returning({ id: dramas.id })
  await writeDbBatch(db, create, [
    db.insert(dramaMembers).values({ dramaId: id, userId, role: 'owner', createdAt: Date.now() }),
    ...(initialSnapshot ? [db.insert(dramaSnapshot).values({ ...initialSnapshot, dramaId: id })] : []),
  ])
}

/** 当前请求的租户上下文:已校验的剧目 + 当前身份(单机=固定本地用户)。 */
export type Tenant = RequestContext & { userId: string }

declare module 'fastify' {
  interface FastifyInstance {
    principalDelegation: AsyncLocalStorage<InjectedAgentRequest>
  }
  interface FastifyRequest {
    principal: Principal | null
    agentDelegated: boolean
    cameraTurnIsActive: (() => Promise<boolean>) | null
    mcpRefreshGrant: Awaited<ReturnType<McpCredentialStore['findRefreshGrant']>>
    /** 由 tenancy 钩子挂载;不带 :dramaId 的路由(如 /api/health)为 null。 */
    tenant: Tenant | null
  }
}

export function requirePrincipal(request: FastifyRequest): Principal {
  if (request.principal === null) throw new Error('principal has not been resolved')
  return request.principal
}

export async function dramaRoleFor(db: Db, dramaId: string, userId: string): Promise<Tenant['role'] | null> {
  const [member] = await db.select({ role: dramaMembers.role }).from(dramaMembers)
    .innerJoin(dramas, eq(dramaMembers.dramaId, dramas.id))
    .where(and(eq(dramaMembers.dramaId, dramaId), eq(dramaMembers.userId, userId)))
  const role = member?.role
  return role === 'owner' || role === 'editor' || role === 'viewer' ? role : null
}

export async function canEditCameraSession(db: Db, sessions: AgentSessionsStore, scope: CameraAgentScope): Promise<boolean> {
  const [role, session] = await Promise.all([
    dramaRoleFor(db, scope.dramaId, scope.userId),
    sessions.get(scope.dramaId, scope.userId, scope.sessionId),
  ])
  return !!session && (role === 'owner' || role === 'editor')
}

/** 读取当前请求的租户;/api/dramas/:dramaId/** 路由以外调用是程序错误。 */
export function requireTenant(request: FastifyRequest): Tenant {
  if (request.tenant === null) {
    throw new Error('tenant is only available on /api/dramas/:dramaId routes')
  }
  return request.tenant
}

function forbiddenAgentScope(reply: FastifyReply) {
  return reply.code(403).send({ error: { code: 'AGENT_SCOPE_FORBIDDEN', message: 'request is outside the delegated Agent scope' } })
}

/**
 * 统一的剧目校验 + 身份挂载钩子(preHandler,对 inject 调用同样生效):
 * 未注册的 :dramaId 返回 404 DRAMA_NOT_FOUND;合法请求挂载 tenant。
 * 唯一例外是 global Stage 资源的只读 GET;全局写入仍只走显式发布/导入路由。
 * 路由经 requireTenant 取用——SaaS 形态的认证、成员校验、配额、审计都挂这里。
 */
export function registerTenancyHook(
  app: FastifyInstance,
  db: Db,
  principalProvider: PrincipalProvider = createLocalPrincipalProvider(),
  verifyAgent?: ReturnType<typeof createAgentDelegationVerifier>,
  mcpCredentials?: McpCredentialStore,
  oauthOrigin?: string,
  isCameraTurnActive?: (turnId: string, scope: CameraAgentScope) => boolean,
): void {
  const sessions = new AgentSessionsStore(db)
  app.decorateRequest('principal', null)
  app.decorateRequest('tenant', null)
  app.decorateRequest('agentDelegated', false)
  app.decorateRequest('cameraTurnIsActive', null)
  app.decorateRequest('mcpRefreshGrant', null)
  app.addHook('preHandler', async (request, reply) => {
    if (request.routeOptions.config.mcpOAuth) return
    const { dramaId, sessionId } = request.params as { dramaId?: string; sessionId?: string }
    const route = request.routeOptions.url
    const token = request.headers[AGENT_DELEGATION_HEADER]
    const isMcpCredentials = route === agentMcpCredentialsRoute || route === agentMcpRefreshRoute
    if (isMcpCredentials) reply.header('cache-control', 'no-store')
    let principal: Principal
    let delegatedSessionId: string | undefined
    let cameraTurnId: string | undefined
    if (route === agentMcpRefreshRoute) {
      const bearer = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1]
      const grant = await mcpCredentials?.findRefreshGrant(bearer, dramaId, sessionId)
      if (!grant) return invalidMcpRefresh(reply)
      request.mcpRefreshGrant = grant
      principal = { userId: grant.userId, actorType: 'agent', scopes: grant.scopes }
    } else if (route === agentMcpRoute) {
      if (request.headers.origin !== undefined) return reply.code(403).send()
      const bearer = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1]
      const grant = verifyAgent?.(bearer, 'mcp-client')
      const path = dramaId && sessionId ? mcpResourcePath(dramaId, sessionId) : undefined
      if (!grant || (grant.resource !== undefined && (!oauthOrigin || !path || grant.resource !== oauthOrigin + path))) {
        const authenticate = oauthOrigin && path
          ? `Bearer resource_metadata="${oauthOrigin}${mcpResourceMetadataPrefix}${path}", scope="${mcpOAuthScope}"${bearer ? ', error="invalid_token"' : ''}`
          : 'Bearer'
        return reply.header('www-authenticate', authenticate).code(401)
          .send({ error: { code: 'INVALID_MCP_DELEGATION', message: 'valid MCP bearer token is required' } })
      }
      if (grant.dramaId !== dramaId || grant.sessionId !== sessionId) {
        return forbiddenAgentScope(reply)
      }
      principal = { userId: grant.userId, actorType: 'agent', scopes: grant.scopes ?? [] }
    } else if (token !== undefined) {
      const chatGrant = verifyAgent?.(token, 'app-api')
      const mcpGrant = chatGrant ? null : verifyAgent?.(token, 'mcp-app-api')
      const grant = chatGrant ?? mcpGrant
      if (!grant?.sessionId) {
        return reply.code(401).send({ error: { code: 'INVALID_AGENT_DELEGATION', message: 'valid Agent delegation is required' } })
      }
      if (grant.dramaId !== dramaId || (sessionId !== undefined && grant.sessionId !== sessionId)) {
        return forbiddenAgentScope(reply)
      }
      if (!isDelegatedAgentRoute(request.method, route, !!mcpGrant)) {
        if (!chatGrant?.cameraTurnId || !isCameraTurnActive || !isDelegatedCameraStudioRoute(request.method, route)) {
          return forbiddenAgentScope(reply)
        }
        cameraTurnId = chatGrant.cameraTurnId
      }
      delegatedSessionId = grant.sessionId
      principal = { userId: grant.userId, actorType: 'agent', scopes: grant.scopes ?? [] }
    } else {
      const injected = app.principalDelegation.getStore()
      if (injected?.sessionId !== undefined && sessionId !== undefined && injected.sessionId !== sessionId) {
        return forbiddenAgentScope(reply)
      }
      principal = injected?.principal ?? await principalProvider.resolve(request)
      if (request.method === 'POST' && dramaId && injected?.sessionId &&
          (route === cameraExportRoute || route === cameraSceneDuplicateRoute || route === cameraScenesRoute)) {
        const scope = { dramaId, userId: principal.userId, sessionId: injected.sessionId }
        request.cameraTurnIsActive = async () => await canEditCameraSession(db, sessions, scope) && !injected.signal?.aborted
      }
    }
    request.principal = principal
    if (dramaId === undefined) return
    const isRead = request.method === 'GET' || request.method === 'HEAD'
    const isGlobalStageRead = cameraTurnId === undefined
      && dramaId === 'global'
      && isRead
      && /^\/api\/dramas\/:dramaId\/(?:scenes3d|stage-library)(?:\/|$)/.test(route ?? '')
    const role = isGlobalStageRead ? 'viewer' : await dramaRoleFor(db, dramaId, principal.userId)
    if (!role) {
      return reply.code(404).send({
        error: { code: 'DRAMA_NOT_FOUND', message: `drama not found: ${dramaId}` },
      })
    }
    const isPersonalPositionWrite = route === productionPositionRoute && request.method === 'PUT'
    // The protocol route checks the request kind against its viewer allowlist.
    const isStageTransport = request.method === 'POST' && (route === stageSessionRoute || route === stageProtocolRoute)
    if (!isRead && role === 'viewer' && route !== agentMcpRoute && !isMcpCredentials && !isPersonalPositionWrite && !isStageTransport) {
      return reply.code(403).send({
        error: { code: 'DRAMA_WRITE_FORBIDDEN', message: 'drama editor role is required' },
      })
    }
    if (route === '/api/dramas/:dramaId' && !isRead && role !== 'owner') {
      return reply.code(403).send({
        error: { code: 'DRAMA_OWNER_REQUIRED', message: 'drama owner role is required' },
      })
    }
    if (delegatedSessionId !== undefined) {
      if (!await sessions.get(dramaId, principal.userId, delegatedSessionId)) {
        return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
      }
      if (cameraTurnId !== undefined) {
        const id = cameraTurnId
        const scope = { dramaId, userId: principal.userId, sessionId: delegatedSessionId }
        if (!isCameraTurnActive?.(id, scope)) return forbiddenAgentScope(reply)
        if (!isRead) {
          request.cameraTurnIsActive = async () => await canEditCameraSession(db, sessions, scope)
            && !!verifyAgent?.(token, 'app-api') && isCameraTurnActive(id, scope)
        }
      }
      request.agentDelegated = true
    }
    request.tenant = {
      principal,
      dramaId,
      userId: principal.userId,
      role,
      requestId: requestIdFrom(request),
    }
  })
}

export function invalidMcpRefresh(reply: import('fastify').FastifyReply) {
  return reply.header('www-authenticate', 'Bearer').code(401)
    .send({ error: { code: 'INVALID_MCP_REFRESH', message: 'valid MCP refresh token is required' } })
}
