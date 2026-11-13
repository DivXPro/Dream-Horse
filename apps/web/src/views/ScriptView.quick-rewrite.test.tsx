import '@testing-library/jest-dom/vitest'
import { beforeEach, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import type { Editor } from '@tiptap/core'
import { createDramaSession, seedFeatureFilm } from '@dreamloom/script-core'
import type { CharacterId, DramaSnapshot, ScriptNode } from '@dreamloom/script-core'
import { ScriptView } from './ScriptView.js'
import { createTestRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import type { AgentClientConfig } from '../agent/api.js'
import type { HistoryBatchPayload } from '../agent/history/api.js'
import { HistoryRecorder } from '../agent/history/recorder.js'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

const ACTION_TEXT = '雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。'

const encoder = new TextEncoder()

/** A rewrite response whose chunks the test releases one by one. */
function controlledStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(next) {
        controller = next
      },
    }),
    { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } },
  )
  return {
    response,
    push: (text: string) => controller.enqueue(encoder.encode(text)),
    close: () => controller.close(),
    fail: (error: unknown) => controller.error(error),
  }
}

type TestEditor = Editor & { state: Editor['state'] }

function renderView(
  fetchFn: typeof fetch,
  session?: AppRuntime['session'],
  history?: AppRuntime['history'],
) {
  const runtime = {
    ...createTestRuntime(),
    ...(session ? { session } : {}),
    ...(history ? { history } : {}),
    agent: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn } as AgentClientConfig,
  }
  const view = render(
    <AppRuntimeContext.Provider value={runtime}>
      <ScriptView />
    </AppRuntimeContext.Provider>,
  )
  return { runtime, ...view }
}

/** The live editor; Tiptap keeps the instance on its DOM node. */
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

/** Select "雨水" in block_002 and wait for the selection bar's primary action. */
async function selectFirstTwoChars(editor: Editor) {
  const pos = blockPos(editor, 'block_002')
  await act(async () => {
    editor.commands.setTextSelection({ from: pos + 1, to: pos + 3 })
  })
  return screen.findByTestId('dl-selection-action-polish')
}

/** Run a primary edit directly, or open More for the secondary actions. */
async function pickRewrite(action: 'polish' | 'tighten' | 'expand' | 'translate') {
  if (action === 'polish' || action === 'tighten') {
    fireEvent.click(await screen.findByTestId(`dl-selection-action-${action}`))
    return
  }
  fireEvent.click(await screen.findByTestId('dl-selection-action-more'))
  fireEvent.click(screen.getByTestId(`dl-selection-menu-${action}`))
}

/** The fixture with a character mention at char 2 of block_002 (splits its text). */
function seedWithMention(): DramaSnapshot {
  const snapshot: DramaSnapshot = { ...seedFeatureFilm(), dramaId: 'dreamloom' }
  const action = snapshot.episodes.episode_001!.blocks.find(
    (block) => block.type === 'action',
  ) as Extract<ScriptNode, { type: 'action' }>
  action.mentions = [{ characterId: 'character_001' as CharacterId, index: 2 }]
  return snapshot
}

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
  vi.clearAllMocks()
})

