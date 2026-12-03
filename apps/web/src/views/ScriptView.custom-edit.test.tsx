import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import { selectBlockRanges } from '@dreamloom/script-react'
import { ScriptView } from './ScriptView.js'
import { createTestRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AgentClientConfig } from '../agent/api.js'
import { AGENT_OPEN_EVENT, AGENT_PROMPT_EVENT } from '../agent/prompt-request.js'
import type { AgentPromptRequest } from '../agent/prompt-request.js'
import { clearSelectionContext, useSelectionContext } from '../agent/selection-context.js'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

type TestEditor = Editor & { state: Editor['state'] }

const promptCleanups: (() => void)[] = []

function captureAgentPrompts(): AgentPromptRequest[] {
  const prompts: AgentPromptRequest[] = []
  const onPrompt = (event: Event) => {
    prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
  }
  window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)
  promptCleanups.push(() => window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt))
  return prompts
}

function renderView(
  fetchImpl: typeof fetch = async () => new Response('', { status: 500 }),
) {
  const fetchFn = vi.fn(fetchImpl)
  const runtime = {
    ...createTestRuntime(),
    agent: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn } as AgentClientConfig,
  }
  const view = render(
    <AppRuntimeContext.Provider value={runtime}>
      <ScriptView />
    </AppRuntimeContext.Provider>,
  )
  return { runtime, fetchFn, ...view }
}

async function liveEditor(container: HTMLElement): Promise<TestEditor> {
  const dom = await waitFor(() => {
    const element = container.querySelector<HTMLElement & { editor?: TestEditor }>('.ProseMirror')
    if (!element?.editor) throw new Error('editor not mounted yet')
    return element
  })
  const editor = dom.editor!
  await waitFor(() => expect(editor.state.doc.textContent).toContain('雨水'))
  return editor
}

function blockPos(editor: Editor, blockId: string): number {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.attrs.blockId === blockId) {
      found = pos
      return false
    }
    return true
  })
  if (found === -1) throw new Error(`no block ${blockId}`)
  return found
}

/** Select "雨水" in block_002 and wait for the selection bar. */
async function selectFirstTwoChars(editor: Editor) {
  const pos = blockPos(editor, 'block_002')
  await act(async () => {
    editor.commands.setTextSelection({ from: pos + 1, to: pos + 3 })
  })
  return screen.findByTestId('dl-selection-bar')
}

/** Select "雨水" and open the custom prompt inside the 改写 menu. */
async function openCustomEditor(editor: Editor) {
  await selectFirstTwoChars(editor)
  fireEvent.click(screen.getByTestId('dl-selection-action-rewrite'))
  fireEvent.click(screen.getByTestId('dl-selection-menu-custom'))
  return screen.findByTestId('dl-selection-custom-prompt')
}

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  for (const stop of promptCleanups.splice(0)) stop()
})

test('opens the custom prompt inside the selection toolbar', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container)
  const input = await openCustomEditor(editor)
  expect(screen.getByTestId('dl-selection-bar')).toBeVisible()
  expect(document.activeElement).toBe(input)
  expect(screen.getByTestId('dl-selection-custom-submit')).toBeDisabled()
})

test('发送给 AI opens the panel and keeps the selection ready to attach', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)
  const context = renderHook(useSelectionContext)
  const onOpen = vi.fn()
  window.addEventListener(AGENT_OPEN_EVENT, onOpen)
  promptCleanups.push(() => window.removeEventListener(AGENT_OPEN_EVENT, onOpen))

  await selectFirstTwoChars(editor)
  fireEvent.click(screen.getByTestId('dl-selection-action-sendToAgent'))
  act(() => { editor.commands.setTextSelection(editor.state.selection.from) })
  expect(onOpen).toHaveBeenCalledTimes(1)
  expect(prompts).toHaveLength(0)
  expect(fetchFn).not.toHaveBeenCalled()
  expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
  expect(context.result.current).toEqual({
    episodeId: 'episode_001',
    blockType: 'action',
    anchors: [{ blockId: 'block_002', from: 0, to: 2 }],
    preview: '雨水',
  })
  act(clearSelectionContext)
  expect(context.result.current).toBeNull()
})

test('the custom instruction previews the selected text and writes only on approval', async () => {
  const { container, fetchFn, runtime } = renderView(async () => new Response('细雨'))
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)
  const before = runtime.session.getBlockText('block_002' as never)!

  const input = await openCustomEditor(editor)
  fireEvent.change(input, { target: { value: '让这句话更克制' } })
  await act(async () => {
    fireEvent.submit(screen.getByTestId('dl-selection-custom'))
  })

  await waitFor(() => expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'review'))
  const [url, request] = fetchFn.mock.calls[0]!
  expect(url).toBe('/api/dramas/dreamloom/script/rewrite')
  expect(JSON.parse(request!.body as string)).toMatchObject({
    action: 'custom',
    instruction: '让这句话更克制',
    selection: { text: '雨水', suffix: before.slice(2) },
  })
  expect(prompts).toHaveLength(0)
  expect(container.querySelector('.dl-diff-insert')).toHaveTextContent('细')
  expect(runtime.session.getBlockText('block_002' as never)).toBe(before)
  expect(screen.queryByTestId('dl-selection-bar')).toBeNull()

  fireEvent.click(screen.getByTestId('dl-rewrite-apply'))
  await waitFor(() => expect(runtime.session.getBlockText('block_002' as never)).toBe(`细雨${before.slice(2)}`))
})

