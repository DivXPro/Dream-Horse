import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { Editor, Node as TiptapNode } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import {
  createMemoryEntityDictionary,
  createMemoryEntityStore,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import {
  CharacterMention,
  CharacterMentionSuggestion,
} from '../extensions/character-mention.js'
import type { CharacterCardProps } from '../extensions/character-mention.js'
import { registerScriptComponents } from '../component-registry.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createWorkspaceSession(seedFeatureFilm())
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

const popup = () => document.body.querySelector('.dl-mention-popup') as HTMLElement | null
const popupTexts = () =>
  Array.from(document.body.querySelectorAll('.dl-mention-popup .dl-option-item')).map(
    (item) => item.textContent,
  )

const pressKey = (editor: Editor, key: string) => {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  )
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

describe('character mention (@)', () => {
  it('opens the popup on @ in an action block and filters by typed query', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent('@')
    })
    await nextTick()
    expect(popup()).not.toBeNull()
    expect(popupTexts()).toEqual(['林萧', '老周'])

    act(() => {
      editor.commands.insertContent('林')
    })
    await nextTick()
    expect(popupTexts()).toEqual(['林萧'])
    editor.destroy()
  })

  it('Enter with a match inserts the mention node and renders the name tag', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent('@林')
    })
    await nextTick()
    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()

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
      editor.commands.insertContent('@无名氏')
    })
    await nextTick()
    expect(popup()).not.toBeNull()
    expect(popupTexts()).toEqual([])

    act(() => {
      pressKey(editor, 'Enter')
    })
    await nextTick()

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

  it('Escape closes the popup and keeps the typed text', async () => {
    const { editor } = createEditor()
    await nextTick()

    cursorToBlockEnd(editor, 'action')
    act(() => {
      editor.commands.insertContent('@林')
    })
    await nextTick()
    act(() => {
      pressKey(editor, 'Escape')
    })
    await nextTick()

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
      editor.commands.insertContent('@林')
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
      editor.commands.insertContent('@林')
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

describe('character hover card (injected)', () => {
  it('opens the injected card below the tag on hover and closes on leave', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const character = dictionary.getCharacters()[0]!
    const Card = ({ name }: CharacterCardProps) => (
      <div data-testid="stub-card">卡片:{name}</div>
    )
    const session = createWorkspaceSession(seedFeatureFilm())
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

    // Hover: the card opens after the intent delay, in a body portal.
    act(() => {
      tag!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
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
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250))
    })
    expect(document.body.querySelector('[data-testid="stub-card"]')).toBeNull()

    editor.destroy()
    element.remove()
    unregister()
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
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    const card = document.body.querySelector('[data-testid="dl-character-card"]')
    expect(card?.textContent).toContain(character.name)
    editor.destroy()
  })
})