test('streams into a proposal and writes only after approval', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const { container, runtime } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))

  // The request carries the server contract: the action, its localized
  // instruction, the selected fragment and the scene context.
  const [url, init] = fetchFn.mock.calls[0]!
  expect(url).toBe('/api/dramas/dreamloom/script/rewrite')
  expect(JSON.parse(init.body as string)).toEqual({
    action: 'tighten',
    instruction: '精简:删掉冗余,保留信息点',
    locale: 'zh-CN',
    selection: {
      text: '雨水',
      blockType: 'action',
      prefix: '',
      suffix: ACTION_TEXT.slice(2),
    },
    context: {
      episodeTitle: '暗河',
      sceneHeading: '内景. 旧货码头 - 夜',
      prevBlocks: [],
      nextBlocks: ['林萧', '我被跟踪了。'],
      characters: [{ name: '林萧' }],
    },
  })

  await act(async () => {
    stream.push('冷风')
  })
  expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'streaming')
  // Streaming keeps the editor locked, but the selected text stays untouched:
  // no strikethrough and no inserted fragment until the model finishes.
  expect(container.querySelector('.dl-diff-insert')).toBeNull()
  expect(container.querySelector('.dl-diff-delete')).toBeNull()
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'false')
  await act(async () => {
    stream.push('灌了进来。')
  })
  expect(container.querySelector('.dl-diff-insert')).toBeNull()
  expect(container.querySelector('.dl-diff-delete')).toBeNull()
  // Nothing is written while the stream is running.
  expect(runtime.session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)

  await act(async () => {
    stream.close()
  })

  // The finished stream is still a proposal: the original text and history are
  // untouched until the user approves it.
  await waitFor(() =>
    expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'review'),
  )
  expect(runtime.session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'false')
  await waitFor(() =>
    expect(container.querySelector('.dl-diff-insert')?.textContent).toBe('冷风灌了进来。'),
  )
  expect(container.querySelector('.dl-diff-delete')?.textContent).toBe('雨水')

  fireEvent.click(screen.getByTestId('dl-rewrite-apply'))
  await waitFor(() =>
    expect(runtime.session.getBlockText('block_002' as never)).toBe(
      `冷风灌了进来。${ACTION_TEXT.slice(2)}`,
    ),
  )
  await waitFor(() => expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull())
  expect(toast.error).not.toHaveBeenCalled()
})

test('anchors the confirmation card above the selection and inside the paper', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const { container } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  const paper = screen.getByTestId('dl-paper')
  vi.spyOn(paper, 'getBoundingClientRect').mockReturnValue({
    x: 100,
    y: 0,
    left: 100,
    top: 0,
    right: 916,
    bottom: 1200,
    width: 816,
    height: 1200,
    toJSON: () => ({}),
  })
  const coordsAtPos = vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({
    left: 500,
    right: 520,
    top: 220,
    bottom: 240,
  })

  await pickRewrite('tighten')

  const anchor = await screen.findByTestId('dl-rewrite-gate-anchor')
  await waitFor(() =>
    expect(anchor).toHaveStyle({ top: '144px', left: '248px', width: '520px' }),
  )
  // 520px card centered inside the 816px paper starting at x=100.
  expect(Number.parseFloat(anchor.style.left)).toBe(100 + (816 - 520) / 2)
  expect(Number.parseFloat(anchor.style.width)).toBeLessThanOrEqual(816 - 16)
  expect(anchor).toContainElement(screen.getByTestId('dl-rewrite-gate'))

  coordsAtPos.mockReturnValue({ left: 500, right: 520, top: 320, bottom: 340 })
  fireEvent.scroll(window)
  await waitFor(() => expect(anchor).toHaveStyle({ top: '244px' }))
})

test('shows the approved rewrite as an inline diff and exits on press', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const { container, runtime } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    stream.push('冷风灌了进来。')
    stream.close()
  })

  await waitFor(() =>
    expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'review'),
  )
  expect(runtime.session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
  fireEvent.click(screen.getByTestId('dl-rewrite-apply'))

  await waitFor(() =>
    expect(runtime.session.getBlockText('block_002' as never)).toBe(
      `冷风灌了进来。${ACTION_TEXT.slice(2)}`,
    ),
  )
  await waitFor(() =>
    expect(container.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0),
  )
  expect(container.querySelectorAll('[data-dl-diff="delete"]').length).toBeGreaterThan(0)
  expect(screen.queryByTestId('script-diff-banner')).toBeNull()
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'false')

  // The same press-to-exit contract as the agent change-card review.
  const elementFromPoint = vi.fn(() => null)
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: elementFromPoint })
  try {
    fireEvent.mouseDown(container.querySelector('.ProseMirror')!)
  } finally {
    delete (document as { elementFromPoint?: unknown }).elementFromPoint
  }
  await waitFor(() =>
    expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true'),
  )
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)
})

