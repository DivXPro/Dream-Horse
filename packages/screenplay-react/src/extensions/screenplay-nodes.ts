import { mergeAttributes, Node } from '@tiptap/core'
import type { Editor, NodeViewRendererProps } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type {
  EntityDictionary,
  IntExt,
  LocationId,
  SceneId,
  SceneStatus,
  WorkspaceSession,
} from '@dreamloom/screenplay-core'
import { deriveSceneNumber, renderSceneHeadingText } from '../editor/format.js'
import type { SceneRef } from '../editor/format.js'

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
    return (props: NodeViewRendererProps) => new SceneHeadingNodeView(props, session)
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

export class SceneHeadingNodeView {
  dom: HTMLDivElement
  contentDOM: HTMLSpanElement
  private numberSpan: HTMLSpanElement
  private formattedSpan: HTMLSpanElement
  private readonly session: WorkspaceSession
  private readonly editor: Editor
  private readonly getPos: () => number | undefined
  private node: PMNode
  private editing = false
  private unsubscribe: (() => void) | null = null
  private readonly handleSelectionUpdate = () => this.updateEditing()
  private readonly handleBlur = (): void => {
    // Editing mode is driven by the caret being inside the heading, but a
    // click outside the editor never moves the PM selection, so selectionUpdate
    // alone would leave the heading stuck in the raw/editing view. Drop out of
    // editing when the editor as a whole loses focus.
    if (!this.editing) return
    this.editing = false
    this.render(this.node)
  }

  constructor(props: NodeViewRendererProps, session: WorkspaceSession) {
    this.editor = props.editor
    this.getPos = props.getPos
    this.session = session
    this.node = props.node
    this.dom = document.createElement('div')
    this.dom.className = 'dl-scene-heading'
    this.dom.setAttribute('data-block-type', 'scene-heading')
    this.numberSpan = document.createElement('span')
    this.numberSpan.className = 'dl-scene-no'
    this.numberSpan.contentEditable = 'false'
    // The raw content must stay in the layout (never `display: none`) so the
    // browser can place a caret and accept input inside a blurred heading.
    // The formatted text is an overlay that covers it while not editing.
    this.contentDOM = document.createElement('span')
    this.contentDOM.className = 'dl-scene-heading-content'
    this.formattedSpan = document.createElement('span')
    this.formattedSpan.className = 'dl-scene-heading-formatted'
    this.formattedSpan.contentEditable = 'false'
    const area = document.createElement('span')
    area.className = 'dl-scene-heading-area'
    area.append(this.contentDOM, this.formattedSpan)
    this.dom.append(this.numberSpan, area)
    this.unsubscribe = session.subscribe(() => this.render(this.node))
    // Tiptap v3's `on` returns the editor itself, so keep the handler around
    // to remove it in destroy().
    props.editor.on('selectionUpdate', this.handleSelectionUpdate)
    // The Loro binding may rebuild NodeViews asynchronously (full-doc
    // replace transactions), so a fresh instance must re-derive its display
    // mode from the live selection instead of assuming `blurred`.
    this.editing = this.computeEditing()
    this.dom.addEventListener('focusin', this.handleFocusIn)
    props.editor.on('blur', this.handleBlur)
    this.render(props.node)
  }

  update(node: PMNode): boolean {
    this.node = node
    this.editing = this.computeEditing()
    this.render(node)
    return true
  }

  destroy(): void {
    this.unsubscribe?.()
    this.dom.removeEventListener('focusin', this.handleFocusIn)
    this.editor.off('selectionUpdate', this.handleSelectionUpdate)
    this.editor.off('blur', this.handleBlur)
  }

  // Clicking the formatted (blurred) display in a real browser may land the
  // caret outside the heading; force editing mode and move the caret inside
  // the raw content so typing lands in the heading.
  private readonly handleFocusIn = (): void => {
    const pos = this.getPos()
    if (pos === undefined) return
    if (pos >= this.editor.state.selection.from) {
      this.editor.commands.setTextSelection(pos + 1)
    }
    if (!this.editing) {
      this.editing = true
      this.render(this.node)
    }
    this.contentDOM.focus()
  }

  private computeEditing(): boolean {
    const pos = this.getPos()
    if (pos === undefined) return false
    // A click outside the editor leaves the PM selection parked inside the
    // heading, so the selection alone would keep the heading in editing view
    // even while blurred (and any NodeView rebuild would recompute it as
    // editing). Editing is only meaningful while the editor has focus.
    if (!this.editor.isFocused) return false
    const { from, to } = this.editor.state.selection
    return from >= pos && to <= pos + this.node.nodeSize
  }

  private updateEditing(): void {
    const editing = this.computeEditing()
    if (editing === this.editing) return
    this.editing = editing
    this.render(this.node)
  }

  private render(node: PMNode): void {
    this.formattedSpan.textContent = renderSceneHeadingText(
      node.textContent,
      this.session.getPreferredFormat(),
    )
    // The raw content is always editable and caret-placeable (Chromium ignores
    // input in `display:none`/`visibility:hidden` contenteditable children);
    // while blurred its text is transparent and the formatted overlay shows.
    this.formattedSpan.style.visibility = this.editing ? 'hidden' : 'visible'
    this.contentDOM.style.color = this.editing ? '' : 'transparent'
    const config = this.session.getFormatConfig()
    const hidden = config.minimal || !config.showSceneNumbers
    this.numberSpan.hidden = hidden
    if (hidden) return
    // The scene status lives in the session's Loro container; programmatic
    // local mutations (setSceneStatus) never round-trip back into the PM doc
    // (loro-prosemirror ignores local events), so read it live from the
    // session and fall back to the serialized attr.
    const sceneId = node.attrs.sceneId as SceneId | null
    const live = sceneId ? this.session.getScene(sceneId) : undefined
    const status = live?.status ?? (node.attrs.status as SceneStatus)
    if (status === 'omitted') {
      this.numberSpan.textContent = config.omittedText
      return
    }
    const number = this.computeSceneNumber()
    this.numberSpan.textContent =
      number === null ? '' : config.numberingStyle === 'asian' ? `第${number}场` : `${number}.`
  }

  private computeSceneNumber(): number | null {
    const config = this.session.getFormatConfig()
    const pos = this.getPos()
    if (pos === undefined) return null
    const refs: SceneRef[] = []
    let current: SceneRef | null = null
    this.editor.state.doc.descendants((node, nodePos) => {
      if (node.type.name === 'sceneHeading') {
        const ref: SceneRef = {
          intExt: node.attrs.intExt as IntExt,
          locationId: (node.attrs.locationId as LocationId | null) ?? null,
        }
        if (nodePos < pos) refs.push(ref)
        else if (nodePos === pos) current = ref
      }
      return true
    })
    if (!current) return null
    const previous = refs.length > 0 ? refs[refs.length - 1]! : null
    return deriveSceneNumber(previous, current, refs.length, config)
  }
}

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
