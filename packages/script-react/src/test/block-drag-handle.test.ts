import { describe, expect, it, vi } from 'vitest'
import { createDramaSession, seedFeatureFilm } from '@dreamloom/script-core'
import { TextSelection } from '@tiptap/pm/state'
import { createScriptEditor, setScriptLanguage } from '../index.js'
import {
  BLOCK_FORMAT_MENU_EVENT,
  createGhostElement,
  moveBlockTransaction,
  moveBlocksTransaction,
} from '../extensions/block-drag-handle.js'
import {
  getScriptComponents,
  registerScriptComponents,
} from '../component-registry.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Top-level block summaries in document order: [type, firstChars]. */
function blockOrder(editor: ReturnType<typeof createScriptEditor>): string[] {
  const order: string[] = []
  editor.state.doc.forEach((node) => {
    order.push(`${node.type.name}:${node.textContent.slice(0, 12)}`)
  })
  return order
}

/** Document start position of the i-th top-level block. */
function blockPos(editor: ReturnType<typeof createScriptEditor>, index: number): number {
  let pos = 0
  for (let i = 0; i < index; i += 1) {
    const node = editor.state.doc.child(i)
    pos += node.nodeSize
  }
  return pos
}

function docEnd(editor: ReturnType<typeof createScriptEditor>): number {
  return editor.state.doc.content.size
}

describe('block drag move', () => {
  it('moves a top-level block after a later block', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const before = blockOrder(editor)

    // Move block 0 to the very end of the document.
    const tr = moveBlockTransaction(editor.state, blockPos(editor, 0), docEnd(editor))
    expect(tr).not.toBeNull()
    editor.view.dispatch(tr!)
    const after = blockOrder(editor)
    expect(after.length).toBe(before.length)
    expect(after[after.length - 1]).toBe(before[0])
    expect(after[0]).toBe(before[1])
    editor.destroy()
  })

  it('moves a later block before an earlier block', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const before = blockOrder(editor)

    // Move the last block to the document start.
    const lastIndex = editor.state.doc.childCount - 1
    const tr = moveBlockTransaction(editor.state, blockPos(editor, lastIndex), 0)
    expect(tr).not.toBeNull()
    editor.view.dispatch(tr!)
    const after = blockOrder(editor)
    expect(after.length).toBe(before.length)
    expect(after[0]).toBe(before[before.length - 1])
    expect(after[1]).toBe(before[0])
    editor.destroy()
  })

  it('is a no-op when dropping into the block’s own span', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const pos = blockPos(editor, 1)
    const size = editor.state.doc.child(1).nodeSize
    // Dropping at the block's own start, inside it, or right at its end.
    expect(moveBlockTransaction(editor.state, pos, pos)).toBeNull()
    expect(moveBlockTransaction(editor.state, pos, pos + size)).toBeNull()
    editor.destroy()
  })

  it('keeps block attributes (blockId, scene fields) through the move', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    // Find the first scene heading and move it after the next block.
    let headingPos = -1
    let headingAttrs: Record<string, unknown> | null = null
    editor.state.doc.forEach((node, offset) => {
      if (headingPos === -1 && node.type.name === 'sceneHeading') {
        headingPos = offset
        headingAttrs = { ...node.attrs }
      }
    })
    expect(headingPos).toBeGreaterThanOrEqual(0)
    const headingSize = editor.state.doc.nodeAt(headingPos)!.nodeSize
    const dropPos = headingPos + headingSize + editor.state.doc.nodeAt(headingPos + headingSize)!.nodeSize
    const tr = moveBlockTransaction(editor.state, headingPos, dropPos)
    expect(tr).not.toBeNull()
    editor.view.dispatch(tr!)

    // Find the heading by blockId and compare attrs.
    let found: Record<string, unknown> | null = null
    editor.state.doc.forEach((node) => {
      if (node.attrs.blockId === headingAttrs!['blockId']) found = { ...node.attrs }
    })
    expect(found).toEqual(headingAttrs)
    editor.destroy()
  })

  it('moves the caret into the moved block', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    const tr = moveBlockTransaction(editor.state, blockPos(editor, 0), docEnd(editor))
    editor.view.dispatch(tr!)
    const $from = editor.state.selection.$from
    const last = editor.state.doc.lastChild!
    const lastPos = editor.state.doc.content.size - last.nodeSize
    expect(editor.state.selection.from).toBeGreaterThan(lastPos)
    expect($from.parent.type.name).toBe(last.type.name)
    editor.destroy()
  })
})

