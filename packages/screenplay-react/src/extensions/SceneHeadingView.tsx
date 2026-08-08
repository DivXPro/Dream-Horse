import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Editor, NodeViewProps } from '@tiptap/core'
import { NodeViewContent, NodeViewWrapper, useEditorState } from '@tiptap/react'
import type { Node as PMNode } from '@tiptap/pm/model'
import type {
  EntityDictionary,
  IntExt,
  LocationId,
  SceneId,
  SceneStatus,
  ScriptFormatConfig,
  WorkspaceSession,
} from '@dreamloom/screenplay-core'
import { deriveSceneNumber, renderSceneHeadingText } from '../editor/format.js'
import type { SceneRef } from '../editor/format.js'
import { SceneHeadingEditor } from './heading-editor/SceneHeadingEditor.js'

type SessionBridge = {
  session?: WorkspaceSession
  dictionary?: EntityDictionary
}

/**
 * Derive a scene's display number from the live document + format config. A
 * scene whose I/O and location are identical to the previous scene is a
 * continuous scene: with `skipIO` it takes no new number.
 */
function computeSceneNumber(
  editor: Editor,
  node: PMNode,
  getPos: () => number | undefined,
  config: ScriptFormatConfig,
): number | null {
  const pos = getPos()
  if (pos === undefined) return null
  const refs: SceneRef[] = []
  let current: SceneRef | null = null
  editor.state.doc.descendants((child, childPos) => {
    if (child.type.name === 'sceneHeading') {
      const ref: SceneRef = {
        intExt: child.attrs.intExt as IntExt,
        locationId: (child.attrs.locationId as LocationId | null) ?? null,
      }
      if (childPos < pos) refs.push(ref)
      else if (childPos === pos) current = ref
    }
    return true
  })
  if (!current) return null
  const previous = refs.length > 0 ? refs[refs.length - 1]! : null
  return deriveSceneNumber(previous, current, refs.length, config)
}

/**
 * React node view for the scene-heading block. The raw content always stays in
 * the layout (caret/input must work inside a blurred heading) with its text
 * transparent while blurred; the formatted overlay covers it when not editing.
 * When the caret is inside the heading and the editor (or a structured-editor
 * control within this node) has focus, the structured `SceneHeadingEditor`
 * replaces the formatted overlay.
 */
export function SceneHeadingView({ node, getPos, editor }: NodeViewProps) {
  const bridge = (editor.extensionStorage as Record<string, SessionBridge>)[
    'screenplaySessionBridge'
  ]
  const session = bridge?.session
  const dictionary = bridge?.dictionary

  const wrapperRef = useRef<HTMLDivElement | null>(null)

  // Focus drives editing mode: a click outside the editor leaves the PM
  // selection parked inside the heading, so the selection alone would keep the
  // heading in editing view while blurred. The structured editor's own inputs
  // blur the editor DOM, so a control focused within this node counts too.
  // `active` is true while the editor (or a control inside this node view) has
  // focus; a single flag avoids the race where the blur of the editor DOM
  // unmounts the editor before focusin into one of its inputs is observed.
  const [active, setActive] = useState(() => editor.isFocused)

  // These are driven by editor/DOM events outside React's render cycle, so
  // flush synchronously: `setTimeout(0)`-driven tests must not race against
  // React's async scheduling before asserting on the editing-mode DOM.
  useEffect(() => {
    const onFocus = () => flushSync(() => setActive(true))
    const onBlur = (props: { editor: Editor; event: FocusEvent | null }) => {
      // The PM editor blurs when the user clicks one of the structured
      // editor's native inputs; keep editing while the focus lands inside this
      // node view, and only drop out when it truly leaves.
      const related = props.event?.relatedTarget
      if (related instanceof Node && wrapperRef.current?.contains(related)) return
      flushSync(() => setActive(false))
    }
    editor.on('focus', onFocus)
    editor.on('blur', onBlur)
    return () => {
      editor.off('focus', onFocus)
      editor.off('blur', onBlur)
    }
  }, [editor])

  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const onFocusIn = () => flushSync(() => setActive(true))
    const onFocusOut = (event: FocusEvent) => {
      // Keep counting as focused while the focus stays inside this node view
      // (e.g. moving between the structured editor's inputs).
      if (event.relatedTarget instanceof Node && el.contains(event.relatedTarget)) return
      flushSync(() => setActive(false))
    }
    el.addEventListener('focusin', onFocusIn)
    el.addEventListener('focusout', onFocusOut)
    return () => {
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener('focusout', onFocusOut)
    }
  }, [])

  // The formatted text and scene number depend on session state (preferred
  // format, format config, scene status); re-render when the session changes.
  const [, setSessionTick] = useState(0)
  useEffect(() => {
    if (!session) return
    return session.subscribe(() => flushSync(() => setSessionTick((tick) => tick + 1)))
  }, [session])

  const selectionInside = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const pos = getPos()
      if (pos === undefined) return false
      const { from, to } = current.state.selection
      return from >= pos && to <= pos + node.nodeSize
    },
  })

  const editing = selectionInside && active

  const config = session?.getFormatConfig()
  const hidden = config ? config.minimal || !config.showSceneNumbers : false
  let numberText = ''
  if (config && !hidden) {
    const sceneId = node.attrs.sceneId as SceneId | null
    const live = sceneId ? session!.getScene(sceneId) : undefined
    const status = (live?.status ?? node.attrs.status) as SceneStatus
    if (status === 'omitted') {
      numberText = config.omittedText
    } else {
      const number = computeSceneNumber(editor, node, getPos, config)
      numberText =
        number === null ? '' : config.numberingStyle === 'asian' ? `第${number}场` : `${number}.`
    }
  }

  return (
    <NodeViewWrapper
      as="div"
      ref={wrapperRef}
      className="dl-scene-heading"
      data-block-type="scene-heading"
    >
      <span className="dl-scene-no" contentEditable={false} hidden={hidden}>
        {numberText}
      </span>
      <span className="dl-scene-heading-area">
        {editing && session && dictionary ? (
          <SceneHeadingEditor
            node={node}
            getPos={getPos}
            editor={editor}
            session={session}
            dictionary={dictionary}
          />
        ) : null}
        {/* The raw content must come first inside the area: a contentEditable
            child ahead of it would make Chromium park the caret on the block
            boundary (before the heading) when the editor is focused at the
            document start, silently dropping keystrokes. The formatted overlay
            is absolutely positioned, so this order does not affect rendering. */}
        <NodeViewContent<'span'>
          as="span"
          className="dl-scene-heading-content"
          style={{ color: editing ? '' : 'transparent' }}
        />
        <span
          className="dl-scene-heading-formatted"
          contentEditable={false}
          style={{ visibility: editing ? 'hidden' : 'visible' }}
        >
          {renderSceneHeadingText(node.textContent, session?.getPreferredFormat() ?? 'hollywood')}
        </span>
      </span>
    </NodeViewWrapper>
  )
}
