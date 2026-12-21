import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { act, createElement, Fragment, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import { Editor, Extension, Node as TiptapNode } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { loroUndoPluginKey } from 'loro-prosemirror'
import { createContentComponent } from '@tiptap/react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import {
  createDramaSession,
  createMemoryEntityDictionary,
  createMemoryEntityStore,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { EntityDictionary, EntityStore, PropId } from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import { PropMention } from '../extensions/prop-mention.js'
import type { PropCardProps } from '../extensions/prop-mention.js'
import { resolvePropName } from '../extensions/prop-name.js'
import { renderEntityMentionOption } from '../extensions/entity-mention-popup.js'
import {
  CharacterMention,
  CharacterMentionSuggestion,
} from '../extensions/character-mention.js'
import { getScriptComponents, registerScriptComponents } from '../component-registry.js'
import type { CreatePropArgs } from '../component-registry.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

// Minimal doc/paragraph/text nodes — the plain-Tiptap host schema the prop
// atom must also work in (same pattern as character-mention.test.tsx).
const PlainDocument = TiptapNode.create({ name: 'doc', topNode: true, content: 'block+' })
const PlainParagraph = TiptapNode.create({
  name: 'paragraph',
  group: 'block',
  content: 'inline*',
  parseHTML: () => [{ tag: 'p' }],
  renderHTML: () => ['p', 0],
})
const PlainText = TiptapNode.create({ name: 'text', group: 'inline' })

/** Bridges the dictionary the same way SessionBridgeExtension does. */
const PlainBridge = (dictionary?: EntityDictionary) =>
  Extension.create({
    name: 'scriptSessionBridge',
    addStorage() {
      return { dictionary }
    },
  })

// React node views render through `editor.contentComponent` portals; a bare
// `new Editor` has no portal host and the tag DOM would stay empty. Mirror
// create-script-editor's mount flow so the plain host schema renders node
// views too.
type ContentComponent = ReturnType<typeof createContentComponent>

function NodeViewPortals({ contentComponent }: { contentComponent: ContentComponent }) {
  const renderers = useSyncExternalStore(
    contentComponent.subscribe,
    contentComponent.getSnapshot,
    contentComponent.getServerSnapshot,
  )
  return createElement(Fragment, null, ...Object.values(renderers))
}

/** Plain host-schema editor with the dictionary bridged like the real one. */
function createPlainEditor(dictionary?: EntityStore) {
  const editor = new Editor({
    element: null as unknown as HTMLElement,
    extensions: [PlainDocument, PlainParagraph, PlainText, PropMention, PlainBridge(dictionary)],
  })
  const contentComponent = createContentComponent()
  ;(editor as { contentComponent?: ContentComponent }).contentComponent = contentComponent
  ;(editor as { isEditorContentInitialized?: boolean }).isEditorContentInitialized = true
  const host = document.createElement('div')
  host.style.display = 'none'
  const element = document.createElement('div')
  element.appendChild(host)
  const root = createRoot(host)
  editor.mount(element)
  flushSync(() => root.render(createElement(NodeViewPortals, { contentComponent })))
  return editor
}

function createStore() {
  return createMemoryEntityStore({
    characters: {
      character_001: { id: 'character_001', name: '林萧', color: 'amber', createdAt: 0 },
    },
    props: {
      prop_1: { id: 'prop_1', name: '旧怀表', createdAt: 0 },
      prop_2: { id: 'prop_2', name: '黄铜罗盘', createdAt: 0 },
    },
  })
}

/** Insert `他拿出{propMention}` at the start of the first paragraph. */
function insertMention(editor: Editor, attrs: { propId: PropId; name: string }) {
  act(() => {
    editor.commands.insertContentAt(1, [
      { type: 'text', text: '他拿出' },
      { type: 'propMention', attrs },
    ])
  })
}

const tag = (editor: Editor) =>
  editor.view.dom.querySelector('.dl-prop-mention') as HTMLElement | null

const propMentionNodes = (editor: Editor) => {
  const found: { propId: string | null; name: string | null }[] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'propMention') {
      found.push({ propId: node.attrs.propId as string | null, name: node.attrs.name as string | null })
    }
    return true
  })
  return found
}

function findFirstNodePos(editor: Editor, type: string): number {
  let found = -1
  editor.state.doc.descendants((node, nodePos) => {
    if (found === -1 && node.type.name === type) {
      found = nodePos
      return false
    }
    return true
  })
  if (found === -1) throw new Error(`no ${type} node found`)
  return found
}

const click = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })

const pressKey = (editor: Editor, key: string) => {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  )
}

describe('resolvePropName', () => {
  it('prefers the dictionary name and falls back to the snapshot', () => {
    const dictionary = createStore()
    expect(resolvePropName(dictionary, 'prop_1' as PropId, '快照名')).toBe('旧怀表')
    dictionary.deleteProp('prop_1')
    expect(resolvePropName(dictionary, 'prop_1' as PropId, '快照名')).toBe('快照名')
    expect(resolvePropName(undefined, 'prop_1' as PropId, '快照名')).toBe('快照名')
  })
})

describe('entity option presentation', () => {
  it('keeps character and prop icon slots at 28×28 with 44px rows', () => {
    const style = document.createElement('style')
    style.textContent = readFileSync(new NodeURL('../styles.css', import.meta.url), 'utf8')
    document.head.appendChild(style)
    const list = document.createElement('div')
    document.body.appendChild(list)
    try {
      renderEntityMentionOption(
        list,
        {
          kind: 'character',
          character: { id: 'character_1', name: '林萧', color: 'amber', createdAt: 0 },
        },
        0,
        0,
        'geometry-list',
        () => {},
      )
      renderEntityMentionOption(
        list,
        { kind: 'prop', prop: { id: 'prop_1' as PropId, name: '怀表', createdAt: 0 } },
        1,
        0,
        'geometry-list',
        () => {},
      )
      for (const row of Array.from(list.querySelectorAll('.dl-entity-row'))) {
        const icon = row.querySelector('.dl-entity-row-icon')!
        expect(getComputedStyle(icon).width).toBe('28px')
        expect(getComputedStyle(icon).height).toBe('28px')
        expect(getComputedStyle(row).height).toBe('44px')
      }
    } finally {
      list.remove()
      style.remove()
    }
  })
})

