import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { Editor, Node as TiptapNode } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import {
  createMemoryEntityDictionary,
  createMemoryEntityStore,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import {
  CharacterMention,
  CharacterMentionSuggestion,
} from '../extensions/character-mention.js'
import type { CharacterCardProps } from '../extensions/character-mention.js'
import type { PropCardProps } from '../extensions/prop-mention.js'
import { registerScriptComponents } from '../component-registry.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createDramaSession(seedFeatureFilm())
  const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    dictionary,
    element: document.createElement('div'),
  })
  return { session, dictionary, editor }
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

/** Place the caret at the end of the first block of `type`. */
function cursorToBlockEnd(editor: Editor, type: string) {
  const pos = findFirstNodePos(editor, type)
  const node = editor.state.doc.nodeAt(pos)!
  editor.commands.setTextSelection(pos + node.nodeSize - 1)
}

// Minimal doc/paragraph/text nodes — the plain-Tiptap host schema the
// ShotDescriptionEditor will use. Defined inline because @tiptap/core does not
// export Document/Paragraph/Text and the extension-* packages are not direct
// dependencies of this package.
const PlainDocument = TiptapNode.create({ name: 'doc', topNode: true, content: 'block+' })
const PlainParagraph = TiptapNode.create({
  name: 'paragraph',
  group: 'block',
  content: 'inline*',
  parseHTML: () => [{ tag: 'p' }],
  renderHTML: () => ['p', 0],
})
const PlainText = TiptapNode.create({ name: 'text', group: 'inline' })

// Only the ACTIVE popup: closing elements stay in the body for ~120ms while
// the close animation runs, so queries must ignore [data-closed] ghosts.
const popup = () =>
  document.body.querySelector('.dl-mention-popup:not([data-closed])') as HTMLElement | null
const popupTexts = () =>
  Array.from(popup()?.querySelectorAll('.dl-option-item') ?? []).map((item) => item.textContent)
const tabs = () => Array.from(popup()?.querySelectorAll('.dl-entity-tab') ?? []) as HTMLElement[]
const activeTabText = () =>
  tabs().find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent ?? null
const queryMirror = () => popup()?.querySelector('.dl-entity-query')?.textContent ?? null
const groupLabels = () =>
  Array.from(popup()?.querySelectorAll('.dl-entity-group-label') ?? []).map(
    (label) => label.textContent,
  )
const createRow = () =>
  popup()?.querySelector('.dl-entity-create') as HTMLElement | null
const highlightedRow = () =>
  popup()?.querySelector('[data-highlighted]') as HTMLElement | null

/** The popup animates out before the element leaves the DOM (~120ms). */
const popupClosed = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 150))
  })

const pressKey = (editor: Editor, key: string) => {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  )
}

/** Dispatch a keydown marked as part of an IME composition. */
const pressKeyComposing = (editor: Editor, key: string) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  Object.defineProperty(event, 'isComposing', { value: true })
  editor.view.dom.dispatchEvent(event)
}

const mentionNodes = (editor: Editor) => {
  const found: { characterId: string | null }[] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'characterMention') {
      found.push({ characterId: node.attrs.characterId as string | null })
    }
    return true
  })
  return found
}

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

