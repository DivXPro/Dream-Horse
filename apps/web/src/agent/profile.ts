import { AGENT_PROFILE_PREFERENCE_KEY, DEFAULT_AGENT_PROFILE, parseAgentProfile } from '@dreamloom/agent-runtime/profile'
import type { AgentProfile } from '@dreamloom/agent-runtime/profile'
import type { AgentClientConfig } from './api.js'

export { agentDisplayName, AGENT_AVATAR_IDS, DEFAULT_AGENT_PROFILE, parseAgentProfile } from '@dreamloom/agent-runtime/profile'
export type { AgentProfile } from '@dreamloom/agent-runtime/profile'

function profileUrl(config: AgentClientConfig): string {
  return `${config.baseUrl}/dramas/${encodeURIComponent(config.dramaId)}/preferences/${encodeURIComponent(AGENT_PROFILE_PREFERENCE_KEY)}`
}

export async function getAgentProfile(config: AgentClientConfig): Promise<AgentProfile> {
  const response = await config.fetchFn(profileUrl(config))
  if (!response.ok) return DEFAULT_AGENT_PROFILE
  const body = (await response.json()) as { value?: unknown }
  return parseAgentProfile(body.value)
}

export async function saveAgentProfile(config: AgentClientConfig, profile: AgentProfile): Promise<void> {
  const response = await config.fetchFn(profileUrl(config), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ value: profile }),
  })
  if (!response.ok) throw new Error(`Failed to save agent profile: ${response.status}`)
}
