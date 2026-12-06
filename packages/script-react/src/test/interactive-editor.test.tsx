import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NodeSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { createDramaSession, indexChoiceGroups } from '@dreamloom/script-core'
import type { DramaSnapshot, EpisodeId } from '@dreamloom/script-core'
import { createRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ScriptEditor } from '../components/ScriptEditor.js'

const screenplay: DramaSnapshot = {
  dramaId: 'ferry',
  episodes: {
    gate: {
      episodeId: 'gate',
      title: '第一卷',
      blocks: [
        { type: 'sceneHeading', blockId: 'gate-heading', sceneId: 'gate-scene', intExt: 'EXT', timeOfDay: '夜', setId: null, omitted: false, text: '码头入口' },
        { type: 'action', blockId: 'opening', text: '保安看向闸门。' },
      ],
    },
    pier: {
      episodeId: 'pier',
      title: '第二卷',
      blocks: [
        { type: 'sceneHeading', blockId: 'pier-heading', sceneId: 'pier-scene', intExt: 'EXT', timeOfDay: '夜', setId: null, omitted: false, text: '渡轮码头' },
        { type: 'action', blockId: 'pier-opening', text: '渡轮鸣笛。' },
      ],
    },
  },
}

function blockPosition(editor: Editor, blockId: string): number {
  let position = -1
  editor.state.doc.forEach((node, pos) => {
    if (node.attrs.blockId === blockId) position = pos
  })
  expect(position).not.toBe(-1)
  return position
}

async function mountEditor() {
  const session = createDramaSession(screenplay)
  const editorRef = createRef<Editor | null>()
  function Host() {
    const [episodeId, setEpisodeId] = useState<EpisodeId>('gate')
    return (
      <ScriptEditor
        session={session}
        episodeId={episodeId}
        format="hollywood"
        interactive
        editorRef={editorRef}
        onNavigateEpisode={setEpisodeId}
      />
    )
  }
  const view = render(<Host />)
  await screen.findByText('保安看向闸门。')
  return { session, editorRef, view }
}

async function openActions(blockId: string) {
  const row = await waitFor(() => {
    const element = document.querySelector<HTMLElement>(`.dl-interaction-row[data-block-id="${blockId}"]`)
    expect(element).toBeInTheDocument()
    return element!
  })
  fireEvent.contextMenu(row)
  return within(await screen.findByRole('menu', { name: '交互命令' }))
}

async function action(blockId: string, label: string) {
  fireEvent.click((await openActions(blockId)).getByRole('menuitem', { name: label }))
}

