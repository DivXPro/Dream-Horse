import { mergeAttributes, Node as TiptapNode, Extension } from '@tiptap/core'
import { PluginKey } from '@tiptap/pm/state'
import { NodeViewWrapper } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ComponentType } from 'react'
import { createPortal } from 'react-dom'
import { useScriptComponents } from '../component-registry.js'
import { DefaultCharacterCard } from '../components/DefaultCharacterCard.js'
import { Suggestion, exitSuggestion } from '@tiptap/suggestion'
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion'
import { characterColorHex } from '@dreamloom/script-core'
import type { Character, CharacterId, EntityDictionary } from '@dreamloom/script-core'
import { resolveCharacterName } from './character-name.js'

type SessionBridge = {
  session?: unknown
  dictionary?: EntityDictionary
}

function bridge(editor: NodeViewProps['editor']): SessionBridge | undefined {
  return (editor.extensionStorage as unknown as Record<string, SessionBridge>).scriptSessionBridge
}

// ─── Hover character card (externally injected) ──────────────────────────────

/**
 * Props handed to the injected character card. The card itself is owned by the
 * consuming app — this package only provides the hover popover mechanics
 * (delay, positioning, portal outside the ProseMirror content).
 */
export type CharacterCardProps = {
  characterId: CharacterId
  /** Display name resolved from the dictionary at render time. */
  name: string
  /** The entity dictionary the editor is wired to, for richer cards. */
  dictionary?: EntityDictionary | undefined
  /** Close the popover (for actions inside the card). */
  close: () => void
}

export type CharacterCardComponent = ComponentType<CharacterCardProps>

const CARD_OPEN_DELAY_MS = 200
const CARD_CLOSE_DELAY_MS = 150
/** Estimated popover height used only for the above/below flip decision. */
const CARD_FLIP_ESTIMATE_PX = 280

function CharacterMentionView({ node, editor }: NodeViewProps) {
  const dictionary = bridge(editor)?.dictionary
  // Registered card wins; the built-in default keeps hover useful otherwise.
  const Card = useScriptComponents().characterCard ?? DefaultCharacterCard
  const [, setTick] = useState(0)
  useEffect(() => dictionary?.subscribe(() => setTick((tick) => tick + 1)), [dictionary])
  const characterId = node.attrs.characterId as CharacterId
  const character = dictionary?.getCharacter(characterId)
  // The dictionary is the sole source of truth for the linked name; the entry
  // above still drives the tag color and the hover card.
  const name = resolveCharacterName(dictionary, characterId)
  // 角色在信息页选的颜色就是 tag 主色(通过 CSS 变量驱动,见 styles.css)。
  const colorHex = character ? characterColorHex(character.color) : undefined

  const wrapperRef = useRef<HTMLSpanElement | null>(null)
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [popover, setPopover] = useState<{ top: number; left: number; above: boolean } | null>(
    null,
  )

  useEffect(
    () => () => {
      if (openTimer.current) clearTimeout(openTimer.current)
      if (closeTimer.current) clearTimeout(closeTimer.current)
    },
    [],
  )

  const close = () => {
    if (openTimer.current) clearTimeout(openTimer.current)
    setPopover(null)
  }
  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }
  const scheduleClose = () => {
    cancelClose()
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null
      close()
    }, CARD_CLOSE_DELAY_MS)
  }
  const scheduleOpen = () => {
    if (!Card || popover) return
    cancelClose()
    if (openTimer.current) clearTimeout(openTimer.current)
    openTimer.current = setTimeout(() => {
      openTimer.current = null
      const rect = wrapperRef.current?.getBoundingClientRect()
      if (!rect) return
      const above = rect.bottom + CARD_FLIP_ESTIMATE_PX > window.innerHeight
      setPopover({
        top: above ? rect.top - 6 : rect.bottom + 6,
        left: rect.left,
        above,
      })
    }, CARD_OPEN_DELAY_MS)
  }

  return (
    <NodeViewWrapper
      as="span"
      ref={wrapperRef}
      className="dl-character-mention"
      data-mention-character-id={characterId}
      style={
        colorHex !== undefined ? ({ '--dl-mention-color': colorHex } as CSSProperties) : undefined
      }
      onMouseEnter={Card ? scheduleOpen : undefined}
      onMouseLeave={Card ? scheduleClose : undefined}
    >
      {name}
      {popover &&
        Card &&
        createPortal(
          <div
            className="dl-character-card-popover"
            data-testid="dl-character-card-popover"
            style={{
              top: popover.top,
              left: popover.left,
              ...(popover.above ? { transform: 'translateY(-100%)' } : {}),
            }}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
          >
            <Card
              characterId={characterId}
              name={name}
              dictionary={dictionary}
              close={close}
            />
          </div>,
          document.body,
        )}
    </NodeViewWrapper>
  )
}

