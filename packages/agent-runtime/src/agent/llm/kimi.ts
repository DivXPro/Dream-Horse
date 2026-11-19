import { createAnthropic } from '@ai-sdk/anthropic'
import type { LanguageModel } from 'ai'
import type { AgentLlmProvider } from './types.js'

/**
 * Kimi Code (Coding Plan) native Anthropic-compatible endpoint. This is
 * distinct from the pay-as-you-go Kimi API Platform endpoint
 * `https://api.moonshot.cn/anthropic`.
 */
export const KIMI_DEFAULT_BASE_URL = 'https://api.kimi.com/coding'
export const KIMI_DEFAULT_MODEL = 'k3.1-pro'

/**
 * Kimi documents the Claude Code base URL without `/v1` because the official
 * Anthropic SDK appends `/v1/messages`. AI SDK's Anthropic provider appends
 * only `/messages`, so normalize both documented and already-versioned bases.
 */
export function normalizeKimiBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  return /\/v1$/.test(trimmed) ? trimmed : `${trimmed}/v1`
}

/**
 * Kimi Code exposes an Anthropic Messages-compatible API. The official
 * Claude Code setup uses ANTHROPIC_BASE_URL=https://api.kimi.com/coding/ and
 * ANTHROPIC_API_KEY, i.e. the `x-api-key` header, so this uses `apiKey`.
 *
 * Model ids depend on the membership tier: `k3.1-pro`, `k3.1-pro[1m]`, `k3`,
 * `k3-256k`, `kimi-for-coding`, `kimi-for-coding-highspeed`. The Settings
 * page can override both the model and the base URL (e.g. to point at the
 * API Platform `/anthropic` endpoint with a platform key).
 */
export function createKimiLlmProvider(opts: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
}): AgentLlmProvider {
  const factory = createAnthropic({
    apiKey: opts.apiKey,
    baseURL: normalizeKimiBaseUrl(opts.baseUrl ?? KIMI_DEFAULT_BASE_URL),
    // Kimi Code reads ANTHROPIC_API_KEY (x-api-key); the pay-as-you-go
    // /anthropic endpoint documents Bearer auth. Send both so switching the
    // base URL in Settings does not require changing the key header.
    headers: { authorization: `Bearer ${opts.apiKey}` },
  })
  const defaultModel = opts.defaultModel ?? KIMI_DEFAULT_MODEL
  return {
    id: 'kimi',
    capabilities: {
      models: [defaultModel],
      toolCalling: true,
      nativeFileMediaTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
    },
    model(modelId?: string): LanguageModel {
      return factory(modelId ?? defaultModel)
    },
    // Kimi Code's K3.1 Pro series always thinks; `high` is its documented
    // recommended effort level (low | high | max).
    providerOptions: { anthropic: { effort: 'high' } },
  }
}
