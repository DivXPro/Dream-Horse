import { describe, expect, test } from 'vitest'
import { listAgentProviders } from './api.js'
import type { AgentClientConfig } from './api.js'

/**
 * window.fetch throws "Illegal invocation" when called with a `this` that is
 * not the window (e.g. as `cfg.fetchFn(...)`). This double enforces the same
 * semantics so the client can never regress to method-call style.
 */
function thisSensitiveFetch(this: unknown, input: RequestInfo | URL): Promise<Response> {
  if (this !== undefined) {
    return Promise.reject(new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation"))
  }
  return Promise.resolve(
    new Response(
      JSON.stringify({ providers: [{ id: 'deepseek', capabilities: { models: ['deepseek-flash'], toolCalling: true } }], defaultProvider: 'deepseek' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ),
  )
}

const cfg: AgentClientConfig = {
  baseUrl: '/api',
  workspaceId: 'workspace_dreamloom',
  fetchFn: thisSensitiveFetch as typeof fetch,
}

describe('agent api client', () => {
  test('calls fetchFn as a free function (window.fetch semantics)', async () => {
    const out = await listAgentProviders(cfg)
    expect(out.providers[0]?.id).toBe('deepseek')
  })

  test('builds the workspace-scoped url', async () => {
    let seen = ''
    const spy: typeof fetch = (input) => {
      seen = String(input)
      return Promise.resolve(new Response(JSON.stringify({ providers: [], defaultProvider: null }), { status: 200 }))
    }
    await listAgentProviders({ ...cfg, fetchFn: spy })
    expect(seen).toBe('/api/workspaces/workspace_dreamloom/agent/providers')
  })
})