describe('character mention (@)', () => {
  it('opens the popup on @ in an action block and filters by typed query', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @')
    })
    await nextTick()
    expect(popup()).not.toBeNull()
    // 默认“全部”:空查询按 角色 → 道具 分组,沿用实体顺序。
    expect(tabs().map((tab) => tab.textContent)).toEqual(['全部', '角色', '道具'])
    expect(activeTabText()).toBe('全部')
    expect(groupLabels()).toEqual(['角色', '道具'])
    expect(popupTexts()).toEqual(['林萧', '老周', '怀表'])

    act(() => {
      editor.commands.insertContent('林')
    })
    await nextTick()
    expect(queryMirror()).toBe('@林')
    expect(popupTexts()).toEqual(['林萧'])
    editor.destroy()
  })

  it('Enter with a match inserts the mention node and renders the name tag', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @林')
    })
    await nextTick()
    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()
    await popupClosed()

    expect(mentionNodes(editor)).toEqual([{ characterId: 'character_001' }])
    const actionPos = findFirstNodePos(editor, 'action')
    expect(editor.state.doc.nodeAt(actionPos)!.textContent).not.toContain('@')

    // The caret lands AFTER the tag as a collapsed text cursor — never a
    // node selection on the mention (which reads as "still editable"). A
    // trailing space separates the caret from the tag visually.
    const actionNode = editor.state.doc.nodeAt(actionPos)!
    expect(actionNode.textContent.endsWith(' ')).toBe(true)
    const { selection } = editor.state
    expect(selection).toBeInstanceOf(TextSelection)
    expect(selection.empty).toBe(true)
    expect(selection.$from.parent.type.name).toBe('action')
    expect(selection.$from.parentOffset).toBe(actionNode.content.size)

    // The tag renders the dictionary name as a bordered chip.
    const tag = editor.view.dom.querySelector('.dl-character-mention') as HTMLElement | null
    expect(tag?.textContent).toBe('林萧')
    expect(tag?.getAttribute('data-mention-character-id')).toBe('character_001')
    expect(popup()).toBeNull()
    editor.destroy()
  })

  it('Enter with no match keeps the typed text plain and closes the popup', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @无名氏')
    })
    await nextTick()
    expect(popup()).not.toBeNull()
    expect(popupTexts()).toEqual([])

    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()
    await popupClosed()

    expect(mentionNodes(editor)).toEqual([])
    const actionPos = findFirstNodePos(editor, 'action')
    expect(editor.state.doc.nodeAt(actionPos)!.textContent).toContain('@无名氏')
    expect(popup()).toBeNull()
    editor.destroy()
  })

  it('does not trigger when @ follows an email-like name part', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' john@')
    })
    await nextTick()
    expect(popup()).toBeNull()

    act(() => {
      editor.commands.insertContent('example')
    })
    await nextTick()
    expect(popup()).toBeNull()
    expect(mentionNodes(editor)).toEqual([])
    editor.destroy()
  })

  it('only triggers at text start or after whitespace', async () => {
    const { editor } = createEditor()
    await nextTick()

    // 紧跟 CJK 文本(无空白)不触发。
    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent('@')
    })
    await nextTick()
    expect(popup()).toBeNull()
    act(() => {
      editor.commands.insertContent('林')
    })
    await nextTick()
    expect(popup()).toBeNull()
    expect(mentionNodes(editor)).toEqual([])

    // 半角/全角空格后触发。
    act(() => {
      editor.commands.insertContent(' @')
    })
    await nextTick()
    expect(popup()).not.toBeNull()
    act(() => {
      pressKey(editor, 'Escape')
    })
    await nextTick()
    await popupClosed()
    act(() => {
      editor.commands.insertContent('　@')
    })
    await nextTick()
    expect(popup()).not.toBeNull()
    act(() => {
      pressKey(editor, 'Escape')
    })
    await nextTick()
    await popupClosed()
    editor.destroy()
  })

  it('does not reopen when the caret merely moves onto an existing @', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @林')
    })
    await nextTick()
    expect(popup()).not.toBeNull()

    const actionPos = findFirstNodePos(editor, 'action')
    const blockText = editor.state.doc.nodeAt(actionPos)!.textContent
    // 光标离开(选区变化,无 doc 变化)→ 关闭;此路径不记 dismissedRange。
    editor.commands.setTextSelection(actionPos + 1)
    await nextTick()
    expect(popup()).toBeNull()

    // 光标移回 '@' 之后:选择器不得重新弹出。
    const atPos = actionPos + 1 + blockText.indexOf('@') + 1
    editor.commands.setTextSelection(atPos)
    await nextTick()
    expect(popup()).toBeNull()

    // 真正键入仍可用:删掉重打(分步等待,避免 close→reopen 竞态留下 popup 幽灵)。
    act(() => {
      editor.commands.deleteRange({ from: atPos - 1, to: atPos })
    })
    await nextTick()
    await popupClosed()
    act(() => {
      editor.commands.insertContent(' @')
    })
    await nextTick()
    expect(popup()).not.toBeNull()
    act(() => {
      pressKey(editor, 'Escape')
    })
    await nextTick()
    await popupClosed()
    editor.destroy()
  })

  it('Escape closes the popup and keeps the typed text', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @林')
    })
    await nextTick()
    act(() => {
      pressKey(editor, 'Escape')
    })
    await nextTick()
    await popupClosed()

    expect(popup()).toBeNull()
    expect(mentionNodes(editor)).toEqual([])
    const actionPos = findFirstNodePos(editor, 'action')
    expect(editor.state.doc.nodeAt(actionPos)!.textContent).toContain('@林')
    editor.destroy()
  })

  it('drives the tag color from the character palette pick and re-renders on recolor', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @林')
    })
    await nextTick()
    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()

    // 林萧 is amber (#f5c518): the node view exposes it as --dl-mention-color,
    // and styles.css derives border/text/background from the variable.
    const tag = () => editor.view.dom.querySelector('.dl-character-mention') as HTMLElement
    expect(tag().style.getPropertyValue('--dl-mention-color')).toBe('#f5c518')

    act(() => {
      dictionary.upsertCharacter({ id: 'character_001', name: '林萧', color: 'ocean', createdAt: Date.now() })
    })
    await nextTick()
    expect(tag().style.getPropertyValue('--dl-mention-color')).toBe('#0369a1')

    // Unknown character: no variable, the CSS green fallback takes over.
    act(() => {
      editor.commands.insertContent({ type: 'characterMention', attrs: { characterId: 'character_ghost' } })
    })
    await nextTick()
    const tags = editor.view.dom.querySelectorAll('.dl-character-mention')
    const ghost = tags[tags.length - 1] as HTMLElement
    expect(ghost.style.getPropertyValue('--dl-mention-color')).toBe('')
    editor.destroy()
  })

  it('re-renders the tag when the character is renamed in the dictionary', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @林')
    })
    await nextTick()
    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()
    expect(editor.view.dom.querySelector('.dl-character-mention')?.textContent).toBe('林萧')

    act(() => {
      dictionary.upsertCharacter({ id: 'character_001', name: '萧林', color: 'amber', createdAt: Date.now() })
    })
    await nextTick()
    expect(editor.view.dom.querySelector('.dl-character-mention')?.textContent).toBe('萧林')
    editor.destroy()
  })

  it('serializes to external plain text as @当前名称 without the internal id', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @林')
    })
    await nextTick()
    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()

    expect(editor.getText()).toContain('@林萧')
    expect(editor.getText()).not.toContain('character_001')

    act(() => {
      dictionary.upsertCharacter({ id: 'character_001', name: '萧林', color: 'ocean', createdAt: Date.now() })
    })
    await nextTick()
    expect(editor.getText()).toContain('@萧林')
    editor.destroy()
  })

  it('keeps the mention atom and shows an unknown character after deletion', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent({
        type: 'characterMention',
        attrs: { characterId: 'character_001' },
      })
    })
    await nextTick()
    expect(editor.view.dom.querySelector('.dl-character-mention')?.textContent).toBe('林萧')

    act(() => {
      dictionary.deleteCharacter('character_001')
    })
    await nextTick()

    const mention = editor.view.dom.querySelector('.dl-character-mention')
    expect(mention?.textContent).toBe('未知角色')
    expect(mention?.getAttribute('data-mention-character-id')).toBe('character_001')
    editor.destroy()
  })

  it('keeps structured blocks mention-free by schema (text-only content)', () => {
    const { editor } = createEditor()
    expect(editor.schema.nodes.sceneHeading!.spec.content).toBe('text*')
    expect(editor.schema.nodes.characterCue!.spec.content).toBe('text*')
    editor.destroy()
  })

  it('opens the popup on @ in a paragraph block', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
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
    // Bridge the dictionary into extension storage so the suggestion can read it
    ;(editor.extensionStorage as Record<string, unknown>).scriptSessionBridge = { dictionary }
    await nextTick()

    editor.commands.setTextSelection(1)
    act(() => {
      editor.commands.insertContent('@林')
    })
    await nextTick()
    expect(popup()).not.toBeNull()
    editor.destroy()
  })
})