test('a selection containing only a structured heading leaves the heading intact', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)
  const scenePos = blockPos(editor, 'block_001')
  await act(async () => {
    editor.commands.setTextSelection({ from: scenePos + 1, to: scenePos + 3 })
  })
  await screen.findByTestId('dl-selection-bar')
  fireEvent.click(screen.getByTestId('dl-selection-action-rewrite'))
  fireEvent.click(screen.getByTestId('dl-selection-menu-rephrase'))

  expect(prompts).toHaveLength(0)
  expect(fetchFn).not.toHaveBeenCalled()
})

test('Enter generates a preview, while Enter during composition keeps the prompt open', async () => {
  const { container, fetchFn } = renderView(async () => new Response('细雨'))
  const editor = await liveEditor(container)

  const input = await openCustomEditor(editor)
  fireEvent.change(input, { target: { value: '让这句话更克制' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(fetchFn).not.toHaveBeenCalled()
  expect(screen.getByTestId('dl-selection-custom')).toBeVisible()
  await userEvent.keyboard('{Enter}')

  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  expect(await screen.findByTestId('dl-rewrite-gate')).toBeVisible()
  expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
})

test('discarding a submitted custom rewrite keeps the original text', async () => {
  const { container, runtime } = renderView(async () => new Response('细雨'))
  const editor = await liveEditor(container)
  const before = runtime.session.getBlockText('block_002' as never)

  const input = await openCustomEditor(editor)
  fireEvent.change(input, { target: { value: '收一点' } })
  fireEvent.click(screen.getByTestId('dl-selection-custom-submit'))

  fireEvent.click(await screen.findByTestId('dl-rewrite-discard'))
  expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull()
  expect(runtime.session.getBlockText('block_002' as never)).toBe(before)
})

test('one approval applies all selected prose ranges while preserving the cue and unselected text', async () => {
  const { container, runtime, fetchFn } = renderView(async (_url, init) => {
    const { selection } = JSON.parse(init!.body as string)
    return new Response(selection.blockType === 'action' ? '隆隆' : '别出声')
  })
  const editor = await liveEditor(container)
  const actionBefore = runtime.session.getBlockText('block_002' as never)!
  const cueBefore = runtime.session.getBlockText('block_003' as never)!
  const dialogueBefore = runtime.session.getBlockText('block_004' as never)!
  act(() => {
    selectBlockRanges(editor, [
      { blockId: 'block_002', from: actionBefore.length - 2, to: actionBefore.length },
      { blockId: 'block_004', from: 0, to: 2 },
    ])
  })
  fireEvent.click(await screen.findByTestId('dl-selection-action-rewrite'))
  fireEvent.click(screen.getByTestId('dl-selection-menu-custom'))
  fireEvent.change(screen.getByTestId('dl-selection-custom-prompt'), { target: { value: '突出声音' } })
  fireEvent.click(screen.getByTestId('dl-selection-custom-submit'))

  const apply = await screen.findByTestId('dl-rewrite-apply')
  expect(fetchFn).toHaveBeenCalledTimes(2)
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(2)
  expect(runtime.session.getBlockText('block_002' as never)).toBe(actionBefore)
  expect(runtime.session.getBlockText('block_004' as never)).toBe(dialogueBefore)

  const onCommit = vi.fn()
  const unsubscribe = runtime.session.subscribeLocalUpdates(onCommit)
  try {
    await act(async () => { fireEvent.click(apply) })
    expect(runtime.session.getBlockText('block_002' as never)).toBe(`${actionBefore.slice(0, -2)}隆隆`)
    expect(runtime.session.getBlockText('block_003' as never)).toBe(cueBefore)
    expect(runtime.session.getBlockText('block_004' as never)).toBe(`别出声${dialogueBefore.slice(2)}`)
    expect(onCommit).toHaveBeenCalledTimes(1)
  } finally {
    unsubscribe()
  }
})

test('Escape closes the composer without sending anything', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)

  const input = await openCustomEditor(editor)
  fireEvent.keyDown(input, { key: 'Escape' })

  await waitFor(() => expect(screen.queryByTestId('dl-selection-custom')).toBeNull())
  expect(screen.getByTestId('dl-selection-bar')).toBeVisible()
  expect(prompts).toHaveLength(0)
  expect(fetchFn).not.toHaveBeenCalled()
  // Nothing was sent, so the document is untouched.
  expect(editor.state.doc.textContent).toContain('雨水')
})