describe('prop mention lifecycle', () => {
  it('renders the @tag visual structure with the dictionary-resolved name', async () => {
    const dictionary = createStore()
    const editor = createPlainEditor(dictionary)
    insertMention(editor, { propId: 'prop_1', name: '旧怀表' })
    await nextTick()

    const el = tag(editor)
    expect(el).not.toBeNull()
    expect(el!.textContent).toBe('旧怀表')
    expect(el!.getAttribute('data-mention-prop-id')).toBe('prop_1')
    // tag 为纯名字文本:无 @ 前缀(CSS 不再生成),也不渲染 icon。
    expect(el!.querySelector('svg')).toBeNull()
    editor.destroy()
  })

  it('re-renders on rename and is never hijacked by a same-name prop with another id', async () => {
    const dictionary = createStore()
    const editor = createPlainEditor(dictionary)
    insertMention(editor, { propId: 'prop_1', name: '旧怀表' })
    await nextTick()

    act(() => {
      dictionary.upsertProp({ id: 'prop_1', name: '父亲的怀表', createdAt: 0 })
    })
    await nextTick()
    expect(tag(editor)!.textContent).toBe('父亲的怀表')

    // 同名不同 ID:新建另一个「父亲的怀表」不得改变原节点;改它的名也不影响。
    act(() => {
      dictionary.upsertProp({ id: 'prop_3', name: '父亲的怀表', createdAt: 0 })
    })
    await nextTick()
    expect(tag(editor)!.getAttribute('data-mention-prop-id')).toBe('prop_1')
    expect(tag(editor)!.textContent).toBe('父亲的怀表')

    act(() => {
      dictionary.upsertProp({ id: 'prop_3', name: '赝品怀表', createdAt: 0 })
    })
    await nextTick()
    expect(tag(editor)!.textContent).toBe('父亲的怀表')
    expect(propMentionNodes(editor)).toEqual([{ propId: 'prop_1', name: '旧怀表' }])
    editor.destroy()
  })

  it('falls back to the snapshot name after deletion, keeps the propId and marks the reference invalid', async () => {
    const dictionary = createStore()
    const editor = createPlainEditor(dictionary)
    insertMention(editor, { propId: 'prop_1', name: '旧怀表' })
    await nextTick()
    expect(tag(editor)!.getAttribute('data-invalid')).toBeNull()

    act(() => {
      dictionary.deleteProp('prop_1')
    })
    await nextTick()

    const el = tag(editor)!
    expect(el.textContent).toBe('旧怀表')
    expect(el.getAttribute('data-mention-prop-id')).toBe('prop_1')
    expect(el.getAttribute('data-invalid')).toBe('true')
    editor.destroy()
  })

  it('renders the snapshot without a dictionary and does not throw', async () => {
    const editor = createPlainEditor()
    insertMention(editor, { propId: 'prop_1', name: '旧怀表' })
    await nextTick()

    const el = tag(editor)!
    expect(el.textContent).toBe('旧怀表')
    // 字典缺失 ≠ 失效:只是没有可订阅/可解析的数据源。
    expect(el.getAttribute('data-invalid')).toBeNull()
    editor.destroy()
  })
})

