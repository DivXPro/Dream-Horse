import type { UIMessage } from 'ai'
import type { AssetCatalog } from './agent/tools/registry.js'
import { AgentRequestError } from './runtime.js'
import type { AgentSessionScope, AgentTranscriptStore } from './runtime.js'

export function createRemoteAgentStores(scope: AgentSessionScope, origin: URL, authorizedFetch: typeof fetch) {
  const base = `/api/dramas/${encodeURIComponent(scope.dramaId)}/agent`
  const messagesPath = `${base}/sessions/${encodeURIComponent(scope.sessionId)}/messages`
  let version: string | null = null
  let transcript: UIMessage[] | undefined

  function request(path: string, init?: RequestInit) {
    const url = new URL(path, origin)
    if (`${url.pathname}${url.search}` !== path) throw new Error('Invalid Agent storage route')
    return authorizedFetch(url, init)
  }

  function checkScope(dramaId: string, userId: string, sessionId: string) {
    if (dramaId !== scope.dramaId || userId !== scope.userId || sessionId !== scope.sessionId) {
      throw new Error('Agent transcript store is bound to the delegated session')
    }
  }

  const sessions: AgentTranscriptStore = {
    async getMessages(dramaId, userId, sessionId) {
      checkScope(dramaId, userId, sessionId)
      const response = await request(messagesPath)
      if (response.status === 404) return null
      if (!response.ok) throw new AgentRequestError(response.status, 'AGENT_TRANSCRIPT_READ_FAILED', 'unable to load the Agent transcript')
      version = response.headers.get('etag')
      const { messages } = await response.json() as { messages: UIMessage[] }
      transcript = messages
      return messages
    },
    async putMessages(dramaId, userId, sessionId, messages) {
      checkScope(dramaId, userId, sessionId)
      if (!version) throw new Error('A transcript version is required for a remote commit')
      const response = await request(messagesPath, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'if-match': version },
        body: JSON.stringify({ messages }),
      })
      if (response.status === 404 || response.status === 412) return false
      if (!response.ok) throw new Error(`Agent transcript commit returned HTTP ${response.status}`)
      version = response.headers.get('etag')
      transcript = messages
      return true
    },
    async updateAssistantMessage(dramaId, userId, sessionId, message) {
      checkScope(dramaId, userId, sessionId)
      if (!transcript || message.role !== 'assistant' || transcript.at(-1)?.id !== message.id) return false
      return sessions.putMessages(dramaId, userId, sessionId, [...transcript.slice(0, -1), message])
    },
  }

  const listAssets: AssetCatalog = async ({ id, type, limit }) => {
    const query = new URLSearchParams()
    if (id !== undefined) query.set('id', id)
    if (type !== undefined) query.set('type', type)
    if (limit !== undefined) query.set('limit', String(limit))
    const response = await request(`${base}/asset-catalog${query.size ? `?${query}` : ''}`)
    if (!response.ok) throw new Error(`Asset catalog returned HTTP ${response.status}`)
    return (await response.json() as { assets: Awaited<ReturnType<AssetCatalog>> }).assets
  }

  return { sessions, listAssets }
}
