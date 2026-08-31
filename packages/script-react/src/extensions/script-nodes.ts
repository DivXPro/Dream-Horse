import { mergeAttributes, Node } from '@tiptap/core'
import type { ViewMutationRecord } from '@tiptap/pm/view'
import { ReactNodeViewRenderer } from '@tiptap/react'
import type { EntityDictionary, WorkspaceSession } from '@dreamloom/script-core'
import { CharacterCueView } from './CharacterCueView.js'
import { SceneHeadingView } from './SceneHeadingView.js'
import { TransitionView } from './TransitionView.js'
import { CharacterMention } from './character-mention.js'

/**
 * `ignoreMutation` for the structured node views. The heading/cue views render
 * non-editable UI (segments, option editors) OUTSIDE the contentDOM. ProseMirror
 * still asks about DOM-selection records whose focus moved into those controls
 * (tiptap's default returns false for every `type: "selection"` record); when
 * the selection cannot be mapped into the doc, PM dispatches a spurious
 * selection transaction whose reconciliation REBUILDS the node views from the
 * changed position onward — instantly resetting their React editing state (a
 * freshly opened picker vanishes). Ignore every mutation that does not concern
 * the raw content; text editing inside the contentDOM keeps the default
 * handling.
 */
function ignoreNonContentMutation({ mutation }: { mutation: ViewMutationRecord }): boolean {
  const target = mutation.target
  const element = (
    target.nodeType === 3 ? target.parentElement : target
  ) as Element | null
  if (!(element instanceof Element)) return true
  // Attribute mutations on the contentDOM element itself: ignored, matching
  // tiptap's default.
  if (mutation.type === 'attributes' && element.hasAttribute('data-node-view-content-react')) {
    return true
  }
  // Anything inside the raw content (text edits, caret moves) is real input.
  if (element.closest('[data-node-view-content-react]')) return false
  return true
}

// The `text` node is required by ProseMirror for inline content.
export const ScriptText = Node.create({
  name: 'text',
  group: 'inline',
})

// Root document node. Its `nodeName` must match the Loro container's root
// (`script`) so the LoroSyncPlugin can rebuild the PM document.
export const ScriptDocument = Node.create({
  name: 'script',
  topNode: true,
  content: 'block+',
})

// Stable ID attributes are kept out of the default HTML attribute rendering
// (`rendered: false`) and instead emitted as `data-*` attributes so they
// survive an HTML round trip.

function defineSimpleBlock(name: string, dataType: string, tag: string) {
  return Node.create({
    name,
    group: 'block',
    content: 'inline*',
    addAttributes() {
      return { blockId: { default: null, rendered: false } }
    },
    parseHTML() {
      return [
        {
          tag: `${tag}[data-block-type="${dataType}"]`,
          getAttrs: (el: HTMLElement | string) => ({
            blockId: (el as HTMLElement).getAttribute('data-block-id'),
          }),
        },
      ]
    },
    renderHTML({ node, HTMLAttributes }) {
      return [
        tag,
        mergeAttributes(HTMLAttributes, {
          'data-block-type': dataType,
          'data-block-id': node.attrs.blockId ?? '',
        }),
        0,
      ]
    },
  })
}