describe('unified @ entity suggestion', () => {
  it('cycles 全部/角色/道具 with Tab and Shift+Tab, keeping the query', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @怀')
    })
    await nextTick()
    expect(popupTexts()).toEqual(['怀表'])
    expect(queryMirror()).toBe('@怀')

    act(() => {
      pressKey(editor, 'Tab')
    })
    await nextTick()
    expect(activeTabText()).toBe('角色')
    // 查询词保留,角色分类里没有匹配「怀」的实体。
    expect(queryMirror()).toBe('@怀')
    expect(popupTexts()).toEqual([])

    act(() => {
      pressKey(editor, 'Tab')
    })
    await nextTick()
    expect(activeTabText()).toBe('道具')
    expect(queryMirror()).toBe('@怀')
    expect(popupTexts()).toEqual(['怀表'])

    act(() => {
      pressKey(editor, 'Tab')
    })
    await nextTick()
    expect(activeTabText()).toBe('全部')

    act(() => {
      editor.view.dom.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await nextTick()
    expect(activeTabText()).toBe('道具')
    editor.destroy()
  })

  it('moves the highlight across visible rows only and Enter inserts it', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @')
    })
    await nextTick()
    expect(popupTexts()).toEqual(['林萧', '老周', '怀表'])
    expect(highlightedRow()?.textContent).toBe('林萧')

    act(() => {
      pressKey(editor, 'ArrowDown')
    })
    await nextTick()
    expect(highlightedRow()?.textContent).toBe('老周')

    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()
    await popupClosed()
    expect(mentionNodes(editor)).toEqual([{ characterId: 'character_002' }])
    editor.destroy()
  })

  it('inserts a propMention with the name snapshot when a prop row is committed', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @怀')
    })
    await nextTick()
    expect(popupTexts()).toEqual(['怀表'])

    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()
    await popupClosed()

    expect(propMentionNodes(editor)).toEqual([{ propId: 'prop_001', name: '怀表' }])
    const actionPos = findFirstNodePos(editor, 'action')
    const actionNode = editor.state.doc.nodeAt(actionPos)!
    expect(actionNode.textContent).not.toContain('@')
    expect(actionNode.textContent.endsWith(' ')).toBe(true)
    const { selection } = editor.state
    expect(selection).toBeInstanceOf(TextSelection)
    expect(selection.empty).toBe(true)
    expect(selection.$from.parentOffset).toBe(actionNode.content.size)
    editor.destroy()
  })

  it('closes on an outside mousedown and keeps the typed text', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @林')
    })
    await nextTick()
    expect(popup()).not.toBeNull()

    act(() => {
      document.body.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true }),
      )
    })
    await nextTick()
    await popupClosed()

    expect(popup()).toBeNull()
    expect(mentionNodes(editor)).toEqual([])
    const actionPos = findFirstNodePos(editor, 'action')
    expect(editor.state.doc.nodeAt(actionPos)!.textContent).toContain('@林')
    editor.destroy()
  })

  it('exits after the trigger @ is deleted and does not reopen on further typing', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @')
    })
    await nextTick()
    expect(popup()).not.toBeNull()

    // 删除触发用的 @(jsdom 没有原生 Backspace 编辑,直接走文档事务)。
    const caret = editor.state.selection.from
    act(() => {
      editor.commands.deleteRange({ from: caret - 1, to: caret })
    })
    await nextTick()
    await popupClosed()
    expect(popup()).toBeNull()

    act(() => {
      editor.commands.insertContent('林')
    })
    await nextTick()
    expect(popup()).toBeNull()
    const actionPos = findFirstNodePos(editor, 'action')
    expect(editor.state.doc.nodeAt(actionPos)!.textContent).toContain('林')
    editor.destroy()
  })

  it('removes every popup ghost across rapid close → reopen → close cycles', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent(' @')
    })
    await nextTick()
    expect(popup()).not.toBeNull()

    act(() => {
      pressKey(editor, 'Escape')
    })
    await nextTick()
    // Active popup is gone; the closing ghost is still fading in the body.
    expect(popup()).toBeNull()

    // 在另一个位置重新触发(已 dismiss 的 range 不会重开)。
    cursorToBlockEnd(editor, 'dialogue')
    act(() => {
      editor.commands.insertContent(' @')
    })
    await nextTick()
    expect(popup()).not.toBeNull()

    act(() => {
      pressKey(editor, 'Escape')
    })
    await nextTick()

    // 两次关闭动画都结束后,body 上不允许残留任何弹层(包括第一次的 ghost)。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    expect(document.body.querySelectorAll('.dl-mention-popup').length).toBe(0)
    editor.destroy()
  })

  it('does not intercept Enter or navigation keys while composing', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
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
      editor.commands.insertContent(' @林')
    })
    await nextTick()
    expect(popup()).not.toBeNull()
    expect(highlightedRow()?.textContent).toBe('林萧')

    // 组合期间的导航键:suggestion 插件不接管,高亮不动,面板保持打开。
    act(() => {
      pressKeyComposing(editor, 'ArrowDown')
    })
    await nextTick()
    expect(highlightedRow()?.textContent).toBe('林萧')
    expect(popup()).not.toBeNull()

    // 组合期间的 Enter:suggestion 既不插入 mention 也不走“原文”退出路径。
    // (PM 基础 keymap 仍会按默认编辑行为处理按键,但那不属于本插件。)
    act(() => {
      pressKeyComposing(editor, 'Enter')
    })
    await nextTick()
    expect(mentionNodes(editor)).toEqual([])
    expect(editor.state.doc.textContent).toContain('@林')
    editor.destroy()
  })
})

