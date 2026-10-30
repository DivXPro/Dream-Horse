import type { JSONValue, LanguageModel } from 'ai'

export type AgentLlmCapabilities = {
  /** Selectable model ids; the first is the default. */
  models: string[]
  toolCalling: boolean
  /**
   * File media types the model reads natively (converted to Data URLs after
   * signature checks). Absent means text/metadata-only — attachments of
   * native-only formats then fail with ATTACHMENT_UNSUPPORTED.
   */
  nativeFileMediaTypes?: string[]
}

export type AgentLlmProvider = {
  id: string
  capabilities: AgentLlmCapabilities
  /** Resolve an AI SDK model instance; defaults to capabilities.models[0]. */
  model(modelId?: string): LanguageModel
  /** Provider-specific request options passed through to streamText. */
  providerOptions?: Record<string, Record<string, JSONValue>>
}

export type AgentLlmEnvConfig = {
  /** Configured providers keyed by id, in deterministic order. */
  providers: Map<string, AgentLlmProvider>
  defaultProvider?: string
}
