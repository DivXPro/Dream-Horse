import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { PiChat } from './PiChat.js'

afterEach(cleanup)
beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const runtime: AppRuntime = {
  dramaId: 'dreamloom',
  session: undefined as never,
  entityStore: undefined as never,
  assetStore: undefined as never,
  persistence: undefined as never,
  agent: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn: fetch },
}

test('chat shell uses concentric corners, compact header, and unframed bubble', async () => {
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/agent/providers')) return new Response(JSON.stringify({ providers: [] }))
    if (url.includes('/agent/sessions')) return new Response(JSON.stringify({ sessions: [] }))
    if (url.includes('/preferences/')) return new Response(null, { status: 404 })
    return new Response(JSON.stringify({}), { status: 404 })
  }) as unknown as typeof fetch
  runtime.agent = { ...runtime.agent!, fetchFn }
  render(<AppRuntimeContext.Provider value={runtime}><PiChat /></AppRuntimeContext.Provider>)
  const bubble = screen.getByRole('button', { name: /Dream Loom（织梦机）/ })
  expect(bubble.tagName).toBe('BUTTON')
  expect(bubble).toHaveClass('bg-transparent', 'border-0', 'p-0', 'size-16')
  expect(bubble).not.toHaveClass('bg-card', 'shadow-lg')
  expect(bubble.querySelector('[data-testid="agent-chat-avatar"]')).not.toBeNull()

  fireEvent.click(bubble)
  const panel = screen.getByTestId('pi-panel')
  expect(panel).toHaveClass('rounded-[22px]')
  expect(screen.getByTestId('pi-chat-header')).not.toHaveClass('border-b')
  expect(screen.getByTestId('pi-chat-header')).toHaveClass('px-2', 'py-1')
  expect(screen.getByTestId('agent-header-avatar').parentElement).toHaveClass('size-10')
})