describe('character hover card (injected)', () => {
  it('opens the injected card below the tag on hover and closes on leave', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const character = dictionary.getCharacters()[0]!
    const Card = ({ name }: CharacterCardProps) => (
      <div data-testid="stub-card">卡片:{name}</div>
    )
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const unregister = registerScriptComponents({ characterCard: Card })
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element,
    })
    await nextTick()

    const pos = findFirstNodePos(editor, 'action')
    editor.commands.insertContentAt(pos + 1, {
      type: 'characterMention',
      attrs: { characterId: character.id },
    })
    await nextTick()
    await nextTick()
    const tag = element.querySelector('.dl-character-mention') as HTMLElement | null
    expect(tag).not.toBeNull()
    expect(document.body.querySelector('[data-testid="stub-card"]')).toBeNull()

    // Hover: fake timers 精确验证 500ms 边界,避免真实计时器调度误差。
    vi.useFakeTimers()
    try {
      act(() => {
        tag!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      })
      act(() => {
        vi.advanceTimersByTime(499)
      })
      expect(document.body.querySelector('[data-testid="stub-card"]')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(1)
      })
      const card = document.body.querySelector('[data-testid="stub-card"]')
      expect(card?.textContent).toBe(`卡片:${character.name}`)
      // The shell is a body portal (positioning comes from its CSS class).
      expect(document.body.querySelector('.dl-character-card-popover')).not.toBeNull()

      // Leaving the tag closes the card after the grace delay.
      act(() => {
        tag!.dispatchEvent(
          new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
        )
      })
      act(() => {
        vi.advanceTimersByTime(250)
      })
      expect(document.body.querySelector('[data-testid="stub-card"]')).toBeNull()
    } finally {
      editor.destroy()
      element.remove()
      unregister()
      vi.useRealTimers()
    }
  })

  it('cancels a pending hover card when the pointer leaves before 500ms', async () => {
    const { dictionary, editor } = createEditor()
    const character = dictionary.getCharacters()[0]!
    try {
      await nextTick()
      const pos = findFirstNodePos(editor, 'action')
      editor.commands.insertContentAt(pos + 1, {
        type: 'characterMention',
        attrs: { characterId: character.id },
      })
      await nextTick()
      await nextTick()
      const tag = editor.view.dom.querySelector('.dl-character-mention') as HTMLElement

      act(() => {
        tag.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100))
      })
      act(() => {
        tag.dispatchEvent(
          new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
        )
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 450))
      })
      expect(document.body.querySelector('[data-testid="dl-character-card"]')).toBeNull()
    } finally {
      editor.destroy()
    }
  })

  it('falls back to the built-in default card when nothing is registered', async () => {
    const { dictionary, editor } = createEditor()
    const character = dictionary.getCharacters()[0]!
    await nextTick()
    const pos = findFirstNodePos(editor, 'action')
    editor.commands.insertContentAt(pos + 1, {
      type: 'characterMention',
      attrs: { characterId: character.id },
    })
    await nextTick()
    await nextTick()
    const tag = editor.view.dom.querySelector(
      '.dl-character-mention',
    ) as HTMLElement | null
    expect(tag).not.toBeNull()
    act(() => {
      tag!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500))
    })
    const card = document.body.querySelector('[data-testid="dl-character-card"]')
    expect(card?.textContent).toContain(character.name)
    editor.destroy()
  })

  it('clicking the tag pins the hover card until an outside mousedown', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const character = dictionary.getCharacters()[0]!
    const Card = ({ name }: CharacterCardProps) => (
      <div data-testid="stub-card">卡片:{name}</div>
    )
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const unregister = registerScriptComponents({ characterCard: Card })
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element,
    })
    try {
      await nextTick()
      const pos = findFirstNodePos(editor, 'action')
      editor.commands.insertContentAt(pos + 1, {
        type: 'characterMention',
        attrs: { characterId: character.id },
      })
      await nextTick()
      await nextTick()
      const tag = element.querySelector('.dl-character-mention') as HTMLElement | null

      act(() => {
        tag!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      await nextTick()
      expect(document.body.querySelector('[data-testid="stub-card"]')).not.toBeNull()

      // Pinned: mouse-out no longer closes it.
      act(() => {
        tag!.dispatchEvent(
          new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
        )
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 250))
      })
      expect(document.body.querySelector('[data-testid="stub-card"]')).not.toBeNull()

      // Clicking elsewhere closes the pinned card.
      act(() => {
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })
      await nextTick()
      expect(document.body.querySelector('[data-testid="stub-card"]')).toBeNull()
    } finally {
      editor.destroy()
      element.remove()
      unregister()
    }
  })

  it('pinned card closes on Escape; clicking the tag again unpins and closes', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const character = dictionary.getCharacters()[0]!
    const Card = ({ name }: CharacterCardProps) => (
      <div data-testid="stub-card">卡片:{name}</div>
    )
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const unregister = registerScriptComponents({ characterCard: Card })
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element,
    })
    try {
      await nextTick()
      const pos = findFirstNodePos(editor, 'action')
      editor.commands.insertContentAt(pos + 1, {
        type: 'characterMention',
        attrs: { characterId: character.id },
      })
      await nextTick()
      await nextTick()
      const tag = element.querySelector('.dl-character-mention') as HTMLElement | null
      const clickTag = () =>
        act(() => {
          tag!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
        })

      // Hover opens unpinned; clicking then pins (does NOT close).
      act(() => {
        tag!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 500))
      })
      expect(document.body.querySelector('[data-testid="stub-card"]')).not.toBeNull()
      clickTag()
      await nextTick()
      expect(document.body.querySelector('[data-testid="stub-card"]')).not.toBeNull()

      // Escape closes the pinned card.
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })
      await nextTick()
      expect(document.body.querySelector('[data-testid="stub-card"]')).toBeNull()

      // Click → pin again; second click → close.
      clickTag()
      await nextTick()
      expect(document.body.querySelector('[data-testid="stub-card"]')).not.toBeNull()
      clickTag()
      await nextTick()
      expect(document.body.querySelector('[data-testid="stub-card"]')).toBeNull()
    } finally {
      editor.destroy()
      element.remove()
      unregister()
    }
  })
})

