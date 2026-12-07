import { createGoogleGenerativeAI } from '@ai-sdk/google'
import type { AgentLlmProvider } from './types.js'

export const GOOGLE_LLM_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
export const GOOGLE_LLM_MODELS = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
] as const

export function createGoogleLlmProvider(opts: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
  fetch?: typeof fetch
}): AgentLlmProvider {
  const factory = createGoogleGenerativeAI({
    apiKey: opts.apiKey,
    baseURL: opts.baseUrl ?? GOOGLE_LLM_BASE_URL,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  })
  const defaultModel = opts.defaultModel ?? GOOGLE_LLM_MODELS[0].id
  return {
    id: 'google',
    label: 'Google Gemini',
    capabilities: {
      models: [...new Set([defaultModel, ...GOOGLE_LLM_MODELS.map(({ id }) => id)])],
      toolCalling: true,
      nativeFileMediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'],
    },
    model: (modelId = defaultModel) => factory(modelId),
  }
}
