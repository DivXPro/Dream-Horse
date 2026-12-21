import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { createEpisode } from '@dreamloom/script-core'
import { readSelection } from '@dreamloom/script-react'
import { ScriptView } from './ScriptView.js'
import { createTestRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import { clearSelectionRequest, requestSelectionRange, useSelectionRequest } from './selection-request.js'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
})

afterEach(() => {
  cleanup()
  clearSelectionRequest()
})

/** The live editor instance, once its document carries `text`. */
async function liveEditor(container: HTMLElement, text: string): Promise<Editor> {
  const dom = await waitFor(() => {
    const element = container.querySelector<HTMLElement & { editor?: Editor }>('.ProseMirror')
    if (!element?.editor) throw new Error('editor not mounted yet')
    return element
  })
  const editor = dom.editor!
  await waitFor(() => expect(editor.state.doc.textContent).toContain(text))
  return editor
}

function blockPos(editor: Editor, blockId: string): number {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.attrs['blockId'] === blockId) {
      found = pos
      return false
    }
    return true
  })
  if (found === -1) throw new Error(`no block ${blockId}`)
  return found
}

/** Renders the view next to a probe that exposes the pending selection request. */
function renderView() {
  const runtime = createTestRuntime()
  function SelectionRequestProbe() {
    const request = useSelectionRequest()
    return <span data-testid="selection-request">{JSON.stringify(request)}</span>
  }
  const view = render(
    <AppRuntimeContext.Provider value={runtime}>
      <ScriptView />
      <SelectionRequestProbe />
    </AppRuntimeContext.Provider>,
  )
  return { runtime, ...view }
}

test('点击选区卡片后,编辑器选中卡片里的那段范围', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container, '雨水')

  act(() => {
    requestSelectionRange({
      episodeId: 'episode_001',
      anchors: [{ blockId: 'block_002', from: 0, to: 2 }],
    })
  })

  await waitFor(() => {
    expect(readSelection(editor.view)).toMatchObject({
      blockId: 'block_002',
      from: 0,
      to: 2,
      text: '雨水',
    })
  })
  // 请求已消费:同一张卡片不会在下次挂载时又抢走选区。
  await waitFor(() => expect(document.querySelector('[data-testid="selection-request"]')).toHaveTextContent('null'))
})

test('跨块的卡片选中第一块开头到最后一块结尾的整段', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container, '雨水')

  act(() => {
    requestSelectionRange({
      episodeId: 'episode_001',
      anchors: [
        { blockId: 'block_002', from: 0, to: 2 },
        { blockId: 'block_003', from: 0, to: 2 },
        { blockId: 'block_004', from: 0, to: 2 },
      ],
    })
  })

  await waitFor(() => {
    expect(readSelection(editor.view)).toMatchObject({
      blockId: 'block_002',
      from: 0,
      crossBlock: true,
      anchors: [
        { blockId: 'block_002', from: 0 },
        // 中间那块被整段覆盖。
        { blockId: 'block_003', from: 0, to: 2 },
        { blockId: 'block_004', from: 0, to: 2 },
      ],
    })
  })
  expect(editor.state.selection.from).toBeLessThan(editor.state.selection.to)
})

test('目标在另一集时先切过去,再选中那段范围', async () => {
  const { runtime, container } = renderView()
  const episodeId = createEpisode(runtime.session, { title: '第二集' })
  const action = runtime.session.getEpisodeBlocks(episodeId).find((block) => block.type === 'action')!
  runtime.session.transaction(
    () => runtime.session.setBlockText(action.blockId, '新的一场雨。'),
    'seed-second-episode',
  )
  await liveEditor(container, '雨水')

  act(() => {
    requestSelectionRange({
      episodeId,
      anchors: [{ blockId: action.blockId, from: 0, to: 2 }],
    })
  })

  // 先换集:hash 路由走到目标集。
  await waitFor(() => expect(location.hash).toContain(`/episodes/${episodeId}`))
  const editor = await liveEditor(container, '新的一场雨。')
  await waitFor(() => {
    expect(readSelection(editor.view)).toMatchObject({
      blockId: action.blockId,
      from: 0,
      to: 2,
      text: '新的',
    })
  })
})

test('在分镜子视图里点卡片会先回到写作视图,再选中那段范围', async () => {
  location.hash = '#/dramas/dreamloom/storyboard'
  const { container } = renderView()
  // 分镜视图没有剧本编辑器:请求先躺着,不该被丢掉。
  await waitFor(() => expect(container.querySelector('.ProseMirror')).toBeNull())

  act(() => {
    requestSelectionRange({
      episodeId: 'episode_001',
      anchors: [{ blockId: 'block_002', from: 0, to: 2 }],
    })
  })

  // 导航回写作视图,编辑器挂载后请求被消费,选区落在卡片描述的那一段。
  const editor = await liveEditor(container, '雨水')
  await waitFor(() => {
    expect(readSelection(editor.view)).toMatchObject({ blockId: 'block_002', from: 0, to: 2 })
  })
  await waitFor(() =>
    expect(document.querySelector('[data-testid="selection-request"]')).toHaveTextContent('null'),
  )
})

test('锚点已经失效时在重试之后丢掉请求,不留下会二次触发的请求', async () => {
  const { container } = renderView()
  const editor = await liveEditor(container, '雨水')

  act(() => {
    requestSelectionRange({
      episodeId: 'episode_001',
      anchors: [{ blockId: 'block_gone', from: 0, to: 2 }],
    })
  })
  // 块不在文档里:请求挂在编辑器事务上等一次重试——这次写入就是那次事务。
  act(() => {
    editor.commands.insertContentAt(blockPos(editor, 'block_002') + 1, '甲')
  })

  await waitFor(() =>
    expect(document.querySelector('[data-testid="selection-request"]')).toHaveTextContent('null'),
  )
})
