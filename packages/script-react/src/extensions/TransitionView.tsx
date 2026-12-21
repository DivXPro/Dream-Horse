import { useEffect, useRef, useState } from 'react'
import type { Editor, NodeViewProps } from '@tiptap/core'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import { TRANSITION_KINDS, renderTransitionText } from '@dreamloom/script-core'
import type { DramaSession, TransitionKind } from '@dreamloom/script-core'
import { useScriptComponents } from '../component-registry.js'
import { tDomain, tEditor, useScriptLanguage } from '../i18n/index.js'
import { OptionSelect } from './heading-editor/OptionSelect.js'
import { isInternalFocusTarget } from './heading-editor/popup-focus.js'
import { autoEditBlockKey, tagAutoEditBlock } from './auto-edit.js'
import { StructuredBlockCaret } from './structured-caret.js'
import { useStructuredTextSelection } from './structured-selection.js'
import { useEditorPickerOpen } from '../editor/picker-open.js'

/**
 * Movement (px) beyond which a press-release counts as a drag-selection, not
 * a click. Used by the label's click guard: a drag over the visible label must
 * not open the picker (that would collapse the fresh selection).
 */
const CLICK_DRAG_SLOP_PX = 4

/**
 * React node view for the transition block, mirroring the character-cue
 * pattern. A transition is structured: the `kind` attr is the source of truth
 * and the displayed text is the canonical English term
 * (`renderTransitionText` — transitions render English in every format by
 * convention), so the raw content always stays empty for a kind-ed block — it
 * remains in the layout transparently so the caret has a home for block-level
 * keys (Backspace deletes the block, Enter appends the next scene heading),
 * while text input is swallowed by the readonly guard in script-tab-cycle.
 * Blocks authored before `kind` existed (kind null + raw text) render and
 * edit as plain text, exactly like before; a kind-null empty block shows the
 * picker placeholder chip.
 */
export function TransitionView({ node, getPos, editor }: NodeViewProps) {
  useScriptLanguage()
  const { scriptSessionBridge } = editor.extensionStorage as unknown as {
    scriptSessionBridge?: { session?: DramaSession }
  }
  const primaryLanguage = scriptSessionBridge?.session?.primaryLanguage
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const overlayPressRef = useRef<{ x: number; y: number } | null>(null)
  const [editing, setEditing] = useState(false)
  useEditorPickerOpen(editor, editing)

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

  // A transition just created locally (Tab-cycled into one) is tagged for
  // auto-edit (see auto-edit.ts): open the kind picker immediately. Rapid
  // Tab-THROUGH cycling converts the block again before this effect flushes;
  // the tag then belongs to the next block type's view (same blockId) — leave
  // it for them instead of consuming it for a dying view.
  const blockId = node.attrs.blockId as string | null
  const autoEditPending =
    blockId !== null && autoEditBlockKey.getState(editor.state)?.blockId === blockId
  useEffect(() => {
    if (!autoEditPending || !editor.isEditable) return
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
  const label = kind ? renderTransitionText(kind) : ''
  // Legacy blocks (kind null + raw text) render as plain editable text, no
  // overlay. Kind-ed and blank blocks get the picker overlay.
  const showOverlay = kind !== null || legacyText === ''

  // Native drag selection over the rendered label (the raw content is
  // transparent/empty). Legacy plain-text transitions have no formatted layer
  // and keep the browser's own selection.
  useStructuredTextSelection(wrapperRef, showOverlay)

  /** Apply a picked kind: set the attr, drop any raw text (the display text
   *  is derived), and keep the caret inside the block for block-level keys. */
  const applyKind = (value: string) => {
    if (!editor.isEditable) return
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
    label: item.en,
    description: tDomain.transitionDesc(item.kind, primaryLanguage),
  }))

  /** Place the caret at the transition's end (block-level keys only; typing is
   *  handled by the picker). `editor.view.focus()` is synchronous — the
   *  `.focus()` command defers to the next animation frame and would swallow
   *  a keystroke typed immediately after the click. */
  const placeCaretAtEnd = () => {
    const pos = getPos()
    if (pos === undefined) return
    editor.view.focus()
    editor.commands.setTextSelection(pos + node.nodeSize - 1)
  }

  /** A press that dragged (text selection over the label) is not a click:
   *  opening the picker would collapse the fresh selection. */
  const wasDrag = (event: { clientX: number; clientY: number }): boolean => {
    const press = overlayPressRef.current
    overlayPressRef.current = null
    return (
      press !== null &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_DRAG_SLOP_PX
    )
  }

  return (
    <NodeViewWrapper
      as="p"
      ref={wrapperRef}
      className="dl-transition"
      data-block-type="transition"
      data-kind={kind ?? undefined}
      data-picker-open={editing ? '' : undefined}
    >
      <span
        className="dl-transition-area"
        onMouseDown={(event) => {
          // Record the press for the label's drag guard before the target
          // check: a drag may start on the label (picker suppressed) while a
          // plain click opens it.
          overlayPressRef.current = { x: event.clientX, y: event.clientY }
          if (
            event.target !== event.currentTarget &&
            !(event.target instanceof HTMLElement && event.target.classList.contains('dl-transition-formatted'))
          ) return
          event.preventDefault()
          placeCaretAtEnd()
        }}
      >
        <span className={showOverlay ? 'dl-structured-content' : undefined}>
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
          >
            {editing ? (
              <OptionSelectImpl
                options={options}
                value={kind ?? ''}
                ariaLabel={tEditor('transition.typeAria')}
                onChange={applyKind}
                onClose={() => setEditing(false)}
                placeholder={tEditor('transition.placeholder')}
              />
            ) : (
              // Span + role=button (not a real <button>): form controls never
              // start a native text-selection drag, and a mousedown
              // preventDefault would do the same. No tabIndex either, so a
              // drag can select the visible transition label.
              <span
                role={editor.isEditable ? 'button' : undefined}
                className={
                  label === ''
                    ? 'dl-heading-segment dl-heading-segment-placeholder'
                    : 'dl-heading-segment'
                }
                onClick={(event) => {
                  if (!editor.isEditable || wasDrag(event)) return
                  // Move the document selection into this block and reclaim
                  // DOM focus before the picker mounts (see the cue): a Tab
                  // from inside the open popup must cycle THIS block.
                  const pos = getPos()
                  editor.view.focus()
                  if (pos !== undefined) editor.commands.setTextSelection(pos + 1)
                  setEditing(true)
                }}
              >
                {label || tEditor('transition.placeholder')}
              </span>
            )}
            <StructuredBlockCaret />
            {/* Transitions are right-aligned, so the space "after the text"
                lives in the page margin, outside the block's content box.
                This absolutely positioned strip extends the caret hit area
                past the label without moving it (the same tail gesture as the
                scene heading). It never opens the picker. */}
            <span
              className="dl-transition-tail"
              onMouseDown={(event) => {
                event.preventDefault()
                event.stopPropagation()
                placeCaretAtEnd()
              }}
            />
          </span>
        )}
        </span>
      </span>
    </NodeViewWrapper>
  )
}