describe('mention card exclusivity and scroll', () => {
  const stubCard = () => document.body.querySelector('[data-testid="stub-card"]')
  const stubPropCard = () => document.body.querySelector('[data-testid="stub-prop-card"]')

  function setupThreeTags() {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const [charA, charB] = dictionary.getCharacters()
    const Card = ({ name }: CharacterCardProps) => <div data-testid="stub-card">卡片:{name}</div>
    const PropCard = ({ name }: PropCardProps) => (
      <div data-testid="stub-prop-card">道具卡:{name}</div>
    )
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const unregister = registerScriptComponents({
      characterCard: Card,
      propCard: PropCard,
    })
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element,
    })
    return { dictionary, element, editor, unregister, charA: charA!, charB: charB! }
  }

  async function insertThreeTags(
    editor: Editor,
    charA: { id: string },
    charB: { id: string },
  ) {
    // 会话投影异步落盘,文档就绪需要等一个 tick。
    await nextTick()
    const pos = findFirstNodePos(editor, 'action')
    editor.commands.insertContentAt(pos + 1, [
      { type: 'characterMention', attrs: { characterId: charA.id } },
      { type: 'propMention', attrs: { propId: 'prop_001', name: '怀表' } },
      { type: 'characterMention', attrs: { characterId: charB.id } },
    ])
    await nextTick()
    await nextTick()
  }

  /** DOM 顺序:角色A、道具、角色B。 */
  const characterTags = (element: HTMLElement) =>
    Array.from(element.querySelectorAll('.dl-character-mention')) as HTMLElement[]
  const propTag = (element: HTMLElement) =>
    element.querySelector('.dl-prop-mention') as HTMLElement | null

  const hover = (el: HTMLElement) =>
    act(() => {
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
  const click = (el: HTMLElement) =>
    act(() => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
  const wait = (ms: number) =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms))
    })
  const outsideMousedown = () =>
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })

  it('hovering other tags does not open their cards while one is pinned', async () => {
    const { element, editor, unregister, charA, charB } = setupThreeTags()
    try {
      await insertThreeTags(editor, charA, charB)
      const tags = characterTags(element)
      const tagA = tags[0]!
      const tagB = tags[1]!

      click(tagA)
      await nextTick()
      expect(stubCard()?.textContent).toBe(`卡片:${charA.name}`)
      expect(stubPropCard()).toBeNull()

      // 固化期间 hover 道具 tag 与另一个角色 tag:都不弹出。
      hover(propTag(element)!)
      await wait(500)
      expect(stubPropCard()).toBeNull()
      hover(tagB)
      await wait(500)
      expect(document.body.querySelectorAll('[data-testid="stub-card"]')).toHaveLength(1)
      expect(stubCard()?.textContent).toBe(`卡片:${charA.name}`)
    } finally {
      outsideMousedown()
      editor.destroy()
      element.remove()
      unregister()
    }
  })

  it('clicking another tag takes the session over; closing it re-enables hover', async () => {
    const { element, editor, unregister, charA, charB } = setupThreeTags()
    try {
      await insertThreeTags(editor, charA, charB)
      const tags = characterTags(element)
      const tagA = tags[0]!
      const tagB = tags[1]!

      click(tagA)
      await nextTick()
      expect(stubCard()?.textContent).toBe(`卡片:${charA.name}`)

      // 点击道具 tag:接管会话,角色 A 的卡片关闭。
      click(propTag(element)!)
      await nextTick()
      expect(stubCard()).toBeNull()
      expect(stubPropCard()?.textContent).toBe('道具卡:怀表')

      // 关掉道具卡后,hover 角色 B 恢复正常。
      outsideMousedown()
      await nextTick()
      expect(stubPropCard()).toBeNull()
      hover(tagB)
      await wait(500)
      expect(stubCard()?.textContent).toBe(`卡片:${charB.name}`)
    } finally {
      outsideMousedown()
      editor.destroy()
      element.remove()
      unregister()
    }
  })

  it('scrolling the page closes the pinned card; scrolling inside the card does not', async () => {
    const { element, editor, unregister, charA, charB } = setupThreeTags()
    try {
      await insertThreeTags(editor, charA, charB)
      const tagA = characterTags(element)[0]!

      click(tagA)
      await nextTick()
      const popover = document.body.querySelector(
        '[data-testid="dl-character-card-popover"]',
      ) as HTMLElement | null
      expect(popover).not.toBeNull()

      // 卡片自身内容的滚动不算外点。
      act(() => {
        popover!.dispatchEvent(new Event('scroll'))
      })
      await nextTick()
      expect(stubCard()).not.toBeNull()

      // 页面/编辑器任意滚动:卡片消失(滚动不冒泡,监听挂在捕获阶段)。
      act(() => {
        document.dispatchEvent(new Event('scroll'))
      })
      await nextTick()
      expect(stubCard()).toBeNull()
    } finally {
      editor.destroy()
      element.remove()
      unregister()
    }
  })
})

