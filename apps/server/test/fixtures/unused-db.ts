import type { Db } from '../../src/db/index.js'

/**
 * 测试守卫:agent 工具不得直写数据库(AGENTS.md 双形态规则),
 * 一切业务操作走 AgentApi 端口。任何属性访问即抛错。
 */
export const unusedDb: Db = new Proxy({} as Db, {
  get() {
    throw new Error('agent 工具不允许直写数据库,请走 AgentApi 端口')
  },
})
