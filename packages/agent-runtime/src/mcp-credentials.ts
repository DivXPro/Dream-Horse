import { z } from 'zod'

const credentialsSchema = z.object({
  accessToken: z.string().min(1),
  accessTokenExpiresAt: z.number().int().positive(),
  refreshToken: z.string().min(1),
  refreshTokenExpiresAt: z.number().int().positive(),
  tokenType: z.literal('Bearer'),
})

export type McpCredentials = z.infer<typeof credentialsSchema>

function mcpEndpoint(value: URL | string): URL {
  const url = new URL(value)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
    || !url.pathname.endsWith('/mcp')) {
    throw new Error('Expected a DreamHorse MCP endpoint URL')
  }
  return url
}

async function credentialsFrom(response: Response, action: 'issuance' | 'refresh'): Promise<McpCredentials> {
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`MCP credential ${action} failed (HTTP ${response.status})`)
  }
  return credentialsSchema.parse(await response.json())
}

export async function issueMcpCredentials(
  mcpUrl: URL | string,
  authenticatedFetch: typeof fetch,
): Promise<McpCredentials> {
  const response = await authenticatedFetch(`${mcpEndpoint(mcpUrl).href}/credentials`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    redirect: 'error',
  })
  return credentialsFrom(response, 'issuance')
}

export function createMcpCredentialFetch(options: {
  mcpUrl: URL | string
  credentials: McpCredentials
  onCredentialsChanged?: (credentials: McpCredentials) => void | Promise<void>
  fetch?: typeof fetch
}): typeof fetch {
  const endpoint = mcpEndpoint(options.mcpUrl).href
  const fetchRequest = options.fetch ?? globalThis.fetch
  let credentials = credentialsSchema.parse(options.credentials)
  let refreshing: Promise<void> | undefined

  async function refreshCredentials() {
    const response = await fetchRequest(`${endpoint}/credentials/refresh`, {
      method: 'POST',
      headers: { authorization: `Bearer ${credentials.refreshToken}` },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    })
    credentials = await credentialsFrom(response, 'refresh')
    await options.onCredentialsChanged?.({ ...credentials })
  }

  return async (input, init) => {
    const request = new Request(input, init)
    if (request.url !== endpoint) throw new Error('Credentials are restricted to the configured MCP endpoint')
    request.signal.throwIfAborted()
    const now = Date.now()
    if (credentials.refreshTokenExpiresAt <= now) throw new Error('MCP credential grant has expired')
    const shouldRefresh = credentials.accessTokenExpiresAt <= now
      || (credentials.accessTokenExpiresAt - now <= 60_000 && credentials.accessTokenExpiresAt < credentials.refreshTokenExpiresAt)
    if (refreshing || shouldRefresh) {
      refreshing ??= refreshCredentials().finally(() => { refreshing = undefined })
      await refreshing
      request.signal.throwIfAborted()
    }

    const headers = new Headers(request.headers)
    headers.set('authorization', `Bearer ${credentials.accessToken}`)
    return fetchRequest(request, { headers, redirect: 'error' })
  }
}
