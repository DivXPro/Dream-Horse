import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { ScriptView } from './ScriptView.js'
import { createTestRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AgentClientConfig } from '../agent/api.js'
import { AGENT_PROMPT_EVENT } from '../agent/prompt-request.js'
import type { AgentPromptRequest } from '../agent/prompt-request.js'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

type TestEditor = Editor & { state: Editor['state'] }

function renderView() {
  const fetchFn = vi.fn(async () => new Response('', { status: 500 }))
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
  return screen.findByTestId('dl-selection-action-custom')
}

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
  vi.clearAllMocks()
})

test('opens an instruction composer over the selection and keeps the bar closed', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container)
  fireEvent.click(await selectFirstTwoChars(editor))

  const input = await screen.findByTestId('dl-selection-composer-input')
  // The bar closed first: no toolbar hangs over the text while the composer is up.
  expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
  // The composer takes focus away from the editor — it is where the user types next.
  expect(document.activeElement).toBe(input)
  expect(screen.getByText('发送后可以继续在对话里追问。')).toBeDefined()
})

test('sends the instruction plus the selection anchors to the PI panel', async () => {
  const { container, fetchFn } = renderView()
  const editor = await liveEditor(container)
  const prompts: AgentPromptRequest[] = []
  const onPrompt = (event: Event) => prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
  window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)

  fireEvent.click(await selectFirstTwoChars(editor))
  const input = await screen.findByTestId('dl-selection-composer-input')
  fireEvent.change(input, { target: { value: '让这句话更克制' } })
  await act(async () => {
    fireEvent.submit(screen.getByTestId('dl-selection-composer'))
  })

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]?.text).toContain('让这句话更克制')
  // 正文只有用户的指令;原文改由 `data-selection` 的预览带到服务端(注入锚点行)。
  expect(prompts[0]?.text).not.toContain('雨水')
  expect(prompts[0]?.data?.['selection']).toEqual({
    episodeId: 'episode_001',
    blockType: 'action',
    anchors: [{ blockId: 'block_002', from: 0, to: 2 }],
    preview: '雨水',
  })
  // The composer hands the conversation to the panel and goes away; the
  // document itself is untouched (the agent writes through its own tools).
  expect(screen.queryByTestId('dl-selection-composer')).toBeNull()
  // No quick rewrite is streamed: `custom` hands the work to the conversation.
  expect(container.querySelector('.dl-preview-text')).toBeNull()
  expect(fetchFn).not.toHaveBeenCalled()
  window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
})

test('Enter sends the instruction, but an IME composition does not', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container)
  const prompts: AgentPromptRequest[] = []
  const onPrompt = (event: Event) => prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
  window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)

  fireEvent.click(await selectFirstTwoChars(editor))
  const input = await screen.findByTestId('dl-selection-composer-input')
  fireEvent.change(input, { target: { value: '让这句话更克制' } })
  // An IME candidate commit (Chinese/Japanese) owns Enter: it must not send
  // the half-typed instruction.
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(prompts).toHaveLength(0)
  expect(screen.queryByTestId('dl-selection-composer')).not.toBeNull()
  fireEvent.keyDown(input, { key: 'Enter' })

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]?.text).toContain('让这句话更克制')
  expect(screen.queryByTestId('dl-selection-composer')).toBeNull()
  window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
})

test('Escape closes the composer without sending anything', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container)
  const prompts: AgentPromptRequest[] = []
  const onPrompt = (event: Event) => prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
  window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)

  fireEvent.click(await selectFirstTwoChars(editor))
  const input = await screen.findByTestId('dl-selection-composer-input')
  fireEvent.keyDown(input, { key: 'Escape' })

  await waitFor(() => expect(screen.queryByTestId('dl-selection-composer')).toBeNull())
  expect(prompts).toHaveLength(0)
  // Nothing was sent, so the document is untouched.
  expect(editor.state.doc.textContent).toContain('雨水')
  window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
})

// The Enter guard sits on the input; the form's own submit still serves the
// button.
test('the submit button still sends', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container)
  const prompts: AgentPromptRequest[] = []
  const onPrompt = (event: Event) => prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
  window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)

  fireEvent.click(await selectFirstTwoChars(editor))
  const input = await screen.findByTestId('dl-selection-composer-input')
  fireEvent.change(input, { target: { value: '收一点' } })
  // A mousedown inside the box is not a click-away.
  fireEvent.mouseDown(screen.getByTestId('dl-selection-composer-submit'))
  expect(screen.queryByTestId('dl-selection-composer')).not.toBeNull()
  await act(async () => {
    fireEvent.submit(screen.getByTestId('dl-selection-composer'))
  })

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]?.text).toContain('收一点')
  window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
})

test('a click outside closes the composer without sending', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container)
  const prompts: AgentPromptRequest[] = []
  const onPrompt = (event: Event) => prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
  window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)

  fireEvent.click(await selectFirstTwoChars(editor))
  await screen.findByTestId('dl-selection-composer-input')
  fireEvent.mouseDown(document.body)

  await waitFor(() => expect(screen.queryByTestId('dl-selection-composer')).toBeNull())
  expect(prompts).toHaveLength(0)
  window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
})

test('an empty instruction still sends a default rewrite request', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container)
  const prompts: AgentPromptRequest[] = []
  const onPrompt = (event: Event) => prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
  window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)

  fireEvent.click(await selectFirstTwoChars(editor))
  await screen.findByTestId('dl-selection-composer-input')
  await act(async () => {
    fireEvent.submit(screen.getByTestId('dl-selection-composer'))
  })

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]?.text.length).toBeGreaterThan(0)
  expect(prompts[0]?.data?.['selection']).toMatchObject({ episodeId: 'episode_001' })
  window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
})

afterEach(cleanup)
