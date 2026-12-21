import { createPrivateKey } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { CameraAgentExecutor, CameraAgentScope } from '@dreamloom/script-core/camera-agent'
import { AgentRequestError, mcpCameraTimeoutMs } from '@dreamloom/agent-runtime'
import type { AgentModelSelection, CustomAgentLlmProviderConfig } from '@dreamloom/agent-runtime'
import type { BuiltinAgentLlmProviderConfig } from '@dreamloom/agent-runtime/agent/llm/index'
import type { parseAgentChatBody } from '@dreamloom/agent-runtime/chat-body'
import type { UIMessage } from 'ai'
import {
  AGENT_API_DELEGATION_HEADER,
  AGENT_DELEGATION_TTL_MS,
  createAgentDelegationSigner,
} from '@dreamloom/agent-runtime/delegation'
import type { AgentDelegationScope } from '@dreamloom/agent-runtime/delegation'
import { createDelegatedFetch, parseAgentOrigin } from '@dreamloom/agent-runtime/http'
import type { agentProviderCatalog } from '@dreamloom/agent-runtime/http'
import type { Tenant } from '../tenancy.js'

const CHAT_DELEGATION_TTL_MS = 20 * 60_000

export type RemoteAgentOptions = {
  origin: URL | (() => URL | undefined | Promise<URL | undefined>)
  privateKey: KeyObject
  mcpOnly?: boolean
  useSystemProviders?: boolean
  openCameraTurn?: (scope: CameraAgentScope, execute: CameraAgentExecutor) => { id: string; close(): void } | undefined
  isCameraTurnActive?: (id: string, scope: CameraAgentScope) => boolean
}

type RemoteModelProvider = BuiltinAgentLlmProviderConfig | CustomAgentLlmProviderConfig

type RemoteModel = {
  selection: AgentModelSelection | null
  provider: RemoteModelProvider | undefined
}

export function remoteAgentFromEnv(env: Record<string, string | undefined>): RemoteAgentOptions | undefined {
  const origin = env['AGENT_SERVICE_URL'] || env['AGENT_MCP_SERVICE_URL']
  if (!origin) return undefined
  const keyFile = env['AGENT_DELEGATION_PRIVATE_KEY_FILE']
  if (!keyFile) throw new Error('AGENT_DELEGATION_PRIVATE_KEY_FILE is required for the remote Agent or MCP')
  const privateKey = createPrivateKey(readFileSync(keyFile))
  createAgentDelegationSigner(privateKey)
  return { origin: parseAgentOrigin(origin), privateKey, mcpOnly: !env['AGENT_SERVICE_URL'] }
}

