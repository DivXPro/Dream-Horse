import { useEffect, useRef, useState } from 'react'
import type { Editor, NodeViewProps } from '@tiptap/core'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import { TRANSITION_KINDS, renderTransitionText } from '@dreamloom/script-core'
import type { TransitionKind, WorkspaceSession } from '@dreamloom/script-core'
import { useScriptComponents } from '../component-registry.js'
import { OptionSelect } from './heading-editor/OptionSelect.js'
import { isInternalFocusTarget } from './heading-editor/popup-focus.js'
import { autoEditBlockKey, tagAutoEditBlock } from './auto-edit.js'

type SessionBridge = {
  session?: WorkspaceSession
}

/**
 * React node view for the transition block, mirroring the character-cue
 * pattern. A transition is structured: the `kind` attr is the source of truth
 * and the displayed text is derived per presentation format
 * (`renderTransitionText`), so the raw content always stays empty for a
 * kind-ed block — it remains in the layout transparently so the caret has a
 * home for block-level keys (Backspace deletes the block, Enter appends the
 * next scene heading), while text input is swallowed by the readonly guard in
 * script-tab-cycle. Blocks authored before `kind` existed (kind null + raw
 * text) render and edit as plain text, exactly like before; a kind-null empty
 * block shows the picker placeholder chip.
 */
export function TransitionView({ node, getPos, editor }: NodeViewProps) {
  const bridge = (editor.extensionStorage as Record<string, SessionBridge>)[
    'scriptSessionBridge'
  ]
  const session = bridge?.session

  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const [editing, setEditing] = useState(false)

  // Leaving the editor (or this node view) ends the editing session; focus
  // moving into an open option popup (portaled to document.body) counts as
  // internal (same lifecycle as the character cue).
  useEffect(() => {
    const onBlur = (props: { editor: Editor; event: FocusEvent | null }) => {
      if (
        wrapperRef.current &&
        isInternalFocusTarget(wrapperRef.current, props.event?.relatedTarget ?? null)
      )
        return
      setEditing(false)
    }
    editor.on('blur', onBlur)
    return () => {
      editor.off('blur', onBlur)
    }
  }, [editor])

  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const onFocusOut = (event: FocusEvent) => {
      if (isInternalFocusTarget(el, event.relatedTarget)) return
      setEditing(false)
    }
    el.addEventListener('focusout', onFocusOut)
    return () => {
      el.removeEventListener('focusout', onFocusOut)
    }
  }, [])

  // The display text depends on the preferred format; re-render when the
  // session changes (format switch included).
  const [, setSessionTick] = useState(0)
  useEffect(() => {
    if (!session) return
    return session.subscribe(() => setSessionTick((tick) => tick + 1))
  }, [session])
  const format = session?.getPreferredFormat() ?? 'hollywood'

  // A transition just created locally (Tab-cycled into one) is tagged for
  // auto-edit (see auto-edit.ts): open the kind picker immediately. Rapid
  // Tab-THROUGH cycling converts the block again before this effect flushes;
  // the tag then belongs to the next block type's view (same blockId) — leave
  // it for them instead of consuming it for a dying view.
  const blockId = node.attrs.blockId as string | null
  const autoEditPending =
    blockId !== null && autoEditBlockKey.getState(editor.state)?.blockId === blockId
  useEffect(() => {
    if (!autoEditPending) return
    let stillTransition = false
    editor.state.doc.descendants((current) => {
      if (current.attrs.blockId === blockId && current.type.name === 'transition') {
        stillTransition = true
      }
      return !stillTransition
    })
    if (!stillTransition) return
    editor.commands.command(({ tr }) => {
      tagAutoEditBlock(tr, null)
      return true
    })
    setEditing(true)
  }, [autoEditPending, editor, blockId])

  const kind = node.attrs.kind as TransitionKind | null
  const legacyText = node.textContent
  const OptionSelectImpl = useScriptComponents().pickers?.optionSelect ?? OptionSelect

  /** Apply a picked kind: set the attr, drop any raw text (the display text
   *  is derived), and keep the caret inside the block for block-level keys. */
  const applyKind = (value: string) => {
    const pos = typeof getPos === 'function' ? getPos() : undefined
    if (pos === undefined) return
    editor.commands.command(({ tr }) => {
      const current = tr.doc.nodeAt(pos)
      if (!current) return false
      tr.setNodeMarkup(pos, undefined, { ...current.attrs, kind: value })
      if (current.content.size > 0) {
        tr.delete(pos + 1, pos + current.nodeSize - 1)
      }
      tr.setSelection(TextSelection.create(tr.doc, pos + 1))
      return true
    })
  }

  const options = TRANSITION_KINDS.map((item) => ({
    value: item.kind,
    label: format === 'hollywood' ? item.en : item.zh,
    description: item.desc,
  }))
  const label = kind ? renderTransitionText(kind, format) : ''
  // Legacy blocks (kind null + raw text) render as plain editable text, no
  // overlay. Kind-ed and blank blocks get the picker overlay.
  const showOverlay = kind !== null || legacyText === ''

  return (
    <NodeViewWrapper
      as="p"
      ref={wrapperRef}
      className="dl-transition"
      data-block-type="transition"
      data-kind={kind ?? undefined}
    >
      <span className="dl-transition-area">
        {/* The raw content stays in the layout (the caret lives there); it is
            transparent while the overlay replaces the display. */}
        <NodeViewContent<'span'>
          as="span"
          className="dl-transition-content"
          style={showOverlay ? { color: 'transparent' } : undefined}
        />
        {showOverlay && (
          <span
            className="dl-transition-formatted"
            contentEditable={false}
            onMouseDown={(event) => {
              // Empty areas of the overlay place the caret at the end of the
              // raw text (same contract as the character cue).
              if (event.target !== event.currentTarget) return
              event.preventDefault()
              const pos = getPos()
              if (pos === undefined) return
              // `editor.view.focus()` is synchronous; the `.focus()` command
              // defers to the next animation frame, which would swallow a
              // keystroke typed immediately after the click.
              editor.view.focus()
              editor.commands.setTextSelection(pos + node.nodeSize - 1)
            }}
          >
            {editing ? (
              <OptionSelectImpl
                options={options}
                value={kind ?? ''}
                ariaLabel="转场类型"
                onChange={applyKind}
                onClose={() => setEditing(false)}
                placeholder="转场"
              />
            ) : (
              <button
                type="button"
                className={
                  label === ''
                    ? 'dl-heading-segment dl-heading-segment-placeholder'
                    : 'dl-heading-segment'
                }
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  // Move the document selection into this block (DOM focus
                  // stays with the picker): a Tab from inside the open popup
                  // must cycle THIS block.
                  const pos = getPos()
                  if (pos !== undefined) editor.commands.setTextSelection(pos + 1)
                  setEditing(true)
                }}
              >
                {label || '转场'}
              </button>
            )}
          </span>
        )}
      </span>
    </NodeViewWrapper>
  )
}
