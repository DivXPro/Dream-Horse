import type { AgentClientConfig } from './api.js'

export const AGENT_AVATAR_IDS = Array.from({ length: 16 }, (_, index) => `agent-${String(index + 1).padStart(2, '0')}`)
export type AgentProfile = { name: string; avatarId: string }
export const DEFAULT_AGENT_PROFILE: AgentProfile = { name: 'Dream Loom', avatarId: 'agent-01' }

function profileUrl(config: AgentClientConfig): string {
  return `${config.baseUrl}/dramas/${encodeURIComponent(config.dramaId)}/preferences/${encodeURIComponent('agent:profile')}`
}

export function parseAgentProfile(value: unknown): AgentProfile {
  if (typeof value !== 'object' || value === null) return DEFAULT_AGENT_PROFILE
  const profile = value as Partial<AgentProfile>
  const name = typeof profile.name === 'string' ? profile.name.trim() : ''
  if (!name || typeof profile.avatarId !== 'string' || !AGENT_AVATAR_IDS.includes(profile.avatarId)) return DEFAULT_AGENT_PROFILE
  return { name: name.slice(0, 40), avatarId: profile.avatarId }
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