describe('mention card positioning', () => {
  const CARD_HEIGHT = 200
  const CARD_WIDTH = 320
  const GAP = 6
  const MARGIN = 8

  it('places the card below/above the tag without covering it, centering horizontally with edge clamps', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const character = dictionary.getCharacters()[0]!
    const Card = ({ name }: CharacterCardProps) => <div data-testid="stub-card">卡片:{name}</div>
    const session = createDramaSession(seedFeatureFilm())
    const element = document.createElement('div')
    document.body.appendChild(element)
    const unregister = registerScriptComponents({ characterCard: Card })
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element,
    })

    // jsdom 没有真实布局:tag 的 rect 与卡片尺寸走 mock。
    const rect = (top: number, left: number, width: number, height: number) =>
      ({
        x: left,
        y: top,
        top,
        left,
        right: left + width,
        bottom: top + height,
        width,
        height,
        toJSON: () => ({}),
      }) as DOMRect
    let tag = { left: 200, top: 100, width: 40, height: 20 }
    const originalRect = Element.prototype.getBoundingClientRect
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetHeight',
    )
    const originalOffsetWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetWidth',
    )
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.classList?.contains('dl-character-mention')) {
        return rect(tag.top, tag.left, tag.width, tag.height)
      }
      return rect(0, 0, 0, 0)
    }
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('dl-character-card-popover') ? CARD_HEIGHT : 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('dl-character-card-popover') ? CARD_WIDTH : 0
      },
    })

    const popover = () =>
      document.body.querySelector('[data-testid="dl-character-card-popover"]') as HTMLElement | null
    const clickTag = () =>
      act(() => {
        element
          .querySelector('.dl-character-mention')!
          .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
    const closeByOutsideClick = () =>
      act(() => {
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })

    try {
      await nextTick()
      const pos = findFirstNodePos(editor, 'action')
      editor.commands.insertContentAt(pos + 1, {
        type: 'characterMention',
        attrs: { characterId: character.id },
      })
      await nextTick()
      await nextTick()

      // 默认:卡片在 tag 下方(不遮盖 tag),水平中点对齐。
      clickTag()
      await nextTick()
      expect(popover()?.style.top).toBe(`${tag.top + tag.height + GAP}px`)
      expect(popover()?.style.left).toBe(`${tag.left + tag.width / 2 - CARD_WIDTH / 2}px`)

      // tag 靠近屏幕底部:下方放不下,翻到 tag 上方。
      closeByOutsideClick()
      await nextTick()
      tag = { left: 200, top: window.innerHeight - 60, width: 40, height: 20 }
      clickTag()
      await nextTick()
      expect(popover()?.style.top).toBe(`${tag.top - GAP - CARD_HEIGHT}px`)

      // 水平中点对齐会越右界:右缘留边距。
      closeByOutsideClick()
      await nextTick()
      tag = { left: window.innerWidth - 100, top: 100, width: 40, height: 20 }
      clickTag()
      await nextTick()
      expect(popover()?.style.left).toBe(`${window.innerWidth - MARGIN - CARD_WIDTH}px`)

      // 水平中点对齐会越左界:左缘留边距。
      closeByOutsideClick()
      await nextTick()
      tag = { left: 0, top: 100, width: 40, height: 20 }
      clickTag()
      await nextTick()
      expect(popover()?.style.left).toBe(`${MARGIN}px`)
    } finally {
      editor.destroy()
      element.remove()
      unregister()
      Element.prototype.getBoundingClientRect = originalRect
      for (const [name, descriptor] of [
        ['offsetHeight', originalOffsetHeight],
        ['offsetWidth', originalOffsetWidth],
      ] as const) {
        if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor)
      }
    }
  })
})
