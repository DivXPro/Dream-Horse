import { describe, expect, test } from 'vitest'
import { createAgentLlmProvidersFromEnv } from '../src/agent/llm/index.js'

describe('createAgentLlmProvidersFromEnv', () => {
  test('no keys → empty registry, no default', () => {
    const cfg = createAgentLlmProvidersFromEnv({})
    expect(cfg.providers.size).toBe(0)
    expect(cfg.defaultProvider).toBeUndefined()
  })

  test('each key enables exactly its provider', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      MINIMAX_API_KEY: 'a',
      ANTHROPIC_API_KEY: 'b',
    })
    expect([...cfg.providers.keys()]).toEqual(['minimax', 'anthropic'])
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
})
