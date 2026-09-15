import { describe, expect, test } from 'vitest'
import { createAgentLlmProvidersFromEnv } from '../src/agent/llm/index.js'

describe('createAgentLlmProvidersFromEnv', () => {
  test('no keys → empty registry, no default', () => {
    const cfg = createAgentLlmProvidersFromEnv({})
    expect(cfg.providers.size).toBe(0)
    expect(cfg.defaultProvider).toBeUndefined()
  })

  test('each key enables exactly its provider, deepseek first as primary', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      MINIMAX_API_KEY: 'a',
      ANTHROPIC_API_KEY: 'b',
      DEEPSEEK_API_KEY: 'c',
    })
    expect([...cfg.providers.keys()]).toEqual(['deepseek', 'minimax', 'anthropic'])
    expect(cfg.defaultProvider).toBe('deepseek')
  })

  test('without deepseek key the fallback default follows registration order', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      MINIMAX_API_KEY: 'a',
      ANTHROPIC_API_KEY: 'b',
    })
    expect(cfg.defaultProvider).toBe('minimax')
  })

  test('AGENT_LLM_DEFAULT_PROVIDER overrides the default', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      ANTHROPIC_API_KEY: 'b',
      MINIMAX_API_KEY: 'a',
      AGENT_LLM_DEFAULT_PROVIDER: 'anthropic',
    })
    expect(cfg.defaultProvider).toBe('anthropic')
  })

  test('default provider without its key throws', () => {
    expect(() =>
      createAgentLlmProvidersFromEnv({ AGENT_LLM_DEFAULT_PROVIDER: 'minimax' }),
    ).toThrow(/AGENT_LLM_DEFAULT_PROVIDER/)
  })

  test('custom default model reaches capabilities', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      MINIMAX_API_KEY: 'a',
      AGENT_MINIMAX_MODEL: 'MiniMax-M2-custom',
    })
    expect(cfg.providers.get('minimax')?.capabilities.models).toEqual(['MiniMax-M2-custom'])
  })

  test('deepseek defaults to deepseek-flash, AGENT_DEEPSEEK_MODEL overrides', () => {
    const cfg = createAgentLlmProvidersFromEnv({ DEEPSEEK_API_KEY: 'a' })
    expect(cfg.providers.get('deepseek')?.capabilities).toEqual({
      models: ['deepseek-flash'],
      toolCalling: true,
    })
    const custom = createAgentLlmProvidersFromEnv({
      DEEPSEEK_API_KEY: 'a',
      AGENT_DEEPSEEK_MODEL: 'deepseek-v4-pro',
    })
    expect(custom.providers.get('deepseek')?.capabilities.models).toEqual(['deepseek-v4-pro'])
  })
})