describe('multi-block drag move', () => {
  it('moves two adjacent blocks together after later content', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const before = blockOrder(editor)
    const blockIds = [editor.state.doc.child(0).attrs.blockId, editor.state.doc.child(1).attrs.blockId]
    const start = blockPos(editor, 0)
    const end = blockPos(editor, 2)

    const tr = moveBlocksTransaction(editor.state, start, end, docEnd(editor))
    editor.view.dispatch(tr!)

    const after = blockOrder(editor)
    expect(after.slice(-2)).toEqual(before.slice(0, 2))
    expect(after[0]).toBe(before[2])
    expect(editor.state.doc.child(editor.state.doc.childCount - 2).attrs.blockId).toBe(blockIds[0])
    expect(editor.state.doc.child(editor.state.doc.childCount - 1).attrs.blockId).toBe(blockIds[1])
    editor.destroy()
  })

  it('moves two adjacent blocks together before earlier content', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const before = blockOrder(editor)
    const lastIndex = editor.state.doc.childCount - 1
    const start = blockPos(editor, lastIndex - 1)
    const end = docEnd(editor)

    const tr = moveBlocksTransaction(editor.state, start, end, 0)
    editor.view.dispatch(tr!)

    expect(blockOrder(editor).slice(0, 2)).toEqual(before.slice(-2))
    expect(blockOrder(editor)[2]).toBe(before[0])
    editor.destroy()
  })

  it('is a no-op when dropping anywhere within the dragged range', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const start = blockPos(editor, 0)
    const end = blockPos(editor, 2)

    expect(moveBlocksTransaction(editor.state, start, end, start)).toBeNull()
    expect(moveBlocksTransaction(editor.state, start, end, start + 1)).toBeNull()
    expect(moveBlocksTransaction(editor.state, start, end, end)).toBeNull()
    editor.destroy()
  })
})

describe('selection-aware block dragging', () => {
  it('drags every block covered by the selection from a handle inside it', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element,
    })
    await nextTick()
    const before = blockOrder(editor)
    const sourceText = [0, 1].map((index) => editor.view.nodeDOM(blockPos(editor, index))?.textContent)
    editor.view.dispatch(editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, blockPos(editor, 0) + 1, blockPos(editor, 1) + 1),
    ))
    const coords = vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: 1, inside: 0 })
    const handle = element.querySelector<HTMLButtonElement>('.dl-block-drag-handle')!
    handle.dispatchEvent(new MouseEvent('mouseenter'))
    const dataTransfer = {
      effectAllowed: '',
      dropEffect: '',
      setData: vi.fn(),
      setDragImage: vi.fn(),
    }
    const dragStart = new MouseEvent('dragstart')
    Object.defineProperty(dragStart, 'dataTransfer', { value: dataTransfer })

    handle.dispatchEvent(dragStart)

    expect(element.querySelectorAll('.dl-block-drag-shade:not([hidden])')).toHaveLength(2)
    const ghostBlocks = document.querySelectorAll('.dl-block-drag-ghost > *')
    expect(Array.from(ghostBlocks, (block) => block.textContent)).toEqual(sourceText)
    coords.mockReturnValue({ pos: blockPos(editor, 2) + 1, inside: 0 })
    const drop = new MouseEvent('drop', { bubbles: true, clientY: 100 })
    Object.defineProperty(drop, 'dataTransfer', { value: dataTransfer })
    editor.view.dom.dispatchEvent(drop)

    const after = blockOrder(editor)
    expect(after[0]).toBe(before[2])
    expect(after.slice(1, 3)).toEqual(before.slice(0, 2))
    editor.destroy()
    element.remove()
  })
})

