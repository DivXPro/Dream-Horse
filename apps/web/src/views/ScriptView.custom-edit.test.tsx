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
import { DEFAULT_SELECTION_INSTRUCTION } from '../agent/selection-prompt.js'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

type TestEditor = Editor & { state: Editor['state'] }

const ACTION_TEXT = '雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。'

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

/** Select "雨水" and open the conversational editor from More. */
async function openCustomEditor(editor: Editor) {
  await selectFirstTwoChars(editor)
  fireEvent.click(screen.getByTestId('dl-selection-action-more'))
  return screen.getByTestId('dl-selection-menu-custom')
}

function expectSelectionReference(prompt: AgentPromptRequest, blockType = 'action') {
  expect(prompt.data).toEqual({
    selection: {
      episodeId: 'episode_001',
      blockType,
      anchors: [{ blockId: 'block_002', from: 0, to: 2 }],
      preview: '雨水',
    },
  })
}

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  for (const stop of promptCleanups.splice(0)) stop()
})

test('opens an instruction composer over the selection and keeps the bar closed', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container)
  fireEvent.click(await openCustomEditor(editor))

  const input = await screen.findByTestId('dl-selection-composer-input')
  // The bar closed first: no toolbar hangs over the text while the composer is up.
  expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
  // The composer takes focus away from the editor — it is where the user types next.
  expect(document.activeElement).toBe(input)
  expect(screen.getByTestId('dl-selection-composer-submit')).toHaveTextContent('发送给 PI')
  expect(screen.getByText('发送后可以继续在对话里追问。')).toBeDefined()
})

test('the inline selection prompt sends the selection and instruction to the agent', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)

  await selectFirstTwoChars(editor)
  fireEvent.change(screen.getByTestId('dl-selection-prompt'), {
    target: { value: '让这句话更克制' },
  })
  fireEvent.click(screen.getByTestId('dl-selection-send'))

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]!.text).toBe('让这句话更克制')
  expectSelectionReference(prompts[0]!)
  // Custom instructions no longer go through the script rewrite endpoint.
  expect(fetchFn).not.toHaveBeenCalled()
  expect(screen.queryByTestId('dl-selection-composer')).toBeNull()
  expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
})

test('the larger composer sends its instruction to the agent', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)

  fireEvent.click(await openCustomEditor(editor))
  const input = await screen.findByTestId('dl-selection-composer-input')
  fireEvent.change(input, { target: { value: '让这句话更克制' } })
  await act(async () => {
    fireEvent.submit(screen.getByTestId('dl-selection-composer'))
  })

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]!.text).toBe('让这句话更克制')
  expectSelectionReference(prompts[0]!)
  expect(fetchFn).not.toHaveBeenCalled()
  expect(screen.queryByTestId('dl-selection-composer')).toBeNull()
})

test('structured selections also use the agent path', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)
  const scenePos = blockPos(editor, 'block_001')
  await act(async () => {
    editor.commands.setTextSelection({ from: scenePos + 1, to: scenePos + 3 })
  })
  fireEvent.click(await screen.findByTestId('dl-selection-action-custom'))

  expect(screen.getByTestId('dl-selection-composer-submit')).toHaveTextContent('发送给 PI')
  const input = await screen.findByTestId('dl-selection-composer-input')
  fireEvent.change(input, { target: { value: '改一下场景标题' } })
  await act(async () => {
    fireEvent.submit(screen.getByTestId('dl-selection-composer'))
  })

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]!.text).toBe('改一下场景标题')
  expect(prompts[0]!.data).toMatchObject({
    selection: {
      episodeId: 'episode_001',
      blockType: 'sceneHeading',
      anchors: [{ blockId: 'block_001', from: 0, to: 2 }],
    },
  })
  expect(fetchFn).not.toHaveBeenCalled()
  expect(screen.queryByTestId('dl-selection-composer')).toBeNull()
})

test('Enter sends through the agent, but an IME composition does not', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)

  fireEvent.click(await openCustomEditor(editor))
  const input = await screen.findByTestId('dl-selection-composer-input')
  fireEvent.change(input, { target: { value: '让这句话更克制' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(prompts).toHaveLength(0)
  expect(screen.queryByTestId('dl-selection-composer')).not.toBeNull()
  fireEvent.keyDown(input, { key: 'Enter' })

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]!.text).toBe('让这句话更克制')
  expect(fetchFn).not.toHaveBeenCalled()
  expect(screen.queryByTestId('dl-selection-composer')).toBeNull()
})

test('the submit button still sends', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)

  fireEvent.click(await openCustomEditor(editor))
  const input = await screen.findByTestId('dl-selection-composer-input')
  fireEvent.change(input, { target: { value: '收一点' } })
  // A mousedown inside the box is not a click-away.
  fireEvent.mouseDown(screen.getByTestId('dl-selection-composer-submit'))
  expect(screen.queryByTestId('dl-selection-composer')).not.toBeNull()
  await act(async () => {
    fireEvent.submit(screen.getByTestId('dl-selection-composer'))
  })

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]!.text).toBe('收一点')
  expect(fetchFn).not.toHaveBeenCalled()
})

test('Escape closes the composer without sending anything', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)

  fireEvent.click(await openCustomEditor(editor))
  const input = await screen.findByTestId('dl-selection-composer-input')
  fireEvent.keyDown(input, { key: 'Escape' })

  await waitFor(() => expect(screen.queryByTestId('dl-selection-composer')).toBeNull())
  expect(prompts).toHaveLength(0)
  expect(fetchFn).not.toHaveBeenCalled()
  // Nothing was sent, so the document is untouched.
  expect(editor.state.doc.textContent).toContain('雨水')
})

test('a click outside closes the composer without sending', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)

  fireEvent.click(await openCustomEditor(editor))
  await screen.findByTestId('dl-selection-composer-input')
  fireEvent.mouseDown(document.body)

  await waitFor(() => expect(screen.queryByTestId('dl-selection-composer')).toBeNull())
  expect(prompts).toHaveLength(0)
  expect(fetchFn).not.toHaveBeenCalled()
})

test('an empty instruction still sends the default agent instruction', async () => {
  const { container, fetchFn } = renderView()
  const prompts = captureAgentPrompts()
  const editor = await liveEditor(container)

  fireEvent.click(await openCustomEditor(editor))
  await screen.findByTestId('dl-selection-composer-input')
  await act(async () => {
    fireEvent.submit(screen.getByTestId('dl-selection-composer'))
  })

  await waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]!.text).toBe(DEFAULT_SELECTION_INSTRUCTION)
  expectSelectionReference(prompts[0]!)
  expect(fetchFn).not.toHaveBeenCalled()
})