export const CharacterMention = TiptapNode.create({
  name: 'characterMention',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { characterId: { default: null, rendered: false } }
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-mention-character-id]',
        getAttrs: (el: HTMLElement | string) => ({
          characterId: (el as HTMLElement).getAttribute('data-mention-character-id'),
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: 'dl-character-mention',
        'data-mention-character-id': node.attrs.characterId ?? '',
      }),
    ]
  },
  addNodeView() {
    return ReactNodeViewRenderer(CharacterMentionView)
  },
})

// ─── @ suggestion ────────────────────────────────────────────────────────────

export const mentionSuggestionPluginKey = new PluginKey('characterMentionSuggestion')

/**
 * Blocks the @ suggestion may trigger in: ordinary prose only. Structured
 * blocks (scene heading, character cue) edit through their own pickers and
 * their schema content is `text*`, so a mention could never land there.
 */
const MENTION_BLOCK_TYPES = ['action', 'dialogue', 'parenthetical', 'subtitle', 'note', 'paragraph']

/**
 * Chars that make a trailing `@` part of an email-like token (`name@host`)
 * rather than a mention trigger. Anything else (start of text, whitespace,
 * CJK, punctuation) lets the suggestion open.
 */
const EMAIL_LOCAL_PART = /[A-Za-z0-9._%+\-]/

type MentionItem = Character
type MentionSelected = { id: CharacterId }

/**
 * DOM renderer for the mention popup. Manual fixed positioning at the caret
 * rect (clientRect from the suggestion decoration) — no floating-ui. The list
 * reuses the option-popup look; keyboard: ↑/↓ move the highlight, Enter
 * commits the highlighted entry, Enter with NO matches keeps the typed text
 * as plain text and closes (exitSuggestion marks the range dismissed so it
 * does not reopen on further typing), Esc closes.
 */
