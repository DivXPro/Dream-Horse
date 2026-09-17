import { eq } from 'drizzle-orm'
import type { Db } from './db/index.js'
import { users } from './db/schema.js'

/**
 * 单机形态的隐式身份:固定本地用户。所有归属写入(userId 列)在单机版
 * 全部落这个用户;SaaS 形态下由认证中间件替换为真实用户,数据模型无需回填。
 * (见 docs/standalone-saas-compatibility.md Phase 1。)
 */
export const LOCAL_USER_ID = 'user_local'

/** 播种本地用户(幂等);buildServer 启动时调用。 */
export async function ensureLocalUser(db: Db): Promise<void> {
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.id, LOCAL_USER_ID))
  if (existing.length > 0) return
  await db.insert(users).values({ id: LOCAL_USER_ID, name: '本地用户', createdAt: Date.now() })
}
