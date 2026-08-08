import { mergeAttributes, Node } from '@tiptap/core'
import type { NodeViewRendererProps } from '@tiptap/core'
import { ReactNodeViewRenderer } from '@tiptap/react'
import type { EntityDictionary, WorkspaceSession } from '@dreamloom/screenplay-core'
import { SceneHeadingView } from './SceneHeadingView.js'

// The `text` node is required by ProseMirror for inline content.
export const ScreenplayText = Node.create({
  name: 'text',
  group: 'inline',
})

// Root document node. Its `nodeName` must match the Loro container's root
// (`screenplay`) so the LoroSyncPlugin can rebuild the PM document.
export const ScreenplayDocument = Node.create({
  name: 'screenplay',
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
  content: 'inline*',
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
    const storage = this.editor.extensionStorage as Record<
      string,
      { session?: WorkspaceSession; dictionary?: EntityDictionary }
    >
    const session = storage.screenplaySessionBridge?.session
    if (!session) return null
    return ReactNodeViewRenderer(SceneHeadingView)
  },
})

export const Action = defineSimpleBlock('action', 'action', 'p')

export const CharacterCue = Node.create({
  name: 'characterCue',
  group: 'block',
  content: 'inline*',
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
    const storage = this.editor.extensionStorage as Record<
      string,
      { session?: WorkspaceSession; dictionary?: EntityDictionary }
    >
    const session = storage.screenplaySessionBridge?.session
    if (!session) return null
    return (props: NodeViewRendererProps) => new CharacterCueNodeView(props, session)
  },
})

export const Parenthetical = defineSimpleBlock('parenthetical', 'parenthetical', 'p')
export const Dialogue = defineSimpleBlock('dialogue', 'dialogue', 'div')
export const Transition = defineSimpleBlock('transition', 'transition', 'p')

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

export const ScreenplayNodes = [
  ScreenplayText,
  ScreenplayDocument,
  SceneHeading,
  Action,
  CharacterCue,
  Parenthetical,
  Dialogue,
  Transition,
  Note,
]

export class CharacterCueNodeView {
  dom: HTMLDivElement
  contentDOM: HTMLSpanElement
  private colonSpan: HTMLSpanElement
  private readonly session: WorkspaceSession
  private unsubscribe: (() => void) | null = null

  constructor(props: NodeViewRendererProps, session: WorkspaceSession) {
    this.session = session
    this.dom = document.createElement('div')
    this.dom.className = 'dl-character-cue'
    this.dom.setAttribute('data-block-type', 'character-cue')
    this.contentDOM = document.createElement('span')
    this.contentDOM.className = 'dl-character-cue-content'
    this.colonSpan = document.createElement('span')
    this.colonSpan.className = 'dl-cue-colon'
    this.colonSpan.contentEditable = 'false'
    this.colonSpan.textContent = '：'
    this.dom.append(this.contentDOM, this.colonSpan)
    this.unsubscribe = session.subscribe(() => this.render())
    this.render()
  }

  update(): boolean {
    this.render()
    return true
  }

  destroy(): void {
    this.unsubscribe?.()
  }

  private render(): void {
    this.colonSpan.hidden = this.session.getPreferredFormat() !== 'asian'
  }
}
