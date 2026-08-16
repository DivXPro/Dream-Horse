import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Editor, NodeViewProps } from '@tiptap/core'
import { NodeViewContent, NodeViewWrapper, useEditorState } from '@tiptap/react'
import type { EntityDictionary, WorkspaceSession } from '@dreamloom/screenplay-core'
import { CharacterCueEditor } from './heading-editor/CharacterCueEditor.js'
import { isInternalFocusTarget } from './heading-editor/popup-focus.js'

type SessionBridge = {
  session?: WorkspaceSession
  dictionary?: EntityDictionary
}

/**
 * React node view for the character-cue block. Unlike the scene heading, a cue's
 * raw text is already its display text (no field reordering), so the raw content
 * stays in the layout and visible while blurred; the asian colon is a separate
 * non-editable span that appears only for the asian format. When the caret is
 * inside the cue and the editor (or a structured-editor control within this
 * node) has focus, the structured `CharacterCueEditor` replaces the display.
 */
export function CharacterCueView({ node, getPos, editor }: NodeViewProps) {
  const bridge = (editor.extensionStorage as Record<string, SessionBridge>)[
    'screenplaySessionBridge'
  ]
  const session = bridge?.session
  const dictionary = bridge?.dictionary

  const wrapperRef = useRef<HTMLDivElement | null>(null)

  // Focus drives editing mode: a click outside the editor leaves the PM
  // selection parked inside the cue, so the selection alone would keep the cue
  // in editing view while blurred. The structured editor's own inputs blur the
  // editor DOM, so a control focused within this node counts too. `active` is
  // true while the editor (or a control inside this node view) has focus; a
  // single flag avoids the race where the blur of the editor DOM unmounts the
  // editor before focusin into one of its inputs is observed.
  const [active, setActive] = useState(() => editor.isFocused)

  // These are driven by editor/DOM events outside React's render cycle, so
  // flush synchronously: `setTimeout(0)`-driven tests must not race against
  // React's async scheduling before asserting on the editing-mode DOM.
  useEffect(() => {
    const onFocus = () => flushSync(() => setActive(true))
    const onBlur = (props: { editor: Editor; event: FocusEvent | null }) => {
      // The PM editor blurs when the user clicks one of the structured
      // editor's native inputs; keep editing while the focus lands inside this
      // node view (or inside an open option popup, which portals to
      // document.body), and only drop out when it truly leaves.
      if (wrapperRef.current && isInternalFocusTarget(wrapperRef.current, props.event?.relatedTarget ?? null)) return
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
      // (e.g. moving between the structured editor's inputs, or into an open
      // option popup portaled to document.body).
      if (isInternalFocusTarget(el, event.relatedTarget)) return
      flushSync(() => setActive(false))
    }
    el.addEventListener('focusin', onFocusIn)
    el.addEventListener('focusout', onFocusOut)
    return () => {
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener('focusout', onFocusOut)
    }
  }, [])

  // The asian colon depends on session state (preferred format); re-render when
  // the session changes.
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
  const asian = session?.getPreferredFormat() === 'asian'

  return (
    <NodeViewWrapper
      as="div"
      ref={wrapperRef}
      className="dl-character-cue"
      data-block-type="character-cue"
    >
      {editing && session && dictionary ? (
        <CharacterCueEditor node={node} getPos={getPos} editor={editor} dictionary={dictionary} />
      ) : null}
      {/* The raw content must stay in the layout (never display:none) so the
          browser can place a caret inside a blurred cue; while the structured
          editor replaces the display its text is made transparent. */}
      <NodeViewContent<'span'>
        as="span"
        className="dl-character-cue-content"
        style={{ color: editing ? 'transparent' : '' }}
      />
      <span className="dl-cue-colon" contentEditable={false} hidden={!asian || editing}>
        ：
      </span>
    </NodeViewWrapper>
  )
}
