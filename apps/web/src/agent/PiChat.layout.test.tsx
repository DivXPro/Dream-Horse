import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AppShell } from '../components/AppShell.js'
import { initI18n } from '../i18n/index.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { PiChat } from './PiChat.js'

vi.mock('../views/StageEditorView.js', () => ({
  StageEditorView: ({ onLoadingChange }: { onLoadingChange: (loading: boolean) => void }) => {
    useLayoutEffect(() => onLoadingChange(false), [onLoadingChange])
    return <canvas aria-label="3D 场景" />
  },
}))
vi.mock('../views/InfiniteCanvasView.js', () => ({
  default: () => <div data-testid="infinite-canvas" />,
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  location.hash = ''
})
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
  const bubble = screen.getByRole('button', { name: /梦马/ })
  expect(bubble.tagName).toBe('BUTTON')
  expect(bubble).toHaveClass('bg-transparent', 'border-0', 'p-0', 'size-16')
  expect(bubble).not.toHaveClass('bg-card', 'shadow-lg')
  expect(bubble.querySelector('[data-testid="agent-chat-avatar"]')).not.toBeNull()

  fireEvent.click(bubble)
  const panel = screen.getByTestId('pi-panel')
  expect(panel).toHaveClass('rounded-agent-panel')
  expect(screen.getByTestId('pi-chat-header')).not.toHaveClass('border-b')
  expect(screen.getByTestId('pi-chat-header')).toHaveClass('px-2', 'py-1')
  expect(screen.getByTestId('agent-header-avatar').parentElement).toHaveClass('size-10')
})

test('the desktop stage opens floating chat over the mounted scene and keeps chat keys out of the editor', async () => {
  location.hash = '#/dramas/dreamloom/stage/scene_1'
  vi.stubGlobal('dreamloomCamera', { onOpenProductionStage: () => () => {} })
  const fetchFn = vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url.endsWith('/providers')) return Response.json({ providers: [] })
    if (url.endsWith('/sessions')) return Response.json({ sessions: [] })
    if (url.endsWith('/api/dramas')) return Response.json({ dramas: [] })
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchFn)
  const stageRuntime = { ...runtime, agent: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn } }
  render(
    <AppRuntimeContext.Provider value={stageRuntime}>
      <AppShell />
    </AppRuntimeContext.Provider>,
  )

  const canvas = await screen.findByLabelText('3D 场景')
  const trigger = screen.getByRole('button', { name: '梦马' })
  expect(trigger).toHaveClass('fixed', 'bottom-4', 'right-4')
  fireEvent.click(trigger)

  await screen.findByText('未配置模型')
  const panel = screen.getByTestId('pi-panel')
  const pane = panel.closest('.fixed')
  expect(pane).toHaveClass('bottom-4', 'right-4', 'h-[60vh]')
  expect(pane).toHaveFocus()
  expect(screen.queryByRole('button', { name: '梦马' })).toBeNull()
  expect(screen.getByLabelText('3D 场景')).toBe(canvas)
  expect(fetchFn).toHaveBeenCalledWith('/api/dramas/dreamloom/agent/providers', undefined)

  const stageShortcut = vi.fn()
  window.addEventListener('keydown', stageShortcut)
  try {
    expect(fireEvent.keyDown(panel, { key: 'Tab' })).toBe(true)
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(stageShortcut).not.toHaveBeenCalled()
    expect(panel).not.toBeVisible()
    expect(screen.getByRole('button', { name: '梦马' })).toHaveFocus()
    expect(screen.getByLabelText('3D 场景')).toBe(canvas)
  } finally {
    window.removeEventListener('keydown', stageShortcut)
  }
})

test('the infinite canvas mounts an agent scoped to the current canvas', async () => {
  const canvasId = `canvas-${'a'.repeat(64)}`
  location.hash = `#/canvas/${canvasId}`
  const fetchFn = vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url.endsWith('/providers')) return Response.json({ providers: [] })
    if (url.endsWith('/sessions')) return Response.json({ sessions: [] })
    if (url.endsWith('/api/dramas')) return Response.json({ dramas: [] })
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchFn)
  const canvasRuntime = {
    ...runtime,
    dramaId: canvasId,
    dramaName: '画布一',
    agent: { baseUrl: '/api', dramaId: canvasId, fetchFn },
  }
  render(
    <AppRuntimeContext.Provider value={canvasRuntime}>
      <AppShell canvasWorkspace />
    </AppRuntimeContext.Provider>,
  )

  expect(await screen.findByTestId('infinite-canvas')).toBeInTheDocument()
  const trigger = screen.getByRole('button', { name: '梦马' })
  fireEvent.click(trigger)
  await screen.findByText('未配置模型')
  expect(fetchFn).toHaveBeenCalledWith(`/api/dramas/${canvasId}/agent/providers`, undefined)
  expect(fetchFn).toHaveBeenCalledWith(`/api/dramas/${canvasId}/agent/sessions`, undefined)
})