describe('prop hover card (injected)', () => {
  const popoverCard = () => document.body.querySelector('.dl-prop-card-popover')
  const stubCard = () => document.body.querySelector('[data-testid="stub-prop-card"]')

  function setup(Card?: (props: PropCardProps) => ReactElement) {
    const dictionary = createStore()
    const editor = createPlainEditor(dictionary)
    insertMention(editor, { propId: 'prop_1', name: '旧怀表' })
    const unregister = Card ? registerScriptComponents({ propCard: Card }) : undefined
    return { dictionary, editor, unregister }
  }

  it('opens the injected card below the tag on hover and closes on leave', async () => {
    const Card = ({ name }: PropCardProps) => <div data-testid="stub-prop-card">卡片:{name}</div>
    const { editor, unregister } = setup(Card)
    try {
      await nextTick()
      const el = tag(editor)!
      expect(stubCard()).toBeNull()

      vi.useFakeTimers()
      act(() => {
        el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      })
      act(() => {
        vi.advanceTimersByTime(499)
      })
      expect(stubCard()).toBeNull()
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(stubCard()?.textContent).toBe('卡片:旧怀表')
      expect(popoverCard()).not.toBeNull()

      act(() => {
        el.dispatchEvent(
          new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
        )
      })
      act(() => {
        vi.advanceTimersByTime(250)
      })
      expect(stubCard()).toBeNull()
    } finally {
      editor.destroy()
      unregister?.()
      vi.useRealTimers()
    }
  })

  it('cancels a pending hover card when the pointer leaves before 500ms', async () => {
    const Card = ({ name }: PropCardProps) => <div data-testid="stub-prop-card">卡片:{name}</div>
    const { editor, unregister } = setup(Card)
    try {
      await nextTick()
      const el = tag(editor)!
      act(() => {
        el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100))
      })
      act(() => {
        el.dispatchEvent(
          new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
        )
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 450))
      })
      expect(stubCard()).toBeNull()
    } finally {
      editor.destroy()
      unregister?.()
    }
  })

  it('clicking the tag pins the card: it survives mouseout and closes on an outside mousedown', async () => {
    const Card = ({ name }: PropCardProps) => <div data-testid="stub-prop-card">卡片:{name}</div>
    const { editor, unregister } = setup(Card)
    try {
      await nextTick()
      const el = tag(editor)!
      click(el)
      await nextTick()
      expect(stubCard()).not.toBeNull()

      // Pinned: leaving the tag (and the card) keeps it open.
      act(() => {
        el.dispatchEvent(
          new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
        )
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 250))
      })
      expect(stubCard()).not.toBeNull()

      // Clicking anywhere else closes it.
      act(() => {
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })
      await nextTick()
      expect(stubCard()).toBeNull()
    } finally {
      editor.destroy()
      unregister?.()
    }
  })

  it('clicking the tag again closes the pinned card', async () => {
    const Card = ({ name }: PropCardProps) => <div data-testid="stub-prop-card">卡片:{name}</div>
    const { editor, unregister } = setup(Card)
    try {
      await nextTick()
      const el = tag(editor)!
      click(el)
      await nextTick()
      expect(stubCard()).not.toBeNull()
      click(el)
      await nextTick()
      expect(stubCard()).toBeNull()
    } finally {
      editor.destroy()
      unregister?.()
    }
  })

  it('Escape closes the pinned card', async () => {
    const Card = ({ name }: PropCardProps) => <div data-testid="stub-prop-card">卡片:{name}</div>
    const { editor, unregister } = setup(Card)
    try {
      await nextTick()
      click(tag(editor)!)
      await nextTick()
      expect(stubCard()).not.toBeNull()
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })
      await nextTick()
      expect(stubCard()).toBeNull()
    } finally {
      editor.destroy()
      unregister?.()
    }
  })

  it('mousedown inside a data-dl-mention-aux surface keeps the pinned card open', async () => {
    const Card = ({ name }: PropCardProps) => <div data-testid="stub-prop-card">卡片:{name}</div>
    const { editor, unregister } = setup(Card)
    const aux = document.createElement('div')
    aux.setAttribute('data-dl-mention-aux', '')
    document.body.appendChild(aux)
    try {
      await nextTick()
      click(tag(editor)!)
      await nextTick()
      expect(stubCard()).not.toBeNull()

      // 卡片打开的抽屉/对话框 portal 在卡片 DOM 之外,但属于同一会话:
      // 与它们的交互不得关闭卡片(否则浮层随卡片一并卸载)。
      act(() => {
        aux.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })
      await nextTick()
      expect(stubCard()).not.toBeNull()

      // 真正的外点仍然关闭。
      act(() => {
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })
      await nextTick()
      expect(stubCard()).toBeNull()
    } finally {
      aux.remove()
      editor.destroy()
      unregister?.()
    }
  })

  it('scrolling the page closes the pinned card; scrolling inside the card does not', async () => {
    const Card = ({ name }: PropCardProps) => <div data-testid="stub-prop-card">卡片:{name}</div>
    const { editor, unregister } = setup(Card)
    try {
      await nextTick()
      click(tag(editor)!)
      await nextTick()
      const popover = document.body.querySelector(
        '[data-testid="dl-prop-card-popover"]',
      ) as HTMLElement | null
      expect(popover).not.toBeNull()

      act(() => {
        popover!.dispatchEvent(new Event('scroll'))
      })
      await nextTick()
      expect(stubCard()).not.toBeNull()

      act(() => {
        document.dispatchEvent(new Event('scroll'))
      })
      await nextTick()
      expect(stubCard()).toBeNull()
    } finally {
      editor.destroy()
      unregister?.()
    }
  })

  it('falls back to the built-in default card when nothing is registered', async () => {
    const { editor } = setup()
    try {
      await nextTick()
      const el = tag(editor)!
      click(el)
      await nextTick()
      const card = document.body.querySelector('[data-testid="dl-prop-card"]')
      expect(card?.textContent).toContain('旧怀表')
    } finally {
      editor.destroy()
    }
  })
})

describe('mention tag hover affordance', () => {
  it('character and prop tags share the same pointer cursor', () => {
    const style = document.createElement('style')
    style.textContent = readFileSync(new NodeURL('../styles.css', import.meta.url), 'utf8')
    document.head.appendChild(style)
    const character = document.createElement('span')
    character.className = 'dl-character-mention'
    const prop = document.createElement('span')
    prop.className = 'dl-prop-mention'
    document.body.append(character, prop)
    try {
      expect(getComputedStyle(prop).cursor).toBe('pointer')
      expect(getComputedStyle(character).cursor).toBe(getComputedStyle(prop).cursor)
    } finally {
      character.remove()
      prop.remove()
      style.remove()
    }
  })

  it('character and prop tags use a background-only treatment without borders', () => {
    const style = document.createElement('style')
    style.textContent = readFileSync(new NodeURL('../styles.css', import.meta.url), 'utf8')
    document.head.appendChild(style)
    try {
      const rules = Array.from(style.sheet?.cssRules ?? [])
      const ruleFor = (selector: string) =>
        rules.find(
          (rule): rule is CSSStyleRule =>
            rule instanceof CSSStyleRule && rule.selectorText === selector,
        )
      expect(ruleFor('.dl-character-mention')?.style.border).toBe('none')
      expect(ruleFor('.dl-prop-mention')?.style.border).toBe('none')
      expect(ruleFor(".dl-prop-mention[data-invalid='true']")?.style.borderStyle).toBeUndefined()
    } finally {
      style.remove()
    }
  })
})

