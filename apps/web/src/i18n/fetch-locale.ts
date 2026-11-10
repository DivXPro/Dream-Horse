import { getI18n } from './index.js'

let installed = false

/**
 * Replaces globalThis.fetch with a wrapper that stamps the current i18n
 * language onto every outgoing request as `Accept-Language` and delegates to
 * the original fetch. Idempotent: repeat calls are no-ops, so the original
 * fetch is never wrapped twice.
 *
 * The language is read lazily at call time (getI18n().language), so mid-session
 * language switches take effect without re-wrapping.
 *
 * Must run after initI18n() and before any module captures bare `fetch`
 * (api clients, CRDT stores, the agent chat SSE transport) — see main.tsx.
 */
export function installLocaleFetchHook(): void {
  if (installed) return
  installed = true

  const original = globalThis.fetch

  const wrapped = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = mergeHeaders(input, init)
    headers.set('Accept-Language', getI18n().language)

    if (input instanceof Request) {
      // Request headers are immutable — rebuild the Request with the merged
      // headers instead of mutating. Spread init first so caller fields
      // (method/body/signal/...) survive; headers go last so ours win.
      return original(new Request(input, { ...init, headers }))
    }
    return original(input, { ...init, headers })
  }

  globalThis.fetch = wrapped as typeof fetch
}

/**
 * Copies the headers that a bare `fetch(input, init)` would send: init.headers
 * when provided (matching fetch's "init overrides input" semantics), otherwise
 * the Request's own headers. `new Headers(...)` copies both plain objects and
 * Headers instances — including immutable ones — so the caller's headers are
 * never mutated.
 */
function mergeHeaders(input: RequestInfo | URL, init?: RequestInit): Headers {
  const source =
    init?.headers !== undefined
      ? init.headers
      : input instanceof Request
        ? input.headers
        : undefined
  return new Headers(source)
}
