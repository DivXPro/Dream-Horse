import type { JSONValue, LanguageModel } from 'ai'

export type AgentLlmCapabilities = {
  /** Selectable model ids; the first is the default. */
  models: string[]
  toolCalling: boolean
  /**
   * File media types the model reads natively (converted to Data URLs after
   * signature checks). Absent means text/metadata-only; unsupported images
   * remain available through the session's OCR attachment tool.
   */
  nativeFileMediaTypes?: string[]
}

export type AgentLlmSessionScope = { dramaId: string; userId: string; sessionId: string }

export type AgentModelSelection = { provider: string; model: string }

export type AgentLlmProvider = {
  id: string
  label?: string
  capabilities: AgentLlmCapabilities
  nativeFileMediaTypesForModel?(modelId: string | undefined, signal?: AbortSignal): Promise<string[]>
  /** Resolve an AI SDK model instance; defaults to capabilities.models[0]. */
  model(modelId?: string, scope?: AgentLlmSessionScope): LanguageModel
  /** Provider-specific request options passed through to streamText. */
  providerOptions?: Record<string, Record<string, JSONValue>>
}

export type AgentLlmEnvConfig = {
  /** Configured providers keyed by id, in deterministic order. */
  providers: Map<string, AgentLlmProvider>
  defaultProvider?: string
}
