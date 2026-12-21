import { describe, expect, test, vi } from 'vitest'
import type { AgentClientConfig } from './api.js'
import { DEFAULT_AGENT_PROFILE, getAgentProfile, saveAgentProfile } from './profile.js'

const config: AgentClientConfig = { baseUrl: '/api', dramaId: 'drama 1', fetchFn: fetch }

describe('agent profile persistence', () => {
  test('loads and validates the drama preference', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify({ value: { name: '  小织  ', avatarId: 'agent-13' } })))
    await expect(getAgentProfile({ ...config, fetchFn })).resolves.toEqual({ name: '小织', avatarId: 'agent-13' })
    expect(fetchFn).toHaveBeenCalledWith('/api/dramas/drama%201/preferences/agent%3Aprofile')
  })

  test('renames a saved default agent and retains its selected avatar', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify({ value: { name: 'Dream Loom', avatarId: 'agent-13' } })))
    await expect(getAgentProfile({ ...config, fetchFn })).resolves.toEqual({ name: 'DreamHorse', avatarId: 'agent-13' })
  })

  test('falls back when no profile exists or the avatar is not built in', async () => {
    const missing = vi.fn().mockResolvedValue(new Response(null, { status: 404 }))
    await expect(getAgentProfile({ ...config, fetchFn: missing })).resolves.toEqual(DEFAULT_AGENT_PROFILE)
    const invalid = vi.fn().mockResolvedValue(new Response(JSON.stringify({ value: { name: '  ', avatarId: 'https://example.com/a.svg' } })))
    await expect(getAgentProfile({ ...config, fetchFn: invalid })).resolves.toEqual(DEFAULT_AGENT_PROFILE)
  })

  test('saves name and built-in avatar to the server', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    await saveAgentProfile({ ...config, fetchFn }, { name: '小织', avatarId: 'agent-13' })
    expect(fetchFn).toHaveBeenCalledWith('/api/dramas/drama%201/preferences/agent%3Aprofile', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: { name: '小织', avatarId: 'agent-13' } }),
    })
  })
})
