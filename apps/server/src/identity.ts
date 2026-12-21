import { eq } from 'drizzle-orm'
import type { FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import type { Db } from './db/index.js'
import { users } from './db/schema.js'
import { LOCAL_USER_ID } from './local-user.js'

export { LOCAL_USER_ID } from './local-user.js'

export type ActorType = 'user' | 'agent' | 'service'

/** 可信调用身份。由入口适配器解析，不能由工具或客户端请求体自行指定。 */
export type Principal = {
  userId: string
  actorType: ActorType
  scopes: string[]
}

export interface PrincipalProvider {
  resolve(request: FastifyRequest): Promise<Principal>
}

export type RequestContext = {
  principal: Principal
  dramaId: string
  role: 'owner' | 'editor' | 'viewer'
  requestId: string
}

export const createLocalPrincipalProvider = (): PrincipalProvider => ({
  resolve: async () => ({
    userId: LOCAL_USER_ID,
    actorType: 'user',
    scopes: ['drama:read', 'drama:write'],
  }),
})

export function requestIdFrom(request: FastifyRequest): string {
  const provided = request.headers['x-request-id']
  return typeof provided === 'string' && provided.trim() ? provided.slice(0, 200) : randomUUID()
}

/** 播种本地用户(幂等);buildServer 启动时调用。 */
export async function ensureLocalUser(db: Db): Promise<void> {
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.id, LOCAL_USER_ID))
  if (existing.length > 0) return
  await db.insert(users).values({ id: LOCAL_USER_ID, name: '本地用户', createdAt: Date.now() })
}
