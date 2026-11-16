import { eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { DramaMedium } from '@dreamloom/script-core'
import type { Db } from './db/index.js'
import { dramas } from './db/schema.js'
import { LOCAL_USER_ID } from './identity.js'

/** 注册一个剧目(幂等)。SaaS 形态下由建剧目路由/开通流程调用。 */
export async function registerDrama(
  db: Db,
  id: string,
  name = id,
  userId = LOCAL_USER_ID,
  medium: DramaMedium = 'series',
): Promise<void> {
  const existing = await db.select({ id: dramas.id }).from(dramas).where(eq(dramas.id, id))
  if (existing.length > 0) return
  await db.insert(dramas).values({ id, userId, name, medium, createdAt: Date.now() })
}

/** 当前请求的租户上下文:已校验的剧目 + 当前身份(单机=固定本地用户)。 */
export type Tenant = { dramaId: string; userId: string }

declare module 'fastify' {
  interface FastifyRequest {
    /** 由 tenancy 钩子挂载;不带 :dramaId 的路由(如 /api/health)为 null。 */
    tenant: Tenant | null
  }
}

/** 读取当前请求的租户;/api/dramas/:dramaId/** 路由以外调用是程序错误。 */
export function requireTenant(request: FastifyRequest): Tenant {
  if (request.tenant === null) {
    throw new Error('tenant is only available on /api/dramas/:dramaId routes')
  }
  return request.tenant
}

/**
 * 统一的剧目校验 + 身份挂载钩子(preHandler,对 inject 调用同样生效):
 * 未注册的 :dramaId 返回 404 DRAMA_NOT_FOUND;合法请求挂载 tenant。
 * 唯一例外是 global Stage 资源的只读 GET;全局写入仍只走显式发布/导入路由。
 * 路由经 requireTenant 取用——SaaS 形态的认证、成员校验、配额、审计都挂这里。
 */
export function registerTenancyHook(app: FastifyInstance, db: Db): void {
  app.decorateRequest('tenant', null)
  app.addHook('preHandler', async (request, reply) => {
    const dramaId = (request.params as { dramaId?: string }).dramaId
    if (dramaId === undefined) return
    const isGlobalStageRead = dramaId === 'global'
      && request.method === 'GET'
      && /^\/api\/dramas\/global\/(?:scenes3d|stage-library)(?:\/|$)/.test(request.url)
    if (isGlobalStageRead) {
      request.tenant = { dramaId, userId: LOCAL_USER_ID }
      return
    }
    const found = await db
      .select({ id: dramas.id })
      .from(dramas)
      .where(eq(dramas.id, dramaId))
    if (found.length === 0) {
      return reply.code(404).send({
        error: { code: 'DRAMA_NOT_FOUND', message: `drama not found: ${dramaId}` },
      })
    }
    request.tenant = { dramaId, userId: LOCAL_USER_ID }
  })
}