test('aborts the rewrite when the user edits the document mid-stream', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const { container, runtime } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    stream.push('冷风')
  })

  const pos = blockPos(editor, 'block_002')
  await act(async () => {
    editor.commands.insertContentAt(pos + 3, '又')
  })

  await act(async () => {
    stream.close()
  })
  await waitFor(() => expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull())

  // The user's own edit stands; the abandoned rewrite is nowhere in the block.
  const text = runtime.session.getBlockText('block_002' as never) ?? ''
  expect(text).toContain('又')
  expect(text).not.toContain('冷风')
  expect(toast.error).not.toHaveBeenCalled()
})

test('locks the editor while processing and can start again after cancelling', async () => {
  const first = controlledStream()
  const second = controlledStream()
  const streams = [first, second]
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => {
    const next = streams.shift()
    if (!next) throw new Error('unexpected extra request')
    return next.response
  })
  const { container, runtime } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  const pos = blockPos(editor, 'block_002')
  await selectFirstTwoChars(editor)
  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    first.push('旧改写')
  })
  expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'streaming')
  expect(container.querySelector('.dl-diff-insert')).toBeNull()
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'false')

  fireEvent.keyDown(window, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull())
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true')
  await act(async () => {
    first.close()
  })

  // The old selection is still in the document; collapse it first so the same
  // two characters publish a fresh selection snapshot after the editor unlocks.
  await act(async () => {
    editor.commands.setTextSelection(pos + 1)
  })
  await selectFirstTwoChars(editor)
  await pickRewrite('expand')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2))
  expect(container.querySelector('.dl-diff-insert')).toBeNull()
  await act(async () => {
    second.push('新改写')
  })
  expect(container.querySelector('.dl-diff-insert')).toBeNull()

  await act(async () => {
    second.close()
  })

  await waitFor(() =>
    expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'review'),
  )
  expect(runtime.session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
  fireEvent.click(screen.getByTestId('dl-rewrite-apply'))
  await waitFor(() =>
    expect(runtime.session.getBlockText('block_002' as never)).toBe(
      `新改写${ACTION_TEXT.slice(2)}`,
    ),
  )
  expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull()
  expect(toast.error).not.toHaveBeenCalled()
})

test('stops a rewrite in flight when the user presses Escape', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const { container, runtime } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    stream.push('冷风')
  })

  fireEvent.keyDown(window, { key: 'Escape' })
  await act(async () => {
    stream.close()
  })

  await waitFor(() => expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull())
  expect(runtime.session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
  expect(toast.error).not.toHaveBeenCalled()
})

test('clears the proposal and reports a failed rewrite', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const { container, runtime } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    stream.push('冷风')
  })

  // The server destroys the socket on provider failure; the client sees a
  // broken stream and must not commit the fragment it received.
  await act(async () => {
    stream.fail(new TypeError('terminated'))
  })

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('AI 改写失败,请重试'))
  expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull()
  expect(runtime.session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
})

test('rewrites a range before an inline mention without unlinking the mention', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const session = createDramaSession(seedWithMention())
  const { container } = renderView(fetchFn as unknown as typeof fetch, session)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  const replacement = '冷风灌了进来。'
  await act(async () => {
    stream.push(replacement)
    stream.close()
  })
  await waitFor(() =>
    expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'review'),
  )
  fireEvent.click(screen.getByTestId('dl-rewrite-apply'))

  await waitFor(() =>
    expect(session.getBlockText('block_002' as never)).toBe(
      `${replacement}${ACTION_TEXT.slice(2)}`,
    ),
  )
  const written = session
    .exportSnapshot()
    .episodes.episode_001!.blocks.find((block) => block.blockId === 'block_002')!
  expect('mentions' in written && written.mentions).toEqual([
    { characterId: 'character_001', index: replacement.length },
  ])
})