export function createRemoteAgent(options: RemoteAgentOptions) {
  const { origin } = options
  const useSystemProviders = options.useSystemProviders === true
  const fixedOrigin = typeof origin === 'function' ? undefined : parseAgentOrigin(origin.href)
  const sign = createAgentDelegationSigner(options.privateKey)
  const unavailable = () => new AgentRequestError(502, 'AGENT_SERVICE_UNAVAILABLE', 'Agent service is unavailable')

  function modelProviderBody({ selection, provider: config }: RemoteModel) {
    if (!config) return selection ? { modelSelection: selection } : {}
    const provider = selection ? { ...config, model: selection.model } : config
    if ('protocol' in provider) return { customProvider: provider }
    return useSystemProviders ? { builtinProvider: provider } : {}
  }

  async function send(
    purpose: 'providers' | 'chat' | 'title' | 'mcp',
    tenant: Tenant,
    input?: { sessionId: string; body: unknown; headers?: Headers; cameraTurnId?: string },
    signal?: AbortSignal,
    endpoint: string = purpose,
  ) {
    const scope: AgentDelegationScope = {
      dramaId: tenant.dramaId,
      userId: tenant.userId,
      scopes: tenant.principal.scopes,
      ...(input ? { sessionId: input.sessionId } : {}),
      ...(input?.cameraTurnId ? { cameraTurnId: input.cameraTurnId } : {}),
    }
    try {
      const target = typeof origin === 'function' ? await origin() : fixedOrigin
      if (!target || (useSystemProviders && target.hostname !== '127.0.0.1')) throw unavailable()
      const ttl = purpose === 'chat' ? CHAT_DELEGATION_TTL_MS : AGENT_DELEGATION_TTL_MS
      const issuedAt = Date.now()
      const cameraTimeout = purpose === 'mcp' && tenant.principal.scopes.includes('drama:write')
        && (tenant.role === 'owner' || tenant.role === 'editor')
        ? mcpCameraTimeoutMs(input?.body) : undefined
      const expiresAt = issuedAt + (cameraTimeout ?? ttl)
      const timeout = AbortSignal.timeout(purpose === 'chat' ? ttl : cameraTimeout ?? 30_000)
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
      requestSignal.throwIfAborted()
      // Only the service grant carries the host permission. MCP API callbacks remain isolated.
      const serviceScope = cameraTimeout ? { ...scope, mcpCameraEditor: true as const } : scope
      const authorizedFetch = createDelegatedFetch(target, sign(purpose, serviceScope, issuedAt, expiresAt), requestSignal)
      const headers = new Headers(input?.headers)
      if (input) {
        headers.set('content-type', 'application/json')
        headers.set(AGENT_API_DELEGATION_HEADER, sign(purpose === 'mcp' ? 'mcp-app-api' : 'app-api', scope, issuedAt, expiresAt))
      }
      return await authorizedFetch(new URL(`/internal/agent/${endpoint}`, target), input ? {
        method: 'POST',
        headers,
        body: JSON.stringify(input.body),
      } : undefined)
    } catch {
      throw unavailable()
    }
  }

  return {
    useSystemProviders,
    openCameraTurn: options.openCameraTurn,
    async providers(tenant: Tenant): Promise<ReturnType<typeof agentProviderCatalog>> {
      const response = await send('providers', tenant)
      if (!response.ok) {
        await response.body?.cancel()
        throw unavailable()
      }
      try {
        return await response.json() as ReturnType<typeof agentProviderCatalog>
      } catch {
        throw unavailable()
      }
    },
    async title(tenant: Tenant, sessionId: string, language: string | undefined, model: RemoteModel): Promise<string | null> {
      const response = await send('title', tenant, {
        sessionId,
        body: { sessionId, ...modelProviderBody(model) },
        ...(language ? { headers: new Headers({ 'accept-language': language }) } : {}),
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw unavailable()
      }
      return (await response.json() as { title: string | null }).title
    },
    async chat(
      tenant: Tenant,
      chat: ReturnType<typeof parseAgentChatBody>,
      language: string | undefined,
      signal: AbortSignal,
      model: RemoteModel,
      turnId: string,
      cameraTurnId?: string,
    ) {
      const {
        sessionId, message, regenerate, retryModelTimeout, continueTurn, continueAfterMessageId,
        context, contentLanguage, budgetContinuation,
      } = chat
      const response = await send('chat', tenant, {
        sessionId,
        ...(cameraTurnId && { cameraTurnId }),
        body: {
          sessionId,
          turnId,
          messages: [message],
          ...(regenerate ? { trigger: 'regenerate-message' } : {}),
          ...(retryModelTimeout ? { retryModelTimeout: true } : {}),
          ...(continueTurn ? { continueTurn: true } : {}),
          ...(continueAfterMessageId !== undefined ? { continueAfterMessageId } : {}),
          ...(budgetContinuation ? { budgetContinuation: true } : {}),
          ...(context ? { context } : {}),
          ...(contentLanguage ? { contentLanguage } : {}),
          ...modelProviderBody(model),
        },
        ...(language ? { headers: new Headers({ 'accept-language': language }) } : {}),
      }, signal)
      if (response.status === 401 || response.status >= 500 || (!response.ok && !response.headers.get('content-type')?.startsWith('application/json'))) {
        await response.body?.cancel()
        throw unavailable()
      }
      return response
    },
    async steer(tenant: Tenant, sessionId: string, turnId: string, message: UIMessage) {
      const response = await send('chat', tenant, { sessionId, body: { sessionId, turnId, message } }, undefined, 'steer')
      if (response.status === 409) return false
      if (!response.ok) {
        await response.body?.cancel()
        throw unavailable()
      }
      return true
    },
    async mcp(tenant: Tenant, sessionId: string, body: unknown, headers: Headers, signal: AbortSignal) {
      try {
        const response = await send('mcp', tenant, { sessionId, body, headers }, signal)
        if (response.status === 401 || response.status >= 500) {
          await response.body?.cancel()
          throw unavailable()
        }
        return {
          status: response.status,
          contentType: response.headers.get('content-type'),
          body: await response.text(),
        }
      } catch {
        throw unavailable()
      }
    },
  }
}
