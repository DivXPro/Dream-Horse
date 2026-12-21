import type { AgentLlmEnvConfig } from './agent/llm/types.js'
import { AGENT_DELEGATION_HEADER } from './delegation.js'

export function parseAgentOrigin(value: string): URL {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Agent service and system URLs must be HTTP(S) origins')
  }
  return url
}

export function createDelegatedFetch(origin: URL, token: string, defaultSignal?: AbortSignal): typeof fetch {
  const target = parseAgentOrigin(origin.href).origin
  return (input, init) => {
    if (!(input instanceof URL) || input.origin !== target || input.username || input.password) {
      throw new Error('Agent credentials are restricted to the configured service origin')
    }
    const headers = new Headers(init?.headers)
    headers.set(AGENT_DELEGATION_HEADER, token)
    return fetch(input, {
      ...init,
      headers,
      redirect: 'error',
      ...(defaultSignal && !init?.signal ? { signal: defaultSignal } : {}),
    })
  }
}

export function agentProviderCatalog(config: AgentLlmEnvConfig) {
  return {
    providers: [...config.providers.values()].map(({ id, label, capabilities }) => ({
      id, ...(label ? { label } : {}), capabilities,
    })),
    defaultProvider: config.defaultProvider ?? null,
  }
}