describe('prop mention card registry', () => {
  it('merges propActions per key and restores on unregister', () => {
    const createProp = vi.fn()
    const first = registerScriptComponents({ propActions: { createProp } })
    try {
      expect(getScriptComponents().propActions?.createProp).toBe(createProp)
    } finally {
      first()
    }
    expect(getScriptComponents().propActions).toBeUndefined()
  })

  it('serializes to external plain text as @当前名称 without the internal id', async () => {
    const dictionary = createStore()
    const editor = createPlainEditor(dictionary)
    insertMention(editor, { propId: 'prop_1', name: '旧怀表' })
    await nextTick()

    expect(editor.getText()).toContain('@旧怀表')
    expect(editor.getText()).not.toContain('prop_1')

    act(() => {
      dictionary.upsertProp({ id: 'prop_1', name: '父亲的怀表', createdAt: 0 })
    })
    await nextTick()
    expect(editor.getText()).toContain('@父亲的怀表')
    editor.destroy()
  })
})

describe('prop mention in the screenplay editor (undo/redo)', () => {
  function createScreenplayEditor(dictionary: EntityStore) {
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element,
    })
    // Loro 的 UndoManager 默认把 1000ms 内的连续编辑合并为一步(打字
    // 语义)。本用例逐步断言插入/替换/取消各自的撤销,关掉合并保证每步
    // 独立;不改动生产编辑器的撤销行为。
    loroUndoPluginKey.getState(editor.state)?.undoManager.setMergeInterval(0)
    return { session, editor, element }
  }

  it('insert and delete each undo and redo with adjacent text intact', async () => {
    const dictionary = createStore()
    const { editor, element } = createScreenplayEditor(dictionary)
    await nextTick()

    const actionPos = findFirstNodePos(editor, 'action')
    const actionTextBefore = editor.state.doc.nodeAt(actionPos)!.textContent
    const original = editor.getJSON()

    // 插入(insertContentAt 是 Task 3 统一 suggestion 之前的既有插入路径)。
    act(() => {
      editor.commands.insertContentAt(actionPos + 1, [
        { type: 'text', text: '他拿出' },
        { type: 'propMention', attrs: { propId: 'prop_1', name: '旧怀表' } },
      ])
    })
    await nextTick()
    expect(propMentionNodes(editor)).toEqual([{ propId: 'prop_1', name: '旧怀表' }])

    editor.commands.undo()
    await nextTick()
    expect(propMentionNodes(editor)).toEqual([])
    expect(editor.state.doc.nodeAt(actionPos)!.textContent).toBe(actionTextBefore)
    editor.commands.redo()
    await nextTick()
    expect(propMentionNodes(editor)).toEqual([{ propId: 'prop_1', name: '旧怀表' }])

    // 删除(光标贴 atom:第一次 Backspace 整体选中,第二次删除)。
    const atomPos = findFirstNodePos(editor, 'propMention')
    editor.commands.setTextSelection(atomPos + editor.state.doc.nodeAt(atomPos)!.nodeSize)
    pressKey(editor, 'Backspace')
    expect(editor.state.selection).toBeInstanceOf(NodeSelection)
    pressKey(editor, 'Backspace')
    await nextTick()
    expect(propMentionNodes(editor)).toEqual([])
    expect(editor.state.doc.textContent).toContain('他拿出')

    editor.commands.undo()
    await nextTick()
    expect(propMentionNodes(editor)).toEqual([{ propId: 'prop_1', name: '旧怀表' }])
    editor.commands.redo()
    await nextTick()
    expect(propMentionNodes(editor)).toEqual([])
    expect(editor.state.doc.textContent).toContain('他拿出')

    // 全部撤销到底,文档与初始一致。
    editor.commands.undo()
    await nextTick()
    editor.commands.undo()
    await nextTick()
    expect(editor.getJSON()).toEqual(original)

    editor.destroy()
    element.remove()
  }, 20000)
})