function createMentionRenderer() {
  let root: HTMLElement | null = null
  let props: SuggestionProps<MentionItem, MentionSelected> | null = null
  let highlighted = 0
  let rafId = 0

  const onDocMouseDown = (event: MouseEvent) => {
    if (root && event.target instanceof Node && root.contains(event.target)) return
    if (props) exitSuggestion(props.editor.view, mentionSuggestionPluginKey)
  }

  const renderItems = () => {
    if (!root || !props) return
    root.innerHTML = ''
    if (props.items.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dl-option-empty'
      empty.textContent = '无匹配人物，回车按原文录入'
      root.appendChild(empty)
      return
    }
    highlighted = Math.min(highlighted, props.items.length - 1)
    props.items.forEach((item, index) => {
      const row = document.createElement('div')
      row.className =
        index === highlighted ? 'dl-option-item dl-option-item-active' : 'dl-option-item'
      row.textContent = item.name
      row.onmousedown = (event) => event.preventDefault()
      row.onclick = () => props?.command({ id: item.id })
      root!.appendChild(row)
    })
  }

  // Position from the suggestion range directly (the plugin's clientRect
  // falls back to the selection anchor when the decoration span is not in the
  // DOM yet — unreliable). Typing transiently re-lays out the node views for
  // a few frames, so the popup tracks the caret per animation frame while
  // open instead of positioning once.
  const reposition = () => {
    if (!root || !props) return
    const rect = props.editor.view.coordsAtPos(props.range.to)
    root.style.left = `${rect.left}px`
    root.style.top = `${rect.bottom + 4}px`
  }
  const trackCaret = () => {
    reposition()
    rafId = requestAnimationFrame(trackCaret)
  }

  return {
    onStart(next: SuggestionProps<MentionItem, MentionSelected>) {
      highlighted = 0
      props = next
      root = document.createElement('div')
      root.className = 'dl-option-popup dl-mention-popup'
      document.body.appendChild(root)
      document.addEventListener('mousedown', onDocMouseDown, true)
      renderItems()
      rafId = requestAnimationFrame(trackCaret)
    },
    onUpdate(next: SuggestionProps<MentionItem, MentionSelected>) {
      props = next
      highlighted = 0
      renderItems()
    },
    onKeyDown({ event, view }: SuggestionKeyDownProps) {
      if (!props) return false
      const count = props.items.length
      if (event.key === 'ArrowDown' && count > 0) {
        highlighted = (highlighted + 1) % count
        renderItems()
        return true
      }
      if (event.key === 'ArrowUp' && count > 0) {
        highlighted = (highlighted - 1 + count) % count
        renderItems()
        return true
      }
      if (event.key === 'Enter') {
        if (count > 0) {
          props.command({ id: props.items[highlighted]!.id })
        } else {
          // No match: the typed @query stays as plain text; close the popup
          // and swallow the Enter (no block split).
          exitSuggestion(view, mentionSuggestionPluginKey)
        }
        return true
      }
      if (event.key === 'Escape') {
        exitSuggestion(view, mentionSuggestionPluginKey)
        return true
      }
      return false
    },
    onExit() {
      cancelAnimationFrame(rafId)
      document.removeEventListener('mousedown', onDocMouseDown, true)
      root?.remove()
      root = null
      props = null
    },
  }
}

export const CharacterMentionSuggestion = Extension.create({
  name: 'characterMentionSuggestion',
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      Suggestion<MentionItem, MentionSelected>({
        pluginKey: mentionSuggestionPluginKey,
        editor,
        char: '@',
        // The default prefix gate (start-of-text/whitespace only) would block
        // legitimate CJK prefixes like `。@`; allow any prefix here and let
        // `allow` below reject email-like tokens instead.
        allowedPrefixes: null,
        allow: ({ state, range }) => {
          const $from = state.doc.resolve(range.from)
          if (!MENTION_BLOCK_TYPES.includes($from.parent.type.name)) return false
          const before = state.doc.textBetween(Math.max(0, range.from - 1), range.from)
          return !EMAIL_LOCAL_PART.test(before)
        },
        items: ({ query }) => {
          const dictionary = (
            editor.extensionStorage as unknown as Record<string, SessionBridge>
          ).scriptSessionBridge?.dictionary
          if (!dictionary) return []
          const q = query.trim().toLowerCase()
          return dictionary
            .getCharacters()
            .filter((character) => q === '' || character.name.toLowerCase().includes(q))
        },
        command: ({ editor: current, range, props: selected }) => {
          // Append a trailing space (unless one follows already) so the caret
          // lands in real text AFTER the tag: a collapsed cursor at the atom
          // boundary paints inside the tag's edge in Chromium, which reads as
          // "the name is still editable".
          const nextChar = current.state.doc.textBetween(range.to, range.to + 1, '\0', '\0')
          const addSpace = !/\s/.test(nextChar)
          current
            .chain()
            .focus()
            .insertContentAt(range, [
              { type: 'characterMention', attrs: { characterId: selected.id } },
              ...(addSpace ? [{ type: 'text', text: ' ' }] : []),
            ])
            .setTextSelection(range.from + (addSpace ? 2 : 1))
            .run()
        },
        render: () => createMentionRenderer(),
      }),
    ]
  },
})
