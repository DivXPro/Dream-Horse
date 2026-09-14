import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { PiChat } from './PiChat.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'

afterEach(cleanup)

function makeRuntime(fetchFn: typeof fetch): AppRuntime {
  return {
    session: undefined as never,
    entityStore: undefined as never,
    assetStore: undefined as never,
    persistence: undefined as never,
    agent: { baseUrl: '/api', workspaceId: 'workspace_dreamloom', fetchFn },
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('PiChat', () => {
  test('bubble toggles the panel', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/providers')) return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      if (url.includes('/agent/sessions')) return jsonResponse({ sessions: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    expect(screen.queryByTestId('pi-panel')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /PI/ }))
    expect(screen.getByTestId('pi-panel')).toBeDefined()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('pi-panel')).toBeNull())
  })

  test('shows the not-configured guide when no LLM provider exists', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/providers')) return jsonResponse({ providers: [], defaultProvider: null })
      if (url.includes('/agent/sessions')) return jsonResponse({ sessions: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /PI/ }))
    await waitFor(() => expect(screen.getByText(/未配置模型/).id).toBeDefined())
  })
})
