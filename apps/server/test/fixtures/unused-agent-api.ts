import type { AgentApi } from '@dreamloom/agent-runtime'

/**
 * Stub for tests of tools that do not call the AgentApi port.
 */
export const unusedAgentApi: AgentApi = new Proxy({} as AgentApi, {
  get: () => () => {
    throw new Error('agentApi is not used by the tools under test')
  },
})
