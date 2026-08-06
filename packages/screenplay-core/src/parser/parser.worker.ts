// Parser worker message endpoint. Kept as a standalone module so a bundler
// (Vite) can emit it as a dedicated Worker; the sync `ParserClient` remains the
// default path for tests and Node contexts.
import { parseScreenplay } from './parse-screenplay.js'
import type { ParserInput, ParserSuggestion } from './types.js'

export type ParserWorkerRequest =
  | { type: 'parse'; requestId: string; input: ParserInput }

export type ParserWorkerResponse =
  | { type: 'parse-result'; requestId: string; suggestions: ParserSuggestion[] }

declare const self: {
  postMessage(message: ParserWorkerResponse): void
  onmessage: ((event: MessageEvent<ParserWorkerRequest>) => void) | null
}

self.onmessage = (event: MessageEvent<ParserWorkerRequest>) => {
  const message = event.data
  if (message.type === 'parse') {
    const suggestions = parseScreenplay(message.input)
    self.postMessage({ type: 'parse-result', requestId: message.requestId, suggestions })
  }
}
