import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { LOCAL_USER_ID } from '../identity.js'
import { users } from '../db/schema.js'

/**
 * Account facade. The standalone build exposes a fixed local user; a SaaS
 * deployment replaces this route with the authenticated session/user. The
 * DTO is deliberately stable so the account menu and future billing UI do not
 * need to change when auth lands.
 */
export type AccountInfo = {
  mode: 'local' | 'cloud'
  authenticated: boolean
  user: { id: string; name: string; avatarUrl: string | null }
  plan: { id: string; label: string; status: 'active' | 'inactive' }
  features: { billing: boolean; signOut: boolean; managePlan: boolean }
  billingUrl: string | null
  helpUrl: string | null
  usage: { label: string; detail: string } | null
}

export function accountRoutes(app: FastifyInstance) {
  app.get('/api/account', async (): Promise<AccountInfo> => {
    const rows = await app.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.id, LOCAL_USER_ID))
      .limit(1)
    const user = rows[0]
    return {
      mode: 'local',
      authenticated: false,
      user: {
        id: user?.id ?? LOCAL_USER_ID,
        name: user?.name ?? '本地用户',
        avatarUrl: null,
      },
      plan: { id: 'local', label: '本地版', status: 'active' },
      features: { billing: false, signOut: false, managePlan: false },
      billingUrl: null,
      helpUrl: null,
      usage: null,
    }
  })

  app.post('/api/account/sign-out', async (_request, reply) => {
    return reply.code(400).send({
      error: {
        code: 'ACCOUNT_NOT_CONFIGURED',
        message: '当前是本地版，没有可退出的账号',
      },
    })
  })
}
