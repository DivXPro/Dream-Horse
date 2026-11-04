import { mergeAttributes, Node as TiptapNode } from '@tiptap/core'
import { NodeViewWrapper } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ComponentType } from 'react'
import { createPortal } from 'react-dom'
import { useScriptComponents } from '../component-registry.js'
import { DefaultCharacterCard } from '../components/DefaultCharacterCard.js'
import { characterColorHex } from '@dreamloom/script-core'
import type { CharacterId, EntityDictionary } from '@dreamloom/script-core'
import { resolveCharacterName } from './character-name.js'

// The unified @ suggestion lives in entity-mention-suggestion.ts (characters
// and props share one trigger/query/keyboard flow). The names below stay as
// compatibility aliases for existing consumers (ShotDescriptionEditor).
export {
  EntityMentionSuggestion,
  EntityMentionSuggestion as CharacterMentionSuggestion,
  mentionSuggestionPluginKey,
} from './entity-mention-suggestion.js'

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