describe('unified @ suggestion: prop creation flow', () => {
  function createScreenplayEditor() {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element: document.createElement('div'),
    })
    return { dictionary, editor }
  }

  // Only the ACTIVE popup: closing elements linger in the body for ~120ms
  // while the close animation runs, so queries must skip [data-closed] ghosts.
  const popup = () =>
    document.body.querySelector('.dl-mention-popup:not([data-closed])') as HTMLElement | null
  const rows = () =>
    Array.from(popup()?.querySelectorAll('.dl-option-item') ?? []).map((row) => row.textContent)
  const createRow = () =>
    popup()?.querySelector('.dl-entity-create') as HTMLElement | null
  const activeTabText = () =>
    (
      Array.from(popup()?.querySelectorAll('.dl-entity-tab') ?? []).find(
        (tab) => tab.getAttribute('aria-selected') === 'true',
      ) as HTMLElement | undefined
    )?.textContent ?? null
  const queryMirror = () =>
    popup()?.querySelector('.dl-entity-query')?.textContent ?? null

  /** The popup animates out before the element leaves the DOM (~120ms). */
  const popupClosed = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150))
    })

  const cursorToActionEnd = (editor: Editor) => {
    const pos = findFirstNodePos(editor, 'action')
    const node = editor.state.doc.nodeAt(pos)!
    editor.commands.setTextSelection(pos + node.nodeSize - 1)
  }

  it('no-match Enter keeps the literal @query and never calls createProp', async () => {
    const { editor } = createScreenplayEditor()
    const createProp = vi.fn()
    const unregister = registerScriptComponents({ propActions: { createProp } })
    try {
      await nextTick()
      cursorToActionEnd(editor)
      act(() => {
        editor.commands.insertContent(' @雾隐罗盘')
      })
      await nextTick()
      // 无结果:全部/道具分类显示显式创建入口,但默认不高亮它。
      expect(rows()).toEqual([])
      expect(createRow()?.textContent).toBe('新建道具「雾隐罗盘」')

      act(() => {
        pressKey(editor, 'Enter')
      })
      await nextTick()
      await popupClosed()

      expect(createProp).not.toHaveBeenCalled()
      expect(propMentionNodes(editor)).toEqual([])
      const actionPos = findFirstNodePos(editor, 'action')
      expect(editor.state.doc.nodeAt(actionPos)!.textContent).toContain('@雾隐罗盘')
      expect(popup()).toBeNull()
    } finally {
      unregister()
      editor.destroy()
    }
  })

  it('shows the create entry in 全部/道具 but not 角色, keeping the query across tabs', async () => {
    const { editor } = createScreenplayEditor()
    const createProp = vi.fn()
    const unregister = registerScriptComponents({ propActions: { createProp } })
    try {
      await nextTick()
      cursorToActionEnd(editor)
      act(() => {
        editor.commands.insertContent(' @雾隐罗盘')
      })
      await nextTick()
      expect(activeTabText()).toBe('全部')
      expect(createRow()).not.toBeNull()

      act(() => {
        pressKey(editor, 'Tab')
      })
      await nextTick()
      expect(activeTabText()).toBe('角色')
      expect(createRow()).toBeNull()
      expect(queryMirror()).toBe('@雾隐罗盘')

      act(() => {
        pressKey(editor, 'Tab')
      })
      await nextTick()
      expect(activeTabText()).toBe('道具')
      expect(createRow()?.textContent).toBe('新建道具「雾隐罗盘」')
      expect(queryMirror()).toBe('@雾隐罗盘')
    } finally {
      unregister()
      editor.destroy()
    }
  })

  it('explicitly selecting the create entry (arrow + Enter) calls createProp; onCreated inserts the mention', async () => {
    const { editor } = createScreenplayEditor()
    let captured: CreatePropArgs | undefined
    const createProp = vi.fn((args: CreatePropArgs) => {
      captured = args
    })
    const unregister = registerScriptComponents({ propActions: { createProp } })
    try {
      await nextTick()
      cursorToActionEnd(editor)
      act(() => {
        editor.commands.insertContent(' @雾隐罗盘')
      })
      await nextTick()
      expect(rows()).toEqual([])

      // 方向键显式选中创建项(无结果时默认不高亮,直接 Enter 仍走原文)。
      act(() => {
        pressKey(editor, 'ArrowDown')
      })
      await nextTick()
      expect(createRow()?.getAttribute('data-highlighted')).not.toBeNull()

      act(() => {
        pressKey(editor, 'Enter')
      })
      await nextTick()
      await popupClosed()
      expect(createProp).toHaveBeenCalledTimes(1)
      expect(captured?.name).toBe('雾隐罗盘')

      // 宿主流程保存成功:用暂存的 range 插入引用(携带名称快照)。
      act(() => {
        captured!.onCreated('prop_new' as PropId)
      })
      await nextTick()
      expect(propMentionNodes(editor)).toEqual([{ propId: 'prop_new', name: '雾隐罗盘' }])
      const actionPos = findFirstNodePos(editor, 'action')
      const actionNode = editor.state.doc.nodeAt(actionPos)!
      expect(actionNode.textContent).not.toContain('@')
      expect(actionNode.textContent.endsWith(' ')).toBe(true)
    } finally {
      unregister()
      editor.destroy()
    }
  })

  it.each(['抽屉里改成的名称', '未命名道具'])(
    'onCreated stores the actual saved name %s as the deletion fallback',
    async (savedName) => {
      const { dictionary, editor } = createScreenplayEditor()
      let captured: CreatePropArgs | undefined
      const createProp = vi.fn((args: CreatePropArgs) => {
        captured = args
      })
      const unregister = registerScriptComponents({ propActions: { createProp } })
      try {
        await nextTick()
        cursorToActionEnd(editor)
        act(() => {
          editor.commands.insertContent(' @原始查询')
        })
        await nextTick()
        act(() => {
          pressKey(editor, 'ArrowDown')
          pressKey(editor, 'Enter')
        })
        await nextTick()
        await popupClosed()

        act(() => {
          captured!.onCreated({ id: 'prop_new' as PropId, name: savedName })
        })
        await nextTick()
        expect(propMentionNodes(editor)).toEqual([{ propId: 'prop_new', name: savedName }])

        act(() => {
          dictionary.upsertProp({ id: 'prop_new' as PropId, name: savedName, createdAt: 0 })
          dictionary.deleteProp('prop_new' as PropId)
        })
        await nextTick()
        expect(tag(editor)!.textContent).toBe(savedName)
        expect(tag(editor)!.getAttribute('data-invalid')).toBe('true')
        expect(tag(editor)!.getAttribute('data-mention-prop-id')).toBe('prop_new')
      } finally {
        unregister()
        editor.destroy()
      }
    },
  )

  it('clicking the create entry calls createProp; onClose restores the caret without inserting', async () => {
    const { editor } = createScreenplayEditor()
    let captured: CreatePropArgs | undefined
    const createProp = vi.fn((args: CreatePropArgs) => {
      captured = args
    })
    const unregister = registerScriptComponents({ propActions: { createProp } })
    try {
      await nextTick()
      cursorToActionEnd(editor)
      act(() => {
        editor.commands.insertContent(' @黄铜灯')
      })
      await nextTick()
      expect(createRow()?.textContent).toBe('新建道具「黄铜灯」')

      click(createRow()!)
      await nextTick()
      await popupClosed()
      expect(createProp).toHaveBeenCalledTimes(1)
      expect(captured?.name).toBe('黄铜灯')

      // 宿主流程取消:不写入引用,光标恢复到 @查询词 之后。
      act(() => {
        captured!.onClose()
      })
      await nextTick()
      expect(propMentionNodes(editor)).toEqual([])
      const actionPos = findFirstNodePos(editor, 'action')
      const actionNode = editor.state.doc.nodeAt(actionPos)!
      expect(actionNode.textContent).toContain('@黄铜灯')
      const { selection } = editor.state
      expect(selection.empty).toBe(true)
      expect(selection.$from.parentOffset).toBe(actionNode.content.size)
    } finally {
      unregister()
      editor.destroy()
    }
  })

  it('lists characters only when the host schema has no propMention node', async () => {
    // ShotDescriptionEditor 的旧接入:plain schema 没有 propMention 节点,
    // 统一 suggestion 必须退化为纯角色列表,不能插入不存在的节点类型。
    const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
    const { CharacterMention, CharacterMentionSuggestion } = await import(
      '../extensions/character-mention.js'
    )
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [
        PlainDocument,
        PlainParagraph,
        PlainText,
        CharacterMention,
        CharacterMentionSuggestion,
      ],
    })
    ;(editor.extensionStorage as Record<string, unknown>).scriptSessionBridge = { dictionary }
    await nextTick()

    editor.commands.setTextSelection(1)
    act(() => {
      editor.commands.insertContent('@')
    })
    await nextTick()
    const active = document.body.querySelector(
      '.dl-mention-popup:not([data-closed])',
    ) as HTMLElement | null
    expect(
      Array.from(active?.querySelectorAll('.dl-option-item') ?? []).map((row) => row.textContent),
    ).toEqual(['林萧', '老周'])
    editor.destroy()
  })

  it('hides the create entry on unknown queries when the schema has no propMention node', async () => {
    // 纯角色 schema(ShotDescriptionEditor 旧接入):即使宿主注册了
    // createProp,也不能提供创建入口——onCreated 会插入不存在的节点类型。
    const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
    const { CharacterMention, CharacterMentionSuggestion } = await import(
      '../extensions/character-mention.js'
    )
    const createProp = vi.fn()
    const unregister = registerScriptComponents({ propActions: { createProp } })
    try {
      const editor = new Editor({
        element: document.createElement('div'),
        extensions: [
          PlainDocument,
          PlainParagraph,
          PlainText,
          CharacterMention,
          CharacterMentionSuggestion,
        ],
      })
      ;(editor.extensionStorage as Record<string, unknown>).scriptSessionBridge = { dictionary }
      await nextTick()

      editor.commands.setTextSelection(1)
      act(() => {
        editor.commands.insertContent(' @雾隐罗盘')
      })
      await nextTick()
      const active = document.body.querySelector(
        '.dl-mention-popup:not([data-closed])',
      ) as HTMLElement | null
      expect(active).not.toBeNull()
      expect(active!.querySelector('.dl-entity-create')).toBeNull()

      // 显式选择也不触发创建。
      act(() => {
        pressKey(editor, 'ArrowDown')
      })
      await nextTick()
      act(() => {
        pressKey(editor, 'Enter')
      })
      await nextTick()
      expect(createProp).not.toHaveBeenCalled()
      editor.destroy()
    } finally {
      unregister()
    }
  })
})