describe('interactive screenplay editing', () => {
  it('cycles a blank action through a standalone choice without creating options', async () => {
    const { session, editorRef } = await mountEditor()
    const editor = editorRef.current!
    act(() => editor.commands.setTextSelection(blockPosition(editor, 'opening') + 1))
    fireEvent.keyDown(editor.view.dom, { key: 'Enter' })
    const blockId = editor.state.selection.$from.parent.attrs.blockId
    const tab = () => fireEvent.keyDown(editor.view.dom, { key: 'Tab' })
    tab()
    expect(editor.state.selection.$from.parent.type.name).toBe('characterCue')
    tab()
    expect(editor.state.selection.$from.parent.type.name).toBe('action')
    tab()
    expect(editor.state.selection.$from.parent.type.name).toBe('choiceGroup')
    expect(session.getEpisodeBlocks('gate').map(({ type }) => type)).toEqual([
      'sceneHeading', 'action', 'choiceGroup', 'choiceJoin',
    ])
    const join = await screen.findByText('汇合')
    expect(join.closest('.dl-branch-hidden')).not.toBeNull()
    tab()
    expect(editor.state.selection.$from.parent.type.name).toBe('transition')
    expect(session.getEpisodeBlocks('gate').map(({ type }) => type)).toEqual(['sceneHeading', 'action', 'transition'])
    expect(session.getEpisodeBlocks('gate').at(-1)?.blockId).toBe(blockId)
  })

  it('writes sibling options and a nested choice by cycling the current blank line', async () => {
    const { session, editorRef } = await mountEditor()
    const editor = editorRef.current!
    const enter = () => fireEvent.keyDown(editor.view.dom, { key: 'Enter' })
    const tab = () => fireEvent.keyDown(editor.view.dom, { key: 'Tab' })
    const type = (text: string) => act(() => editor.view.dispatch(editor.state.tr.insertText(text)))
    const cycleFromAction = () => { tab(); tab(); tab() }
    act(() => editor.commands.setTextSelection(blockPosition(editor, 'opening') + 1))
    enter()
    cycleFromAction()
    type('怎么过闸？')
    enter()
    expect(editor.state.selection.$from.parent.type.name).toBe('choiceOption')
    type('先问保安')
    enter()
    type('保安把烟按进烟灰缸。')
    enter()
    cycleFromAction()
    expect(editor.state.selection.$from.parent.type.name).toBe('choiceOption')
    tab()
    expect(editor.state.selection.$from.parent.type.name).toBe('choiceGroup')
    type('问保安什么？')
    enter()
    type('问旧航线')
    enter()
    type('他抽出一张旧航线图。')
    enter()
    cycleFromAction()
    expect(editor.state.selection.$from.parent.type.name).toBe('choiceOption')
    type('请他开闸')
    enter()
    type('保安抬起闸杆。')

    const blocks = session.getEpisodeBlocks('gate')
    const [outer, inner] = blocks.filter((block) => block.type === 'choiceGroup')
    const options = blocks.filter((block) => block.type === 'choiceOption')
    expect(options.map(({ groupId, text }) => [groupId, text])).toEqual([
      [outer?.blockId, '先问保安'],
      [inner?.blockId, '问旧航线'],
      [inner?.blockId, '请他开闸'],
    ])
    expect(inner?.parentOptionId).toBe(options[0]?.blockId)
    expect(indexChoiceGroups(blocks).invalid.size).toBe(0)
  })

  it('deletes an option branch from the keyboard and lets Enter rebuild an empty choice', async () => {
    const { session, editorRef } = await mountEditor()
    const editor = editorRef.current!
    act(() => editor.commands.insertInteractiveBlock('choiceGroup'))
    const group = session.getEpisodeBlocks('gate').find((block) => block.type === 'choiceGroup')!
    const inserted = session.getEpisodeBlocks('gate')
    const [first, second] = inserted.filter((block) => block.type === 'choiceOption')
    const firstBody = inserted[inserted.findIndex((block) => block.blockId === first!.blockId) + 1]!
    act(() => {
      editor.commands.insertContentAt(blockPosition(editor, first!.blockId) + 1, '先问保安')
      editor.commands.insertContentAt(blockPosition(editor, firstBody.blockId) + 1, '保安把烟按进烟灰缸。')
    })

    act(() => editor.commands.setTextSelection(blockPosition(editor, first!.blockId) + 1))
    fireEvent.keyDown(editor.view.dom, { key: 'Backspace' })
    expect(session.getEpisodeBlocks('gate').some((block) => block.blockId === first!.blockId)).toBe(false)
    expect(session.getEpisodeBlocks('gate').some((block) => block.blockId === firstBody.blockId)).toBe(false)
    expect(session.getEpisodeBlocks('gate').some((block) => block.blockId === second!.blockId)).toBe(true)

    act(() => editor.commands.setTextSelection(blockPosition(editor, second!.blockId) + 1))
    fireEvent.keyDown(editor.view.dom, { key: 'Backspace' })
    expect(session.getEpisodeBlocks('gate').filter((block) => block.type === 'choiceOption')).toHaveLength(0)
    expect(indexChoiceGroups(session.getEpisodeBlocks('gate'), { allowEmptyGroups: true }).invalid.size).toBe(0)

    act(() => editor.commands.setTextSelection(blockPosition(editor, group.blockId) + 1))
    fireEvent.keyDown(editor.view.dom, { key: 'Enter' })
    expect(session.getEpisodeBlocks('gate').filter((block) => block.type === 'choiceOption')).toHaveLength(1)
  })

  it('deletes the last option from its block menu', async () => {
    const { session, editorRef } = await mountEditor()
    const editor = editorRef.current!
    act(() => editor.commands.insertInteractiveBlock('choiceGroup'))
    const [first, second] = session.getEpisodeBlocks('gate').filter((block) => block.type === 'choiceOption')

    await action(first!.blockId, '删除选项')
    await action(second!.blockId, '删除选项')
    expect(session.getEpisodeBlocks('gate').filter((block) => block.type === 'choiceOption')).toHaveLength(0)
  })

  it('drags an option with its branch body to a new sibling position', async () => {
    const { session, editorRef } = await mountEditor()
    const editor = editorRef.current!
    act(() => editor.commands.insertInteractiveBlock('choiceGroup'))
    const inserted = session.getEpisodeBlocks('gate')
    const options = inserted.filter((block) => block.type === 'choiceOption')
    const [first, second] = options
    const firstBody = inserted[inserted.findIndex((block) => block.blockId === first!.blockId) + 1]!
    const secondBody = inserted[inserted.findIndex((block) => block.blockId === second!.blockId) + 1]!
    act(() => {
      editor.commands.insertContentAt(blockPosition(editor, first!.blockId) + 1, '先问保安')
      editor.commands.insertContentAt(blockPosition(editor, firstBody.blockId) + 1, '保安把烟按进烟灰缸。')
      editor.commands.insertContentAt(blockPosition(editor, second!.blockId) + 1, '翻过围栏')
      editor.commands.insertContentAt(blockPosition(editor, secondBody.blockId) + 1, '她踩着铁栏翻到另一侧。')
    })
    const optionPos = blockPosition(editor, first!.blockId)
    vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: optionPos + 1, inside: 0 })
    const pane = editor.view.dom.closest<HTMLElement>('.dl-editor-pane')!
    fireEvent.mouseMove(pane, { clientX: 0, clientY: 0 })
    const handle = pane.querySelector<HTMLButtonElement>('.dl-block-drag-handle')!
    await waitFor(() => expect(handle.dataset.visible).toBe('true'))

    const dragStart = new MouseEvent('dragstart')
    Object.defineProperty(dragStart, 'dataTransfer', {
      value: { effectAllowed: '', dropEffect: '', setData: vi.fn(), setDragImage: vi.fn() },
    })
    handle.dispatchEvent(dragStart)
    expect(pane.querySelectorAll('.dl-block-drag-shade:not([hidden])').length).toBeGreaterThan(1)

    vi.mocked(editor.view.posAtCoords).mockReturnValue({ pos: blockPosition(editor, second!.blockId) + 1, inside: 0 })
    editor.view.dom.dispatchEvent(new MouseEvent('drop', { bubbles: true, clientY: 1 }))
    const reordered = session.getEpisodeBlocks('gate')
    expect(reordered.filter((block) => block.type === 'choiceOption').map((block) => block.blockId))
      .toEqual([second!.blockId, first!.blockId])
    const groupStart = reordered.findIndex((block) => block.type === 'choiceGroup')
    const groupJoin = reordered.findIndex((block) => block.type === 'choiceJoin')
    expect(reordered.slice(groupStart + 1, groupJoin).map((block) => block.text)).toEqual([
      '翻过围栏',
      '她踩着铁栏翻到另一侧。',
      '先问保安',
      '保安把烟按进烟灰缸。',
    ])
    expect(indexChoiceGroups(session.getEpisodeBlocks('gate')).invalid.size).toBe(0)
  })

  it('writes nested choices, sibling options and shared prose through slash commands', async () => {
    const { session, editorRef } = await mountEditor()
    const editor = editorRef.current!
    const enter = () => fireEvent.keyDown(editor.view.dom, { key: 'Enter' })
    const type = (text: string) => act(() => editor.view.dispatch(editor.state.tr.insertText(text)))
    act(() => editor.commands.setTextSelection(blockPosition(editor, 'opening') + 1))
    enter()
    type('/选择')
    enter()
    type('怎么过闸？')
    enter()
    type('先问保安')
    enter()
    type('/选择')
    enter()
    type('问保安什么？')
    enter()
    type('问旧航线')
    enter()
    type('他抽出一张地图。')
    enter()
    type('/选项')
    enter()
    type('保持沉默')
    enter()
    type('/汇合')
    enter()
    type('保安打开闸门。')
    enter()
    type('/选项')
    enter()
    type('翻过围栏')
    enter()
    type('/汇合')
    enter()
    type('林萧走向渡轮。')

    const blocks = session.getEpisodeBlocks('gate')
    const [outer, inner] = blocks.filter((block) => block.type === 'choiceGroup')
    expect(outer?.text).toBe('怎么过闸？')
    const options = blocks.filter((block) => block.type === 'choiceOption')
    expect(options.map(({ groupId, text }) => [groupId, text])).toEqual([
      [outer?.blockId, '先问保安'],
      [inner?.blockId, '问旧航线'],
      [inner?.blockId, '保持沉默'],
      [outer?.blockId, '翻过围栏'],
    ])
    expect(inner?.parentOptionId).toBe(options[0]?.blockId)
    const { depth, invalid } = indexChoiceGroups(blocks)
    expect(invalid.size).toBe(0)
    expect(depth[blocks.findIndex(({ text }) => text === '保安打开闸门。')]).toBe(2)
    expect(depth[blocks.findIndex(({ text }) => text === '林萧走向渡轮。')]).toBe(0)
    const optionRow = editor.view.nodeDOM(blockPosition(editor, options[0]!.blockId)) as HTMLElement
    expect(optionRow).toHaveClass('dl-branch-indented')
    expect(within(optionRow).queryByRole('button')).not.toBeInTheDocument()
  })

  it('retains nested body, labels, and conditions when reordering options and reopening', async () => {
    const { session, editorRef, view } = await mountEditor()
    const editor = editorRef.current!
    act(() => editor.commands.setTextSelection(blockPosition(editor, 'opening') + 1))
    act(() => editor.commands.insertInteractiveBlock('choiceGroup'))
    const initial = session.getEpisodeBlocks('gate')
    const [first, second] = initial.filter((block) => block.type === 'choiceOption')
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    const firstPos = blockPosition(editor, first!.blockId)
    act(() => {
      editor.commands.insertContentAt(firstPos + 1, '和保安交谈')
      editor.commands.setTextSelection(blockPosition(editor, first!.blockId) + 1)
    })
    await action(first!.blockId, '选项规则')
    fireEvent.click(await screen.findByRole('checkbox', { name: '仅可选择一次' }))
    fireEvent.change(screen.getByRole('textbox', { name: '需要为真' }), { target: { value: '有钥匙' } })
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    act(() => editor.commands.insertInteractiveBlock('choiceGroup'))
    const nested = session.getEpisodeBlocks('gate').filter((block) => block.type === 'choiceGroup')[1]!
    await action(first!.blockId, '选项下移')

    const saved = session.exportSnapshot()
    const options = saved.episodes.gate!.blocks.filter((block) => block.type === 'choiceOption')
    expect(options.slice(0, 2).map((block) => block.blockId)).toEqual([second!.blockId, first!.blockId])
    expect(options[1]).toMatchObject({ text: '和保安交谈', once: true, conditions: { 有钥匙: true } })
    expect(saved.episodes.gate!.blocks.findIndex((block) => block.blockId === nested.blockId))
      .toBeGreaterThan(saved.episodes.gate!.blocks.findIndex((block) => block.blockId === first!.blockId))

    view.unmount()
    render(<ScriptEditor session={createDramaSession(saved)} episodeId="gate" format="hollywood" />)
    expect(await screen.findByText('和保安交谈')).toBeVisible()
    expect(screen.getAllByText('汇合')).toHaveLength(2)
  })

  it('keeps the branch boundary when a generic transaction deletes only an option marker', async () => {
    const { session, editorRef } = await mountEditor()
    act(() => editorRef.current!.commands.insertInteractiveBlock('choiceGroup'))
    const before = session.getEpisodeBlocks('gate')
    const option = before.find((block) => block.type === 'choiceOption')!
    const editor = editorRef.current!
    const position = blockPosition(editor, option.blockId)
    act(() => editor.view.dispatch(editor.state.tr
      .setSelection(NodeSelection.create(editor.state.doc, position))
      .deleteSelection()))
    expect(session.getEpisodeBlocks('gate')).toEqual(before)
  })

  it('follows a saved jump across episodes and returns to its source', async () => {
    const { editorRef, session } = await mountEditor()
    const editor = editorRef.current!
    act(() => editor.commands.setTextSelection(blockPosition(editor, 'opening') + 1))
    fireEvent.keyDown(editor.view.dom, { key: 'Enter' })
    act(() => editor.view.dispatch(editor.state.tr.insertText('/跳转')))
    fireEvent.keyDown(editor.view.dom, { key: 'Enter' })
    const target = await screen.findByRole('combobox', { name: '跳转目标' })
    fireEvent.change(target, { target: { value: '渡轮码头' } })
    fireEvent.click(await screen.findByRole('option', { name: /渡轮码头/ }))
    const jump = session.getEpisodeBlocks('gate').find((block) => block.type === 'jump')
    expect(jump?.target).toEqual({ kind: 'scene', id: 'pier-scene' })
    await action(jump!.blockId, '前往跳转目标')
    expect(await screen.findByText('渡轮鸣笛。')).toBeVisible()
    await waitFor(() => expect(document.querySelector('[data-block-type="scene-heading"]')).toHaveClass('dl-locate-flash'))
    const pierEditor = editorRef.current!
    act(() => {
      pierEditor.commands.setTextSelection(blockPosition(pierEditor, 'pier-opening') + 1)
      pierEditor.commands.insertInteractiveBlock('choiceGroup')
    })
    const group = session.getEpisodeBlocks('pier').find((block) => block.type === 'choiceGroup')!
    const menu = await openActions(group.blockId)
    const deleteItem = menu.getByRole('menuitem', { name: '删除选择组' })
    expect(menu.getAllByRole('menuitem').at(-1)).toBe(deleteItem)
    expect(menu.queryAllByRole('separator')).toHaveLength(0)
    fireEvent.click(menu.getByRole('menuitem', { name: '返回跳转处' }))
    await screen.findByText('保安看向闸门。')
    await waitFor(() => expect(document.querySelector(`[data-block-id="${jump!.blockId}"]`)).toHaveClass('dl-locate-flash'))
  })

  it('releases the folding ancestors of a target in the same episode', async () => {
    const source = createDramaSession({
      ...screenplay,
      episodes: {
        ...screenplay.episodes,
        gate: {
          ...screenplay.episodes.gate!,
          blocks: [
            ...screenplay.episodes.gate!.blocks,
            { type: 'jump', blockId: 'check-keys', target: { kind: 'block', id: 'key-note' }, text: '' },
            { type: 'choiceGroup', blockId: 'keys', text: '哪把钥匙？' },
            { type: 'choiceOption', blockId: 'metal', groupId: 'keys', text: '金属钥匙', once: false, fallback: false, conditions: {}, effects: {} },
            { type: 'action', blockId: 'key-note', text: '钥匙落在地上。' },
            { type: 'choiceJoin', blockId: 'keys-join', groupId: 'keys', text: '' },
          ],
        },
      },
    })
    render(<ScriptEditor session={source} episodeId="gate" format="hollywood" />)
    const note = await screen.findByText('钥匙落在地上。', { selector: 'p' })
    await action('metal', '折叠分支')
    await action('keys', '折叠分支')
    expect(note.closest('.dl-branch-hidden')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^前往跳转目标/ }))
    await waitFor(() => expect(screen.getByText('钥匙落在地上。', { selector: 'p' })).toHaveClass('dl-locate-flash'))
    expect(screen.getByText('钥匙落在地上。', { selector: 'p' }).closest('.dl-branch-hidden')).toBeNull()
  })

  it('copies internal jumps to the duplicate group and preserves the original target on undo', async () => {
    const { session, editorRef } = await mountEditor()
    const editor = editorRef.current!
    act(() => editor.commands.insertInteractiveBlock('choiceGroup'))
    const original = session.getEpisodeBlocks('gate').find((block) => block.type === 'choiceGroup')!
    const option = session.getEpisodeBlocks('gate').find((block) => block.type === 'choiceOption')!
    act(() => editor.commands.setTextSelection(blockPosition(editor, option.blockId) + 1))
    act(() => editor.commands.insertInteractiveBlock('jump'))
    const jump = session.getEpisodeBlocks('gate').find((block) => block.type === 'jump')!
    act(() => editor.commands.setJumpTarget(jump.blockId, { kind: 'block', id: original.blockId }))
    const before = session.getEpisodeBlocks('gate')
    await action(original.blockId, '复制选择组')

    const copied = session.getEpisodeBlocks('gate')
    const [, duplicate] = copied.filter((block) => block.type === 'choiceGroup')
    expect(duplicate?.blockId).not.toBe(original.blockId)
    const jumps = copied.filter((block) => block.type === 'jump')
    expect(jumps.map((jump) => jump.target)).toEqual([
      { kind: 'block', id: original.blockId },
      { kind: 'block', id: duplicate?.blockId },
    ])
    expect(new Set(copied.map((block) => block.blockId)).size).toBe(copied.length)
    act(() => editor.commands.undo())
    expect(session.getEpisodeBlocks('gate')).toEqual(before)
  })

  it('keeps a jump to a block after that block becomes a scene heading', async () => {
    const { editorRef, session } = await mountEditor()
    const editor = editorRef.current!
    act(() => editor.commands.setTextSelection(blockPosition(editor, 'opening') + 1))
    act(() => editor.commands.insertInteractiveBlock('jump'))
    const jump = session.getEpisodeBlocks('gate').find((block) => block.type === 'jump')!
    act(() => editor.commands.setJumpTarget(jump.blockId, { kind: 'block', id: 'opening' }))
    act(() => {
      editor.commands.setTextSelection(blockPosition(editor, 'opening') + 1)
      editor.commands.convertBlocksToFormat('sceneHeading')
    })

    expect(session.getEpisodeBlocks('gate').find((block) => block.blockId === 'opening')?.type)
      .toBe('sceneHeading')
    fireEvent.click(await screen.findByRole('button', { name: /^前往跳转目标/ }))
    await waitFor(() => expect(document.querySelector('[data-block-id="opening"]')).toHaveClass('dl-locate-flash'))
  })

  it('gives a copied prose block a distinct ID in a different episode', async () => {
    const { editorRef, session } = await mountEditor()
    const editor = editorRef.current!
    const from = blockPosition(editor, 'opening')
    const to = from + editor.state.doc.nodeAt(from)!.nodeSize
    const { dom } = editor.view.serializeForClipboard(editor.state.doc.slice(from, to))
    const otherRef = createRef<Editor | null>()
    render(<ScriptEditor session={session} episodeId="pier" format="hollywood" editorRef={otherRef} />)
    await screen.findByText('渡轮鸣笛。')
    const other = otherRef.current!
    act(() => {
      other.commands.setTextSelection(other.state.doc.content.size - 1)
      other.view.pasteHTML(dom.innerHTML, new Event('paste') as ClipboardEvent)
    })

    const paste = session.getEpisodeBlocks('pier').find((block) => block.text === '保安看向闸门。')
    expect(paste?.blockId).toBeTruthy()
    expect(paste?.blockId).not.toBe('opening')
    expect(session.getBlockEpisode('opening')).toBe('gate')
  })

  it('detects a nested choice that loses its parent after merging concurrent edits', async () => {
    const { editorRef, session } = await mountEditor()
    act(() => editorRef.current!.commands.insertInteractiveBlock('choiceGroup'))
    const [, parent] = session.getEpisodeBlocks('gate').filter((block) => block.type === 'choiceOption')
    const replica = createDramaSession()
    replica.importUpdate(session.exportUpdate())
    const replicaRef = createRef<Editor | null>()
    const replicaView = render(
      <ScriptEditor session={replica} episodeId="gate" format="hollywood" editorRef={replicaRef} />,
    )
    await waitFor(() => expect(
      replicaView.container.querySelector(`[data-block-id="${parent!.blockId}"]`),
    ).not.toBeNull())
    const other = replicaRef.current!
    act(() => editorRef.current!.commands.removeInteractiveBlock(parent!.blockId))
    act(() => {
      other.commands.setTextSelection(blockPosition(other, parent!.blockId) + 1)
      other.commands.insertInteractiveBlock('choiceGroup')
    })
    const [, nested] = replica.getEpisodeBlocks('gate').filter((block) => block.type === 'choiceGroup')
    expect(nested).toMatchObject({ parentOptionId: parent!.blockId })
    act(() => session.importUpdate(replica.exportUpdate()))

    const merged = session.getEpisodeBlocks('gate')
    const nestedIndex = merged.findIndex((block) => block.blockId === nested!.blockId)
    expect(nestedIndex).toBeGreaterThan(-1)
    expect(indexChoiceGroups(merged).invalid).toContain(nestedIndex)
  })
})
