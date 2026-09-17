import type { FastifyInstance } from 'fastify'
import { registerWorkspace } from '../../src/tenancy.js'

/**
 * 注册测试文件用到的全部工作区 id(tenancy 钩子对未注册 id 一律 404)。
 * 幂等;对同一文件里 buildServer 出的多个实例分别调用。
 */
export async function registerTestWorkspaces(app: FastifyInstance, ids: string[]): Promise<void> {
  for (const id of ids) await registerWorkspace(app.db, id)
}
