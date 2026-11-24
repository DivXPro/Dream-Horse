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

test('the desktop stage opens the owning drama’s docked chat without remounting the scene', async () => {
  const launcher = document.createElement('div')
  const fetchFn = vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url.endsWith('/providers')) return Response.json({ providers: [] })
    if (url.endsWith('/sessions')) return Response.json({ sessions: [] })
    return new Response(null, { status: 404 })
  })
  const stageRuntime = { ...runtime, agent: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn } }
  render(
    <AppRuntimeContext.Provider value={stageRuntime}>
      <canvas data-testid="mounted-stage" />
      <PiChat stageLauncher={launcher} />
    </AppRuntimeContext.Provider>,
  )

  const canvas = screen.getByTestId('mounted-stage')
  const trigger = launcher.querySelector('button')!
  expect(trigger).not.toBeNull()
  fireEvent.click(trigger)

  const pane = screen.getByRole('complementary', { name: /Dream Loom（织梦机）/ })
  expect(pane.contains(screen.getByTestId('pi-panel'))).toBe(true)
  expect(screen.getByTestId('mounted-stage')).toBe(canvas)
  await screen.findByText('未配置模型')
  expect(fetchFn).toHaveBeenCalledWith('/api/dramas/dreamloom/agent/providers', undefined)

  fireEvent.click(trigger)
  expect(pane.hidden).toBe(true)
  expect(screen.getByTestId('mounted-stage')).toBe(canvas)

  const stageShortcut = vi.fn()
  window.addEventListener('keydown', stageShortcut)
  try {
    fireEvent.click(trigger)
    expect(fireEvent.keyDown(pane, { key: 'Tab' })).toBe(true)
    fireEvent.keyDown(pane, { key: 'Escape' })
    expect(stageShortcut).not.toHaveBeenCalled()
    expect(pane.hidden).toBe(true)
  } finally {
    window.removeEventListener('keydown', stageShortcut)
  }
})