export const SceneHeading = Node.create({
  name: 'sceneHeading',
  group: 'block',
  // Plain text only: inline atoms (character mentions) must never land in a
  // structured heading — they would corrupt the rebuilt heading text.
  content: 'text*',
  addAttributes() {
    return {
      blockId: { default: null, rendered: false },
      sceneId: { default: null, rendered: false },
      intExt: { default: 'INT', rendered: false },
      locationId: { default: null, rendered: false },
      timeOfDay: { default: '', rendered: false },
      status: { default: 'draft', rendered: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'h2[data-block-type="scene-heading"]',
        getAttrs: (el: HTMLElement | string) => ({
          blockId: (el as HTMLElement).getAttribute('data-block-id'),
          sceneId: (el as HTMLElement).getAttribute('data-scene-id'),
          intExt: (el as HTMLElement).getAttribute('data-int-ext'),
          locationId: (el as HTMLElement).getAttribute('data-location-id'),
          timeOfDay: (el as HTMLElement).getAttribute('data-time-of-day'),
          status: (el as HTMLElement).getAttribute('data-status'),
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'h2',
      mergeAttributes(HTMLAttributes, {
        'data-block-type': 'scene-heading',
        'data-block-id': node.attrs.blockId ?? '',
        'data-scene-id': node.attrs.sceneId ?? '',
        'data-int-ext': node.attrs.intExt ?? '',
        'data-location-id': node.attrs.locationId ?? '',
        'data-time-of-day': node.attrs.timeOfDay ?? '',
        'data-status': node.attrs.status ?? 'draft',
      }),
      0,
    ]
  },
  addNodeView() {
    const storage = this.editor.extensionStorage as unknown as Record<
      string,
      { session?: WorkspaceSession; dictionary?: EntityDictionary }
    >
    const session = storage.scriptSessionBridge?.session
    if (!session) return null
    return ReactNodeViewRenderer(SceneHeadingView, {
      ignoreMutation: ignoreNonContentMutation,
    })
  },
})

export const Action = defineSimpleBlock('action', 'action', 'p')

export const CharacterCue = Node.create({
  name: 'characterCue',
  group: 'block',
  // Plain text only, same as the scene heading: the cue name is structured
  // data, not a place for inline mentions.
  content: 'text*',
  addAttributes() {
    return {
      blockId: { default: null, rendered: false },
      characterId: { default: null, rendered: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-block-type="character-cue"]',
        getAttrs: (el: HTMLElement | string) => ({
          blockId: (el as HTMLElement).getAttribute('data-block-id'),
          characterId: (el as HTMLElement).getAttribute('data-character-id'),
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-block-type': 'character-cue',
        'data-block-id': node.attrs.blockId ?? '',
        'data-character-id': node.attrs.characterId ?? '',
      }),
      0,
    ]
  },
  addNodeView() {
    const storage = this.editor.extensionStorage as unknown as Record<
      string,
      { session?: WorkspaceSession; dictionary?: EntityDictionary }
    >
    const session = storage.scriptSessionBridge?.session
    if (!session) return null
    return ReactNodeViewRenderer(CharacterCueView, {
      ignoreMutation: ignoreNonContentMutation,
    })
  },
})

export const Parenthetical = defineSimpleBlock('parenthetical', 'parenthetical', 'p')
export const Dialogue = defineSimpleBlock('dialogue', 'dialogue', 'div')
export const Subtitle = defineSimpleBlock('subtitle', 'subtitle', 'p')

/**
 * Transition: text content only (legacy free text), `kind` is the structured
 * source of truth for blocks picked through the transition picker. See
 * TransitionView for the rendering/editing split.
 */
export const Transition = Node.create({
  name: 'transition',
  group: 'block',
  content: 'text*',
  addAttributes() {
    return {
      blockId: { default: null, rendered: false },
      kind: { default: null, rendered: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'p[data-block-type="transition"]',
        getAttrs: (el: HTMLElement | string) => ({
          blockId: (el as HTMLElement).getAttribute('data-block-id'),
          kind: (el as HTMLElement).getAttribute('data-kind') || null,
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'p',
      mergeAttributes(HTMLAttributes, {
        'data-block-type': 'transition',
        'data-block-id': node.attrs.blockId ?? '',
        ...(node.attrs.kind ? { 'data-kind': node.attrs.kind as string } : {}),
      }),
      0,
    ]
  },
  addNodeView() {
    const storage = this.editor.extensionStorage as unknown as Record<
      string,
      { session?: WorkspaceSession; dictionary?: EntityDictionary }
    >
    const session = storage.scriptSessionBridge?.session
    if (!session) return null
    return ReactNodeViewRenderer(TransitionView, {
      ignoreMutation: ignoreNonContentMutation,
    })
  },
})

export const Note = Node.create({
  name: 'note',
  group: 'block',
  content: 'inline*',
  addAttributes() {
    return {
      blockId: { default: null, rendered: false },
      visibility: { default: 'normal', rendered: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-block-type="note"]',
        getAttrs: (el: HTMLElement | string) => ({
          blockId: (el as HTMLElement).getAttribute('data-block-id'),
          visibility: (el as HTMLElement).getAttribute('data-visibility'),
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-block-type': 'note',
        'data-block-id': node.attrs.blockId ?? '',
        'data-visibility': node.attrs.visibility ?? 'normal',
      }),
      0,
    ]
  },
})

export const ScriptNodes = [
  ScriptText,
  ScriptDocument,
  SceneHeading,
  Action,
  CharacterCue,
  Parenthetical,
  Dialogue,
  Transition,
  Subtitle,
  Note,
  CharacterMention,
]