describe('pending create flow: range safety', () => {
  function setupPendingCreate() {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element: document.createElement('div'),
    })
    let captured: CreatePropArgs | undefined
    const createProp = vi.fn((args: CreatePropArgs) => {
      captured = args
    })
    const unregister = registerScriptComponents({ propActions: { createProp } })
    return {
      editor,
      captured: () => captured,
      cleanup: () => {
        unregister()
        editor.destroy()
      },
    }
  }

  const openCreateFlow = async (editor: Editor) => {
    const pos = findFirstNodePos(editor, 'action')
    const node = editor.state.doc.nodeAt(pos)!
    editor.commands.setTextSelection(pos + node.nodeSize - 1)
    act(() => {
      editor.commands.insertContent(' @雾隐罗盘')
    })
    await nextTick()
    act(() => {
      pressKey(editor, 'ArrowDown')
    })
    await nextTick()
    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150))
    })
  }

  /** 宿主创建抽屉打开期间,文档发生了编辑(位移来源)。 */
  const insertBeforeQuery = (editor: Editor) => {
    const actionPos = findFirstNodePos(editor, 'action')
    act(() => {
      editor.commands.insertContentAt(actionPos + 1, '抬头,')
    })
  }

  it('onCreated inserts at the mapped range after an intervening document edit', async () => {
    const { editor, captured, cleanup } = setupPendingCreate()
    try {
      await nextTick()
      await openCreateFlow(editor)
      expect(captured()?.name).toBe('雾隐罗盘')

      insertBeforeQuery(editor)
      await nextTick()
      act(() => {
        captured()!.onCreated('prop_new' as PropId)
      })
      await nextTick()

      // 插入仍精确替换 @查询词,前置编辑完好(整段文本逐字断言,
      // 防止旧 range 位移后误替换别的字符;atom 无文本内容,名称不入 textContent)。
      // 末尾两空格 = 触发符前的空格 + 提交命令补的尾随空格。
      expect(propMentionNodes(editor)).toEqual([{ propId: 'prop_new', name: '雾隐罗盘' }])
      const actionNode = editor.state.doc.nodeAt(findFirstNodePos(editor, 'action'))!
      expect(actionNode.textContent).toBe('抬头,雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。  ')
    } finally {
      cleanup()
    }
  })

  it('onClose restores the caret at the mapped range after an intervening document edit', async () => {
    const { editor, captured, cleanup } = setupPendingCreate()
    try {
      await nextTick()
      await openCreateFlow(editor)

      insertBeforeQuery(editor)
      await nextTick()
      act(() => {
        captured()!.onClose()
      })
      await nextTick()

      const actionNode = editor.state.doc.nodeAt(findFirstNodePos(editor, 'action'))!
      expect(actionNode.textContent).toContain('抬头,')
      expect(actionNode.textContent).toContain('@雾隐罗盘')
      const { selection } = editor.state
      expect(selection.empty).toBe(true)
      expect(selection.$from.parentOffset).toBe(actionNode.content.size)
    } finally {
      cleanup()
    }
  })

  it('never touches an unrelated duplicate @query when the typed source was destroyed', async () => {
    const { editor, captured, cleanup } = setupPendingCreate()
    try {
      await nextTick()
      // 另一个位置先存在相同的 @查询词 字面量(@ 前是字母,email-like,
      // 不触发 suggestion)。
      const dialoguePos = findFirstNodePos(editor, 'dialogue')
      const dialogueNode = editor.state.doc.nodeAt(dialoguePos)!
      editor.commands.setTextSelection(dialoguePos + dialogueNode.nodeSize - 1)
      act(() => {
        editor.commands.insertContent('a@雾隐罗盘')
      })
      await nextTick()

      await openCreateFlow(editor)
      expect(captured()?.name).toBe('雾隐罗盘')

      // 抽屉期间 action 末尾的 @查询词被删掉:写入位已丢失。
      const caret = editor.state.selection.from
      act(() => {
        editor.commands.deleteRange({ from: caret - 5, to: caret })
      })
      await nextTick()

      act(() => {
        captured()!.onCreated('prop_safe' as PropId)
      })
      await nextTick()
      // 安全策略:引用落在当前光标(action 末尾),绝不去替换/占用 dialogue
      // 里那个相同的字面量;其余正文逐字不变(atom 无文本内容)。
      // 注意插入使后续块位移,这里重新定位 dialogue。
      expect(propMentionNodes(editor)).toEqual([{ propId: 'prop_safe', name: '雾隐罗盘' }])
      const dialogueAfter = editor.state.doc.nodeAt(findFirstNodePos(editor, 'dialogue'))!
      expect(dialogueAfter.textContent).toContain('a@雾隐罗盘')
      const actionNode = editor.state.doc.nodeAt(findFirstNodePos(editor, 'action'))!
      // 末尾两空格 = 触发符前的空格 + 提交命令补的尾随空格。
      expect(actionNode.textContent).toBe('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。  ')

      // onClose 同样不把焦点移交给重复文本所在位置。
      act(() => {
        captured()!.onClose()
      })
      await nextTick()
      expect(editor.state.doc.nodeAt(findFirstNodePos(editor, 'dialogue'))!.textContent).toContain(
        'a@雾隐罗盘',
      )
      const { selection } = editor.state
      expect(selection.empty).toBe(true)
      expect(selection.$from.parent.type.name).toBe('action')
      expect(selection.$from.parentOffset).toBe(actionNode.content.size)
    } finally {
      cleanup()
    }
  })

  it('callbacks after editor.destroy() are safe no-ops', async () => {
    const { editor, captured } = setupPendingCreate()
    await nextTick()
    await openCreateFlow(editor)
    editor.destroy()
    expect(() => {
      captured()!.onCreated('prop_dead' as PropId)
    }).not.toThrow()
    expect(() => {
      captured()!.onClose()
    }).not.toThrow()
  })
})

