/**
 * Client for the server's script rewrite endpoint
 * (`<baseUrl>/dramas/<dramaId>/script/rewrite`). Mirrors the agent/history
 * clients: baseUrl is the API root ('/api' in the browser, absolute in tests),
 * dramaId is path-encoded.
 *
 * The response body is the rewritten fragment itself (`text/plain`), streamed
 * token by token so the editor can show it land. The endpoint destroys the
 * socket on any provider failure or on a completion that produced no text, so
 * a clean end proves usable text and a broken stream proves failure.
 */
import type { SelectionActionId } from '@dreamloom/script-react'
import type { AgentClientConfig } from '../api.js'

/** The quick actions the endpoint accepts; the ids come from the selection bar. */
export type RewriteAction = Exclude<SelectionActionId, 'sendToAgent'>

export type RewriteSelection = {
  text: string
  blockType: string
  /** Text immediately before the selection in the same block. */
  prefix?: string
  /** Text immediately after the selection in the same block. */
  suffix?: string
}

export type RewriteCharacter = { name: string; description?: string }

/** The lightweight screenplay context the model gets alongside the fragment. */
export type RewriteContext = {
  episodeTitle: string
  sceneHeading: string
  prevBlocks: string[]
  nextBlocks: string[]
  characters: RewriteCharacter[]
}

export type RewriteRequest = {
  agent: AgentClientConfig
  dramaId: string
  action: RewriteAction
  /** The localized instruction for the action (or the chosen tone). */
  instruction: string
  locale: string
  selection: RewriteSelection
  context: RewriteContext
  signal?: AbortSignal
}

/** Replace `[from, to)` of `blockText` with `replacement`. */
export function spliceSelection(
  blockText: string,
  from: number,
  to: number,
  replacement: string,
): string {
  return blockText.slice(0, from) + replacement + blockText.slice(to)
}

/**
 * Keep a model response inside the selection even when it echoes the
 * surrounding lines it was given for context. The endpoint tells the model
 * not to do this, but instruction-following is not a safety boundary: the
 * write itself is range-clipped, and stripping an exact prefix/suffix echo
 * prevents context from being duplicated inside that range.
 */
export function normalizeRewriteFragment(
  generated: string,
  selection: Pick<RewriteSelection, 'prefix' | 'suffix'>,
): string {
  let value = generated.trim()
  const prefix = selection.prefix ?? ''
  const suffix = selection.suffix ?? ''
  if (prefix !== '' && value.startsWith(prefix) && value.length > prefix.length) {
    value = value.slice(prefix.length)
  }
  if (suffix !== '' && value.endsWith(suffix) && value.length > suffix.length) {
    value = value.slice(0, value.length - suffix.length)
  }
  value = value.trim()
  return value
}

/**
 * Yield the rewritten fragment as it streams in.
 *
 * Throws when the endpoint answers with an error, when the transport or the
 * stream breaks, and when the body ends without a single chunk — an empty body
 * is a failed rewrite, never an empty replacement.
 */
export async function* requestRewrite(request: RewriteRequest): AsyncIterable<string> {
  const { agent, dramaId, action, instruction, locale, selection, context, signal } = request
  const url = `${agent.baseUrl}/dramas/${encodeURIComponent(dramaId)}/script/rewrite`
  // Tests and hosts inject their own fetch; call it as a free function, never as
  // a method (see `agent/api.ts`).
  const { fetchFn } = agent
  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, instruction, locale, selection, context }),
    ...(signal ? { signal } : {}),
  })
  if (!response.ok || !response.body) {
    const message = await response.text().catch(() => '')
    throw new Error(message || `rewrite failed (${response.status})`)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let streamed = false
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    // `stream: true` keeps a multi-byte character split across chunks intact
    // instead of decoding each chunk on its own.
    const text = decoder.decode(value, { stream: true })
    if (text === '') continue
    streamed = true
    yield text
  }
  const tail = decoder.decode()
  if (tail !== '') {
    streamed = true
    yield tail
  }
  if (!streamed) throw new Error('rewrite stream finished without text')
}