describe('drag ghost customization', () => {
  it('applies className and style overrides to the ghost card', () => {
    const source = document.createElement('p')
    source.textContent = '一段动作'
    document.body.appendChild(source)
    const ghost = createGhostElement(source, {
      className: 'my-ghost',
      style: { border: '2px dashed rgb(61, 139, 104)', opacity: '0.8' },
    })
    expect(ghost.className).toBe('dl-block-drag-ghost my-ghost')
    expect(ghost.style.border).toBe('2px dashed rgb(61, 139, 104)')
    expect(ghost.style.opacity).toBe('0.8')
    // The cloned block rides along inside the card.
    expect(ghost.textContent).toBe('一段动作')
    source.remove()
  })

  it('clones every dragged block into the ghost in document order', () => {
    const first = document.createElement('p')
    const second = document.createElement('p')
    first.textContent = '第一段'
    second.textContent = '第二段'

    const ghost = createGhostElement([first, second])

    expect(ghost.children).toHaveLength(2)
    expect(ghost.textContent).toBe('第一段第二段')
  })

  it('registry: blockDrag pieces merge per key and unregister restores', () => {
    expect(getScriptComponents().blockDrag).toBeUndefined()
    const unregister = registerScriptComponents({
      blockDrag: {
        ghost: { className: 'custom-ghost', style: { opacity: '0.7' } },
        dropLine: { style: { background: 'red' } },
      },
    })
    expect(getScriptComponents().blockDrag?.ghost?.className).toBe('custom-ghost')
    // A later registration merges per piece: ghost kept, shade added.
    const unregister2 = registerScriptComponents({
      blockDrag: { shade: { className: 'my-shade' } },
    })
    expect(getScriptComponents().blockDrag?.shade?.className).toBe('my-shade')
    expect(getScriptComponents().blockDrag?.ghost?.className).toBe('custom-ghost')
    unregister2()
    expect(getScriptComponents().blockDrag?.shade).toBeUndefined()
    expect(getScriptComponents().blockDrag?.dropLine?.style).toEqual({
      background: 'red',
    })
    unregister()
    expect(getScriptComponents().blockDrag).toBeUndefined()
  })

  it('applies the registered handle className and icon to the grip', async () => {
    const unregister = registerScriptComponents({
      blockDrag: {
        handle: { className: 'my-grip', icon: '<svg data-testicon="dots" />' },
      },
    })
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element,
    })
    await nextTick()
    const handle = element.querySelector('.dl-block-drag-handle')!
    expect(handle.className).toBe('dl-block-drag-handle my-grip')
    expect(handle.querySelector('[data-testicon="dots"]')).not.toBeNull()
    editor.destroy()
    element.remove()
    unregister()
  })

  it('shows the block type icon with the drag handle and removes it on destroy', async () => {
    const typeIcon = vi.fn((type: string) => `<svg data-type="${type}" />`)
    const unregister = registerScriptComponents({
      blockDrag: {
        typeIcon,
        typeHandle: { className: 'my-type-handle' },
      },
    })
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element,
    })
    await nextTick()
    vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: 1, inside: 0 })

    const handle = element.querySelector<HTMLButtonElement>('.dl-block-drag-handle')!
    handle.dispatchEvent(new MouseEvent('mouseenter'))
    const typeHandle = element.querySelector<HTMLButtonElement>('.dl-block-type-handle')!
    expect(typeHandle.dataset.visible).toBe('true')
    expect(handle.dataset.visible).toBe('true')
    expect(typeHandle.classList.contains('my-type-handle')).toBe(true)
    expect(typeHandle.querySelector('svg')?.getAttribute('data-type')).toBe('sceneHeading')
    expect(typeHandle.querySelector('.dl-block-type-tooltip')?.textContent).toBe('场次')
    expect(handle.querySelector('.dl-block-drag-tooltip')?.textContent).toBe('拖动以调整顺序')
    expect(handle.getAttribute('aria-label')).toBe('拖动以调整顺序')

    editor.view.dom.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    editor.view.dom.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    expect(typeIcon).toHaveBeenCalledTimes(1)

    editor.destroy()
    expect(element.querySelector('.dl-block-type-handle')).toBeNull()
    expect(element.querySelector('.dl-block-drag-handle')).toBeNull()
    element.remove()
    unregister()
  })

  it('opens the format menu from the block handler without selecting raw text', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element,
    })
    await nextTick()
    vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: 1, inside: 0 })
    const handle = element.querySelector<HTMLButtonElement>('.dl-block-drag-handle')!
    handle.dispatchEvent(new MouseEvent('mouseenter'))
    const onFormatMenu = vi.fn()
    editor.view.dom.addEventListener(BLOCK_FORMAT_MENU_EVENT, onFormatMenu)

    editor.commands.focus()
    editor.commands.setTextSelection({ from: 1, to: 5 })
    handle.click()

    expect(onFormatMenu).toHaveBeenCalledTimes(1)
    expect(editor.state.selection.empty).toBe(true)
    expect(editor.state.selection).toBeInstanceOf(TextSelection)
    editor.destroy()
    element.remove()
  })
})

