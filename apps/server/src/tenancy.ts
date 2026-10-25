import { eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Db } from './db/index.js'
import { workspaces } from './db/schema.js'
import { LOCAL_USER_ID } from './identity.js'

/** 注册一个工作区(幂等)。SaaS 形态下由建工作区路由/开通流程调用。 */
export async function registerWorkspace(
  db: Db,
  id: string,
  name = id,
  userId = LOCAL_USER_ID,
): Promise<void> {
  const existing = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, id))
  if (existing.length > 0) return
  await db.insert(workspaces).values({ id, userId, name, createdAt: Date.now() })
}

/** 当前请求的租户上下文:已校验的工作区 + 当前身份(单机=固定本地用户)。 */
export type Tenant = { workspaceId: string; userId: string }

declare module 'fastify' {
  interface FastifyRequest {
    /** 由 tenancy 钩子挂载;不带 :workspaceId 的路由(如 /api/health)为 null。 */
    tenant: Tenant | null
  }
}

/** 读取当前请求的租户;/api/workspaces/:workspaceId/** 路由以外调用是程序错误。 */
export function requireTenant(request: FastifyRequest): Tenant {
  if (request.tenant === null) {
    throw new Error('tenant is only available on /api/workspaces/:workspaceId routes')
  }
  return request.tenant
}

/**
 * 统一的工作区校验 + 身份挂载钩子(preHandler,对 inject 调用同样生效):
 * 未注册的 :workspaceId 返回 404 WORKSPACE_NOT_FOUND;合法请求挂载 tenant。
 * 唯一例外是 global Stage 资源的只读 GET;全局写入仍只走显式发布/导入路由。
 * 路由经 requireTenant 取用——SaaS 形态的认证、成员校验、配额、审计都挂这里。
 */
export function registerTenancyHook(app: FastifyInstance, db: Db): void {
  app.decorateRequest('tenant', null)
  app.addHook('preHandler', async (request, reply) => {
    const workspaceId = (request.params as { workspaceId?: string }).workspaceId
    if (workspaceId === undefined) return
    const isGlobalStageRead = workspaceId === 'global'
      && request.method === 'GET'
      && /^\/api\/workspaces\/global\/(?:scenes3d|stage-library)(?:\/|$)/.test(request.url)
    if (isGlobalStageRead) {
      request.tenant = { workspaceId, userId: LOCAL_USER_ID }
      return
    }
    const found = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
    if (found.length === 0) {
      return reply.code(404).send({
        error: { code: 'WORKSPACE_NOT_FOUND', message: `workspace not found: ${workspaceId}` },
      })
    }
    request.tenant = { workspaceId, userId: LOCAL_USER_ID }
  })
}