describe('entity popup scroll and viewport', () => {
  function createLongListEditor(count = 12) {
    const characters: Record<string, { id: string; name: string; color: string; createdAt: number }> =
      {}
    for (let i = 0; i < count; i += 1) {
      characters[`extra_${i}`] = {
        id: `extra_${i}`,
        name: `群演${i}号`,
        color: 'sage',
        createdAt: 0,
      }
    }
    const dictionary = createMemoryEntityDictionary({ characters })
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [
        PlainDocument,
        PlainParagraph,
        PlainText,
        CharacterMention,
        CharacterMentionSuggestion,
      ],
    })
    ;(editor.extensionStorage as Record<string, unknown>).scriptSessionBridge = { dictionary }
    return editor
  }

  it('keeps the highlighted row visible while walking a list longer than the viewport', async () => {
    // jsdom 没有布局:用 getBoundingClientRect mock 出“查询区+分类栏”的
    // 非零头部偏移(76px)与行位置,并截获 scrollTop 写入,验证选中项被
    // 滚动进可视区。行 rect 随容器滚动反向移动(真实视口语义)。
    const ROW_HEIGHT = 44
    const VIEWPORT_ROWS = 5
    const HEADER_STUB = 76
    const scrollValues = new WeakMap<HTMLElement, number>()
    const resultsScroll = () =>
      scrollValues.get(
        document.body.querySelector('.dl-entity-results') as HTMLElement,
      ) ?? 0
    const rect = (top: number, height: number) =>
      ({
        x: 0,
        y: top,
        top,
        left: 0,
        right: 0,
        bottom: top + height,
        width: 0,
        height,
        toJSON: () => ({}),
      }) as DOMRect
    const originalRect = Element.prototype.getBoundingClientRect
    const originalClientHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientHeight',
    )
    const originalScrollTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTop')
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const el = this as HTMLElement
      if (el.classList?.contains('dl-entity-results')) return rect(HEADER_STUB, ROW_HEIGHT * VIEWPORT_ROWS)
      const index = el.id?.split('-option-')[1]
      if (index !== undefined) {
        return rect(HEADER_STUB + Number(index) * ROW_HEIGHT - resultsScroll(), ROW_HEIGHT)
      }
      return rect(0, 0)
    }
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('dl-entity-results') ? ROW_HEIGHT * VIEWPORT_ROWS : 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
      configurable: true,
      get(this: HTMLElement) {
        return scrollValues.get(this) ?? 0
      },
      set(this: HTMLElement, value: number) {
        scrollValues.set(this, value)
      },
    })

    const editor = createLongListEditor()
    try {
      await nextTick()
      editor.commands.setTextSelection(1)
      act(() => {
        editor.commands.insertContent(' @')
      })
      await nextTick()
      expect(
        document.body.querySelectorAll('.dl-mention-popup:not([data-closed]) .dl-entity-row')
          .length,
      ).toBe(12)

      const resultsEl = () =>
        document.body.querySelector('.dl-entity-results') as HTMLElement
      for (let i = 0; i < 5; i += 1) {
        act(() => {
          pressKey(editor, 'ArrowDown')
        })
      }
      expect(scrollValues.get(resultsEl())).toBe(ROW_HEIGHT)

      for (let i = 0; i < 3; i += 1) {
        act(() => {
          pressKey(editor, 'ArrowDown')
        })
      }
      expect(scrollValues.get(resultsEl())).toBe(ROW_HEIGHT * 4)

      for (let i = 0; i < 8; i += 1) {
        act(() => {
          pressKey(editor, 'ArrowUp')
        })
      }
      expect(scrollValues.get(resultsEl())).toBe(0)
      editor.destroy()
    } finally {
      Element.prototype.getBoundingClientRect = originalRect
      for (const [name, descriptor] of [
        ['clientHeight', originalClientHeight],
        ['scrollTop', originalScrollTop],
      ] as const) {
        if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor)
      }
    }
  })

  it('caps the popup height to the space above the caret on short viewports, locking the side above', async () => {
    const originalInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 300 })
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList?.contains('dl-entity-popup')) return 0
        return Math.min(360, Number.parseFloat(this.style.maxHeight) || 360)
      },
    })
    const editor = createLongListEditor(3)
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({
      left: 20,
      right: 20,
      top: 100,
      bottom: 120,
    } as DOMRect)
    try {
      await nextTick()
      editor.commands.setTextSelection(1)
      act(() => {
        editor.commands.insertContent(' @')
      })
      await nextTick()
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))

      const root = document.body.querySelector(
        '.dl-mention-popup:not([data-closed])',
      ) as HTMLElement
      // 上方空间只有 100-4-8=88px:截断 + 列表内部滚动,而不是压回 caret。
      expect(root.style.maxHeight).toBe('88px')
      expect(root.style.top).toBe('8px')
      expect(root.offsetHeight).toBe(88)
      editor.destroy()
    } finally {
      if (originalInnerHeight) Object.defineProperty(window, 'innerHeight', originalInnerHeight)
      if (originalOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight)
      }
    }
  })

  it('locks the popup side while typing changes the content height (no above/below oscillation)', async () => {
    const originalInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    // 视口 450px:360px 的满列表下方放不下(120+360+4+8 > 450),短内容
    // 恰好放得下——旧实现会在内容变矮时从上方翻回下方。
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 450 })
    let fakeHeight = 360
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList?.contains('dl-entity-popup')) return 0
        return Math.min(fakeHeight, Number.parseFloat(this.style.maxHeight) || Infinity)
      },
    })
    const editor = createLongListEditor(12)
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({
      left: 20,
      right: 20,
      top: 100,
      bottom: 120,
    } as DOMRect)
    try {
      await nextTick()
      editor.commands.setTextSelection(1)
      act(() => {
        editor.commands.insertContent(' @')
      })
      await nextTick()
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))

      const root = () =>
        document.body.querySelector('.dl-mention-popup:not([data-closed])') as HTMLElement
      // 满列表 → 锁定上方(top 被夹到视口边距)。
      expect(root().style.top).toBe('8px')

      // 查询到无匹配:内容高度骤降,侧面必须保持上方(旧实现此时翻到下方)。
      fakeHeight = 120
      act(() => {
        editor.commands.insertContent('不存在的名字xyz')
      })
      await nextTick()
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
      expect(root().style.top).toBe('8px')
      editor.destroy()
    } finally {
      if (originalInnerHeight) Object.defineProperty(window, 'innerHeight', originalInnerHeight)
      if (originalOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight)
      }
    }
  })

  it('narrows the popup width and clamps position to keep 8px margins on small viewports', async () => {
    const originalInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 300 })
    const editor = createLongListEditor(3)
    try {
      await nextTick()
      editor.commands.setTextSelection(1)
      act(() => {
        editor.commands.insertContent(' @')
      })
      await nextTick()
      // 等一帧让 RAF 定位跑完。
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))

      const root = document.body.querySelector(
        '.dl-mention-popup:not([data-closed])',
      ) as HTMLElement
      expect(root.style.width).toBe('284px')
      expect(Number.parseInt(root.style.left, 10)).toBeGreaterThanOrEqual(8)
      editor.destroy()
    } finally {
      if (originalInnerWidth) Object.defineProperty(window, 'innerWidth', originalInnerWidth)
    }
  })
})

describe('prop mention backspace', () => {
  it('first Backspace after the tag selects it (NodeSelection), the second deletes it', async () => {
    const dictionary = createStore()
    const editor = createPlainEditor(dictionary)
    insertMention(editor, { propId: 'prop_1', name: '旧怀表' })
    await nextTick()

    const atomPos = findFirstNodePos(editor, 'propMention')
    editor.commands.setTextSelection(atomPos + editor.state.doc.nodeAt(atomPos)!.nodeSize)
    expect(editor.state.selection.empty).toBe(true)

    pressKey(editor, 'Backspace')
    expect(editor.state.selection).toBeInstanceOf(NodeSelection)
    expect(editor.state.selection.from).toBe(atomPos)
    expect(propMentionNodes(editor)).toHaveLength(1)

    pressKey(editor, 'Backspace')
    expect(propMentionNodes(editor)).toEqual([])
    expect(editor.state.doc.textContent).toBe('他拿出')
    editor.destroy()
  })
})
