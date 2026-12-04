const MiB = 1024 * 1024
const redirectStatuses = new Set([301, 302, 303, 307, 308])
const releaseHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com'])
const releasePath = /^\/github-production-release-asset(?:-2e65be)?\/[0-9]+\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

const formats = {
  catalog: { limit: 2 * MiB, timeout: 8_000, types: ['application/json', 'text/plain', 'application/octet-stream'] },
  plugin: { limit: 32 * MiB, timeout: 30_000, types: ['application/gzip', 'application/x-gzip', 'application/octet-stream'] },
  runtime: {
    limit: 8 * MiB, timeout: 30_000,
    types: ['text/javascript', 'application/javascript', 'text/plain', 'application/octet-stream'],
  },
}

type Artifact = keyof typeof formats

export function githubRepositoryFromEnv(env: Record<string, string | undefined>): string | undefined {
  if (env['INTERACTION_PLUGIN_REGISTRY_ENABLED']?.trim() === '0') return undefined
  const repository = env['INTERACTION_PLUGIN_REGISTRY_REPO']?.trim() || 'DivXPro/Dream-Horse-Plugins'
  const [owner, name, extra] = repository.split('/')
  if (!owner || !name || extra !== undefined || !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(owner)
    || !/^[a-z0-9_.-]{1,100}$/i.test(name) || name === '.' || name === '..') {
    throw new Error('Invalid INTERACTION_PLUGIN_REGISTRY_REPO. Expected GitHub owner/repository.')
  }
  return repository
}

export function releaseLimit(kind: 'plugin' | 'runtime'): number {
  return formats[kind].limit
}

function releaseRedirect(location: string | null, from: string): string {
  if (!location) throw new Error('Missing GitHub release redirect')
  const target = new URL(location, from)
  if (target.protocol !== 'https:' || target.port || target.username || target.password || target.hash
    || !releaseHosts.has(target.hostname) || !releasePath.test(target.pathname)) {
    throw new Error('Unexpected GitHub release redirect')
  }
  return target.href
}

async function cancelBody(body: ReadableStream<Uint8Array> | null) {
  await body?.cancel().catch(() => {})
}

async function readBody(response: Response, format: (typeof formats)[Artifact]): Promise<Buffer> {
  const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  const length = response.headers.get('content-length')
  if (!response.body || !type || !format.types.includes(type)
    || (length !== null && (!/^\d+$/.test(length) || Number(length) > format.limit))) {
    await cancelBody(response.body)
    throw new Error('Unexpected GitHub response type or size')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.byteLength
      if (size > format.limit) throw new Error('GitHub response exceeds size limit')
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}

export async function fetchArtifact(fetcher: typeof fetch, url: string, kind: Artifact, bypassCache = false): Promise<Buffer> {
  const format = formats[kind]
  const signal = AbortSignal.timeout(format.timeout)
  const headers = { 'accept-encoding': 'identity', ...(bypassCache && { 'cache-control': 'no-cache' }) }
  for (let redirects = 0; ; redirects += 1) {
    const response = await fetcher(url, { redirect: 'manual', signal, headers })
    if (response.status === 200) return readBody(response, format)
    await cancelBody(response.body)
    if (kind === 'catalog' || redirects >= 2 || !redirectStatuses.has(response.status)) {
      throw new Error(`GitHub ${kind} request failed (${response.status})`)
    }
    url = releaseRedirect(response.headers.get('location'), url)
  }
}
