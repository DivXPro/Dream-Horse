export const LIBTV_MCP_URL = 'https://mcp.liblib.tv/mcp'
const PROTOCOL_VERSION = '2025-06-18'

type JsonObject = Record<string, unknown>
type ClientOptions = { accessToken: () => Promise<string>; fetchFn?: typeof fetch }

export function record(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {}
}

export function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function mediaUrl(value: unknown, upload = false): string {
  const parsed = typeof value === 'string' && URL.canParse(value) ? new URL(value) : undefined
  const domains = upload ? ['aliyuncs.com', 'liblib.cloud'] : ['liblib.cloud', 'liblib.art', 'liblib.tv', 'aliyuncs.com']
  if (
    !parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port ||
    !domains.some((domain) => parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`))
  ) {
    throw new Error(`LibTV returned an invalid ${upload ? 'upload' : 'output'} URL`)
  }
  return value as string
}

function toolMessage(value: unknown): string | undefined {
  return text(value)?.replace(/https?:\/\/\S+/gi, '[URL]').replace(/\s+/g, ' ').slice(0, 400)
}

async function rpcResult(response: Response, id: number): Promise<JsonObject> {
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    return record(await response.json())
  }
  if (!response.body) throw new Error('LibTV returned an empty MCP response')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += chunk.value
      let boundary = /\r?\n\r?\n/.exec(buffer)
      while (boundary) {
        const data = buffer.slice(0, boundary.index).split(/\r?\n/)
          .filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
        buffer = buffer.slice(boundary.index + boundary[0].length)
        if (data) {
          const message = record(JSON.parse(data))
          if (message['id'] === id) return message
        }
        boundary = /\r?\n\r?\n/.exec(buffer)
      }
      if (buffer.length > 2 * 1024 * 1024) throw new Error('LibTV MCP response exceeds 2 MiB')
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  throw new Error('LibTV closed the MCP stream before returning a result')
}

export type LibTVSession = Awaited<ReturnType<LibTVClient['connect']>>

export class LibTVClient {
  private readonly fetchFn: typeof fetch

  constructor(private readonly options: ClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch
  }

  async connect(signal: AbortSignal) {
    const headers = new Headers({
      authorization: `Bearer ${await this.options.accessToken()}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    })
    let nextId = 0
    const rpc = async (method: string, params: JsonObject, notification = false) => {
      const id = ++nextId
      const response = await this.fetchFn(LIBTV_MCP_URL, {
        method: 'POST',
        headers,
        redirect: 'error',
        signal,
        body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(notification ? {} : { id }) }),
      })
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        if (response.status === 401) throw new Error('LibTV authorization expired. Reauthorize the OAuth connection or replace the access token.')
        throw new Error(`LibTV ${method} failed (HTTP ${response.status})`)
      }
      if (notification) {
        await response.body?.cancel().catch(() => {})
        return {}
      }
      const session = response.headers.get('mcp-session-id')
      if (session) headers.set('mcp-session-id', session)
      const message = await rpcResult(response, id)
      if (message['error']) {
        throw new Error(`LibTV ${method}: ${toolMessage(record(message['error'])['message']) ?? 'MCP request failed'}`)
      }
      if (message['id'] !== id || !message['result']) throw new Error(`LibTV ${method} returned an invalid MCP result`)
      return record(message['result'])
    }

    const initialized = await rpc('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'DreamLoom', version: '1.0.0' },
    })
    const version = text(initialized['protocolVersion'])
    if (!version) throw new Error('LibTV did not negotiate an MCP protocol version')
    headers.set('mcp-protocol-version', version)
    await rpc('notifications/initialized', {}, true)

    return {
      async call(name: string, args: JsonObject = {}): Promise<JsonObject> {
        const result = await rpc('tools/call', { name, arguments: args })
        const content = Array.isArray(result['content']) ? result['content'].map(record) : []
        const firstText = text(content.find((item) => item['type'] === 'text')?.['text'])
        if (result['isError'] === true) {
          throw new Error(`LibTV ${name}: ${toolMessage(firstText) ?? 'tool call failed'}`)
        }
        if (result['structuredContent']) return record(result['structuredContent'])
        if (firstText) {
          try {
            return record(JSON.parse(firstText))
          } catch {
            throw new Error(`LibTV ${name} returned an invalid response`)
          }
        }
        throw new Error(`LibTV ${name} returned an empty response`)
      },
    }
  }

  async uploadPart(url: unknown, bytes: Buffer, signal: AbortSignal) {
    const response = await this.fetchFn(mediaUrl(url, true), {
      method: 'PUT',
      body: bytes as Uint8Array<ArrayBuffer>,
      redirect: 'error',
      signal,
    })
    await response.body?.cancel().catch(() => {})
    if (!response.ok) throw new Error(`LibTV reference upload failed (HTTP ${response.status})`)
  }

  async downloadImage(url: string, signal: AbortSignal) {
    const response = await this.fetchFn(mediaUrl(url), { redirect: 'error', signal })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new Error(`LibTV output download failed (HTTP ${response.status})`)
    }
    const declaredType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
    const mimeType = declaredType === 'image/jpg' ? 'image/jpeg' : declaredType
    if (mimeType && !['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'].includes(mimeType)) {
      await response.body?.cancel().catch(() => {})
      throw new Error('LibTV returned an invalid image output type')
    }
    const data = Buffer.from(await response.arrayBuffer())
    if (!data.length) throw new Error('LibTV returned an empty image output')
    if (mimeType?.startsWith('image/')) return { data, mimeType }
    if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return { data, mimeType: 'image/png' }
    if (data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return { data, mimeType: 'image/jpeg' }
    if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
      return { data, mimeType: 'image/webp' }
    }
    throw new Error('LibTV returned an unidentified image output')
  }

  async downloadVideo(url: unknown, signal: AbortSignal) {
    const response = await this.fetchFn(mediaUrl(url), { redirect: 'error', signal })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new Error(`LibTV output download failed (HTTP ${response.status})`)
    }
    const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
    if (mimeType && !mimeType.startsWith('video/') && mimeType !== 'application/octet-stream') {
      await response.body?.cancel().catch(() => {})
      throw new Error('LibTV returned an invalid video output type')
    }
    const data = Buffer.from(await response.arrayBuffer())
    if (!data.length) throw new Error('LibTV returned an empty video output')
    return { data, mimeType: mimeType?.startsWith('video/') ? mimeType : 'video/mp4' }
  }
}
