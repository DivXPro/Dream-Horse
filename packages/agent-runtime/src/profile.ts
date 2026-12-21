export const AGENT_PROFILE_PREFERENCE_KEY = 'agent:profile'
export const AGENT_AVATAR_IDS = Array.from({ length: 16 }, (_, index) => `agent-${String(index + 1).padStart(2, '0')}`)
export type AgentProfile = { name: string; avatarId: string }
export const DEFAULT_AGENT_PROFILE: AgentProfile = { name: 'DreamHorse', avatarId: 'agent-01' }

export function agentDisplayName(name: string, locale: string): string {
  return name === DEFAULT_AGENT_PROFILE.name && locale.startsWith('zh') ? '梦马' : name
}

export function parseAgentProfile(value: unknown): AgentProfile {
  if (typeof value !== 'object' || value === null) return DEFAULT_AGENT_PROFILE
  const profile = value as Partial<AgentProfile>
  const name = typeof profile.name === 'string' ? profile.name.trim() : ''
  if (!name || typeof profile.avatarId !== 'string' || !AGENT_AVATAR_IDS.includes(profile.avatarId)) return DEFAULT_AGENT_PROFILE
  // Profiles saved with the former built-in name keep their chosen avatar.
  const displayName = name === 'Dream Loom' ? DEFAULT_AGENT_PROFILE.name : name
  return { name: displayName.slice(0, 40), avatarId: profile.avatarId }
}
