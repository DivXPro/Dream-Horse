import type { FastifyInstance, InjectOptions } from 'fastify'
import { createAgentApi } from '@dreamloom/agent-runtime'
import type { AgentApi } from '@dreamloom/agent-runtime'
import type { Principal } from '../../identity.js'

export type InjectedAgentRequest = { principal: Principal; sessionId?: string; signal?: AbortSignal }

export function createInjectAgentApi(
  app: FastifyInstance,
  dramaId: string,
  access?: { principal?: Principal; sessionId?: string; host?: string; localApiToken?: string },
): AgentApi {
  const { principal, sessionId, host, localApiToken } = access ?? {}
  return createAgentApi(dramaId, async (url, request) => {
    request?.signal?.throwIfAborted()
    const headers = new Headers(request?.headers)
    if (host !== undefined) headers.set('host', host)
    if (localApiToken !== undefined) headers.set('x-dreamloom-local-token', localApiToken)
    let payload: string | Buffer | undefined
    if (request?.body instanceof FormData) {
      const multipart = new Response(request.body)
      headers.set('content-type', multipart.headers.get('content-type')!)
      payload = Buffer.from(await multipart.arrayBuffer())
    } else if (typeof request?.body === 'string') {
      payload = request.body
    }
    request?.signal?.throwIfAborted()
    const init: InjectOptions = {
      method: (request?.method ?? 'GET') as NonNullable<InjectOptions['method']>,
      url,
      headers: Object.fromEntries(headers),
      ...(request?.signal ? { signal: request.signal } : {}),
      ...(payload === undefined ? {} : { payload }),
    }
    const response = await (principal
      ? app.principalDelegation.run({
        principal, ...(sessionId && { sessionId }), ...(request?.signal && { signal: request.signal }),
      }, async () => app.inject(init))
      : app.inject(init))
    const responseHeaders = new Headers()
    for (const [name, value] of Object.entries(response.headers)) {
      if (Array.isArray(value)) {
        for (const entry of value) responseHeaders.append(name, entry)
      } else if (value !== undefined) {
        responseHeaders.set(name, String(value))
      }
    }
    const status = response.statusCode
    const body = status === 204 || status === 205 || status === 304 ? null : new Uint8Array(response.rawPayload)
    return new Response(body, { status, headers: responseHeaders })
  })
}
