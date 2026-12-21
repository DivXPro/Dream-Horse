import type { CustomProviderProtocol } from './types.js'

type Model = { id: string; name: string }
type Status = 'ready' | 'unauthorized' | 'unreachable' | 'unsupported' | 'incomplete' | 'needsModel' | 'keyRequired' | 'error'

export type CustomProviderProbe = {
  status: Status
  models?: Model[]
  model?: string
}

type Upstream = {
  protocol: CustomProviderProtocol
  baseUrl: string
  apiKey: string
}

type ResponseResult =
  | { status: 'ready'; body: Record<string, unknown> | unknown[] }
  | { status: 'unauthorized' | 'unreachable' | 'unsupported' | 'error' }

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_PAGES = 20
const MAX_MODELS = 5_000

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) return undefined
  const decoder = new TextDecoder()
  let size = 0
  let json = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) return JSON.parse(json + decoder.decode()) as unknown
      size += chunk.value.byteLength
      if (size > MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => {})
        return undefined
      }
      json += decoder.decode(chunk.value, { stream: true })
    }
  } catch {
    return undefined
  } finally {
    reader.releaseLock()
  }
}

async function request(
  upstream: Upstream,
  url: URL,
  signal: AbortSignal,
  body?: Record<string, unknown>,
): Promise<ResponseResult> {
  const auth = upstream.protocol === 'anthropic'
    ? { 'x-api-key': upstream.apiKey, 'anthropic-version': '2023-06-01' }
    : { authorization: `Bearer ${upstream.apiKey}` }
  let response: Response
  try {
    response = await fetch(url.href, {
      method: body ? 'POST' : 'GET',
      headers: { ...auth, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal,
    })
  } catch {
    return { status: 'unreachable' }
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {})
    if (response.status === 401 || response.status === 403) return { status: 'unauthorized' }
    if (!body && (response.status === 404 || response.status === 405 || response.status === 501)) {
      return { status: 'unsupported' }
    }
    return { status: 'error' }
  }
  const json = await readJson(response)
  if (signal.aborted) return { status: 'unreachable' }
  if (!body && Array.isArray(json)) return { status: 'ready', body: json }
  const record = objectValue(json)
  return record && !record['error'] ? { status: 'ready', body: record } : { status: 'error' }
}

function modelText(value: unknown): string | undefined {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return undefined
  const text = value.trim()
  return text && text.length <= 200 ? text : undefined
}

function catalogEntries(body: Record<string, unknown> | unknown[]): unknown[] | undefined {
  if (Array.isArray(body)) return body
  const { data, models } = body
  if (Array.isArray(models) && (!Array.isArray(data) || data.length === 0)) return models
  return Array.isArray(data) ? data : undefined
}

async function listModels(upstream: Upstream, signal: AbortSignal): Promise<CustomProviderProbe> {
  const url = new URL(`${upstream.baseUrl}/models`)
  const models = new Map<string, Model>()
  const cursors = new Set<string>()
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let result = await request(upstream, url, signal)
    if (page === 0 && result.status === 'unsupported' && upstream.protocol === 'openai' &&
      !/\/v\d/i.test(url.pathname)) {
      url.pathname = `${url.pathname.slice(0, -'/models'.length)}/v1/models`
      result = await request(upstream, url, signal)
    }
    if (result.status !== 'ready') return { status: page === 0 ? result.status : 'incomplete' }
    const items = catalogEntries(result.body)
    if (!items) return { status: page === 0 ? 'error' : 'incomplete' }
    for (const item of items) {
      const entry = objectValue(item)
      const id = modelText(entry?.['id']) ?? modelText(entry?.['name']) ?? modelText(entry?.['slug'])
      if (!id || id === upstream.apiKey || models.has(id)) continue
      if (models.size === MAX_MODELS) return { status: 'incomplete' }
      const label = modelText(entry?.['display_name']) ?? modelText(entry?.['name'])
      models.set(id, { id, name: label && label !== upstream.apiKey ? label : id })
    }
    const metadata = objectValue(result.body)
    if (metadata?.['has_more'] !== true) return { status: 'ready', models: [...models.values()] }
    const cursor = modelText(metadata['last_id'])
    if (!cursor || cursor === upstream.apiKey || cursors.has(cursor) || models.size === MAX_MODELS) {
      return { status: 'incomplete' }
    }
    cursors.add(cursor)
    url.searchParams.set('after_id', cursor)
    url.searchParams.set('limit', '100')
  }
  return { status: 'incomplete' }
}

async function testConnection(upstream: Upstream, signal: AbortSignal, requestedModel?: string): Promise<CustomProviderProbe> {
  let model = requestedModel
  let models: Model[] | undefined
  if (!model) {
    const catalog = await listModels(upstream, signal)
    if (catalog.status === 'unsupported') return { status: 'needsModel' }
    if (catalog.status !== 'ready') return catalog
    models = catalog.models
    model = models?.[0]?.id
    if (!model) return { status: 'needsModel' }
  }

  const anthropic = upstream.protocol === 'anthropic'
  const url = new URL(`${upstream.baseUrl}/${anthropic ? 'messages' : 'chat/completions'}`)
  const tokenLimit = url.hostname === 'api.openai.com' && !anthropic ? { max_completion_tokens: 16 } : { max_tokens: 16 }
  const result = await request(upstream, url, signal, {
    model,
    messages: [{ role: 'user', content: 'Hi' }],
    stream: false,
    ...tokenLimit,
  })
  const discovered = models ? { models } : {}
  if (result.status !== 'ready') return { status: result.status, ...discovered }
  const responseParts = objectValue(result.body)?.[anthropic ? 'content' : 'choices']
  if (!Array.isArray(responseParts) || (!anthropic && !objectValue(objectValue(responseParts[0])?.['message']))) {
    return { status: 'error', ...discovered }
  }
  return { status: 'ready', model, ...discovered }
}

export function probeCustomProvider(
  upstream: Upstream,
  action: 'models' | 'test',
  signal: AbortSignal,
  model?: string,
): Promise<CustomProviderProbe> {
  const timeout = AbortSignal.timeout(action === 'models' ? 8_000 : 20_000)
  const deadline = AbortSignal.any([signal, timeout])
  return action === 'models' ? listModels(upstream, deadline) : testConnection(upstream, deadline, model)
}
