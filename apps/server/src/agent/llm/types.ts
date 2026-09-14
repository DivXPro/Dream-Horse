import type { LanguageModel } from 'ai'

export type AgentLlmCapabilities = {
  /** Selectable model ids; the first is the default. */
  models: string[]
  toolCalling: boolean
}

export type AgentLlmProvider = {
  id: string
  capabilities: AgentLlmCapabilities
  /** Resolve an AI SDK model instance; defaults to capabilities.models[0]. */
  model(modelId?: string): LanguageModel
}

export type AgentLlmEnvConfig = {
  /** Configured providers keyed by id, in deterministic order. */
  providers: Map<string, AgentLlmProvider>
  defaultProvider?: string
}