test('stays quiet when the transport fails after the user aborted', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const { container, runtime } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    stream.push('冷风')
  })

  fireEvent.keyDown(window, { key: 'Escape' })
  // A transport that ignores the abort reports the torn socket as its own error;
  // that is still the user's abort, not a failure worth a toast.
  await act(async () => {
    stream.fail(new TypeError('terminated'))
  })

  await waitFor(() => expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull())
  expect(toast.error).not.toHaveBeenCalled()
  expect(runtime.session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
})

test('treats a rewrite that produced no text as a failure', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const { container, runtime } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    stream.close()
  })

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('AI 改写失败,请重试'))
  expect(runtime.session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
})

test('records the committed rewrite as a quick-action history turn', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const session = createDramaSession({ ...seedFeatureFilm(), dramaId: 'dreamloom' })
  const posted: HistoryBatchPayload[][] = []
  // A real recorder (not a stub): the batch's `source`/`instruction` come from
  // the turn the view opens around the commit, not from the test.
  const history = new HistoryRecorder({
    session,
    post: async (batches) => {
      posted.push(batches)
    },
  })
  const stopHistory = history.start()
  const { container } = renderView(fetchFn as unknown as typeof fetch, session, history)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    stream.push('冷风灌了进来。')
    stream.close()
  })
  await waitFor(() =>
    expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'review'),
  )
  expect(session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
  expect(posted.flat()).toHaveLength(0)

  fireEvent.click(screen.getByTestId('dl-rewrite-apply'))
  await waitFor(() =>
    expect(session.getBlockText('block_002' as never)).toBe(
      `冷风灌了进来。${ACTION_TEXT.slice(2)}`,
    ),
  )

  // The commit is posted as its own batch, tagged so the history tab labels it
  // 「快捷动作」 instead of 「手动」. Its diff/approval already happened inline,
  // so it deliberately does not create an Agent change card.
  await waitFor(() => expect(posted.flat()).toHaveLength(1))
  const [batch] = posted.flat()
  expect(batch!.source).toBe('quick-action')
  expect(batch!.instruction).toBe('精简:删掉冗余,保留信息点')
  expect(batch!.toolName).toBe('script_rewrite')
  expect(batch!.events.map((event) => event.blockId)).toEqual(['block_002'])
  stopHistory()
})

test('discarding a review keeps the original text and records no history', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const session = createDramaSession({ ...seedFeatureFilm(), dramaId: 'dreamloom' })
  const posted: HistoryBatchPayload[][] = []
  const history = new HistoryRecorder({
    session,
    post: async (batches) => {
      posted.push(batches)
    },
  })
  const stopHistory = history.start()
  const { container } = renderView(fetchFn as unknown as typeof fetch, session, history)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    stream.push('冷风灌了进来。')
    stream.close()
  })
  await waitFor(() =>
    expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'review'),
  )

  fireEvent.click(screen.getByTestId('dl-rewrite-discard'))

  await waitFor(() => expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull())
  expect(session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true')
  expect(posted.flat()).toHaveLength(0)
  stopHistory()
})

test('Escape discards a review without applying it', async () => {
  const stream = controlledStream()
  const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => stream.response)
  const { container, runtime } = renderView(fetchFn as unknown as typeof fetch)
  const editor = await liveEditor(container)
  await selectFirstTwoChars(editor)

  await pickRewrite('tighten')
  await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1))
  await act(async () => {
    stream.push('冷风灌了进来。')
    stream.close()
  })
  await waitFor(() =>
    expect(screen.getByTestId('dl-rewrite-gate')).toHaveAttribute('data-phase', 'review'),
  )

  fireEvent.keyDown(window, { key: 'Escape' })

  await waitFor(() => expect(screen.queryByTestId('dl-rewrite-gate')).toBeNull())
  expect(runtime.session.getBlockText('block_002' as never)).toBe(ACTION_TEXT)
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true')
})