describe('block handle hit testing', () => {
  async function setupEditor() {
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element,
    })
    await nextTick()
    Object.defineProperty(editor.view.dom, 'clientWidth', {
      configurable: true,
      value: 816,
    })
    editor.view.dom.style.paddingLeft = '144px'
    editor.view.dom.style.paddingRight = '96px'
    vi.spyOn(editor.view.dom, 'getBoundingClientRect').mockReturnValue({
      x: 273,
      y: 0,
      left: 273,
      right: 1089,
      top: 0,
      bottom: 600,
      width: 816,
      height: 600,
      toJSON: () => ({}),
    } as DOMRect)
    return { editor, element }
  }

  it('probes inside the text column when the pointer is over the gutter handle', async () => {
    const { editor, element } = await setupEditor()
    const posAtCoords = vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({
      pos: 1,
      inside: 0,
    })
    const handle = element.querySelector<HTMLButtonElement>('.dl-block-drag-handle')!

    // The handle spans x=391..415; the text column starts at 417. Probing the
    // pointer position itself hits the handle, which ProseMirror resolves to
    // the document boundary (block 0) instead of the block under the cursor.
    handle.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        clientX: 403,
        clientY: 100,
      }),
    )

    expect(posAtCoords).toHaveBeenLastCalledWith({ left: 421, top: 100 })
    expect(handle.dataset.visible).toBe('true')
    editor.destroy()
    element.remove()
  })

  it('uses the same text-column probe when entering the type handle directly', async () => {
    const { editor, element } = await setupEditor()
    const posAtCoords = vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({
      pos: 1,
      inside: 0,
    })
    const typeHandle = element.querySelector<HTMLButtonElement>('.dl-block-type-handle')!

    typeHandle.dispatchEvent(new MouseEvent('mouseenter', { clientY: 100 }))

    expect(posAtCoords).toHaveBeenLastCalledWith({ left: 421, top: 100 })
    expect(typeHandle.dataset.visible).toBe('true')
    editor.destroy()
    element.remove()
  })
})

describe('block drag handle i18n', () => {
  it('refreshes the type-handle chrome on the next hover after a language switch, even across same-type blocks', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element,
    })
    await nextTick()

    // Positions inside two distinct sceneHeading blocks (same block type).
    const headingPositions: number[] = []
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'sceneHeading') headingPositions.push(pos + 1)
      return headingPositions.length < 2
    })
    expect(headingPositions.length).toBeGreaterThanOrEqual(2)

    const posAtCoords = vi.spyOn(editor.view, 'posAtCoords')
    posAtCoords.mockReturnValue({ pos: headingPositions[0]!, inside: 1 })
    const typeHandle = element.querySelector<HTMLButtonElement>('.dl-block-type-handle')!

    editor.view.dom.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    expect(typeHandle.querySelector('.dl-block-type-tooltip')?.textContent).toBe('场次')
    expect(typeHandle.getAttribute('aria-label')).toBe('选择场次格式')
    const handle = element.querySelector<HTMLButtonElement>('.dl-block-drag-handle')!
    expect(handle.querySelector('.dl-block-drag-tooltip')?.textContent).toBe('拖动以调整顺序')

    // Language switch without hiding the handle; hover ANOTHER sceneHeading.
    setScriptLanguage('en')
    posAtCoords.mockReturnValue({ pos: headingPositions[1]!, inside: 1 })
    editor.view.dom.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    expect(typeHandle.querySelector('.dl-block-type-tooltip')?.textContent).toBe('Scene heading')
    expect(typeHandle.getAttribute('aria-label')).toBe('Choose format: Scene heading')
    expect(handle.querySelector('.dl-block-drag-tooltip')?.textContent).toBe('Drag to reorder')
    expect(handle.getAttribute('aria-label')).toBe('Drag to reorder')

    setScriptLanguage('zh-CN')
    editor.destroy()
    element.remove()
  })
})
