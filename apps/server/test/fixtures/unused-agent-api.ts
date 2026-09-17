import type { AgentApi } from '../../src/agent/tools/api.js'

/**
 * Stub for tests of tools that never touch the AgentApi port (the legacy
 * drizzle-direct tools). Required by AgentToolContext typing; any actual
 * call fails loudly instead of silently passing.
 */
export const unusedAgentApi: AgentApi = new Proxy({} as AgentApi, {
  get: () => () => {
    throw new Error('agentApi is not used by the tools under test')
  },
})
