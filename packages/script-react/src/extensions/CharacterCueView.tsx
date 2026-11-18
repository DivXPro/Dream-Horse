import { useEffect, useRef, useState } from 'react'
import type { Editor, NodeViewProps } from '@tiptap/core'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react'
import type { CharacterId, EntityDictionary, DramaSession } from '@dreamloom/script-core'
import { CharacterCueEditor } from './heading-editor/CharacterCueEditor.js'
import { isInternalFocusTarget } from './heading-editor/popup-focus.js'
import { isContinuedCue } from './cue-continued.js'
import { autoEditBlockKey, tagAutoEditBlock } from './auto-edit.js'
import { resolveCharacterName } from './character-name.js'
import { StructuredBlockCaret } from './structured-caret.js'
import { useStructuredTextSelection } from './structured-selection.js'
import { useEditorPickerOpen } from '../editor/picker-open.js'
import { tEditor, useScriptLanguage } from '../i18n/index.js'

type SessionBridge = {
  session?: DramaSession
  dictionary?: EntityDictionary
}

/**
 * Movement (px) beyond which a press-release counts as a drag-selection, not
 * a click. Used by the overlay hit zones: a drag must not collapse the fresh
 * text selection into a caret.
 */
const CLICK_DRAG_SLOP_PX = 4

/**
 * React node view for the character-cue block, mirroring the scene-heading
 * pattern: the character name renders as a single segment with a placeholder
 * chip ("角色") while the cue is blank; clicking the segment swaps only that
 * segment for the dictionary picker (popup below); the asian colon is a
 * separate non-editable span shown for the asian format. The raw content
 * always stays in the layout (caret/input must work inside a blurred cue)
 * with its text transparent. Clicking an empty area of the overlay places a
 * caret at the end of the raw text, and Backspace (see script-tab-cycle)
 * deletes the block.
 */
export function CharacterCueView({ node, getPos, editor }: NodeViewProps) {
  useScriptLanguage()
  const bridge = (editor.extensionStorage as unknown as Record<string, SessionBridge>)[
    'scriptSessionBridge'
  ]
  const session = bridge?.session
  const dictionary = bridge?.dictionary

  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const overlayPressRef = useRef<{ x: number; y: number } | null>(null)
  const [editing, setEditing] = useState(false)
  useEditorPickerOpen(editor, editing)

  // Native drag selection over the rendered name (the raw text is
  // transparent). See structured-selection.
  useStructuredTextSelection(wrapperRef)

  // Leaving the editor (or this node view) ends the editing session; focus
  // moving into an open option popup (portaled to document.body) counts as
  // internal. Plain setState, matching the scene heading: flushSync from a
  // focusin/focusout lifecycle handler throws and aborts the pending render.
  useEffect(() => {
    const onBlur = (props: { editor: Editor; event: FocusEvent | null }) => {
      if (wrapperRef.current && isInternalFocusTarget(wrapperRef.current, props.event?.relatedTarget ?? null)) return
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

  // The asian colon depends on session state (preferred format); re-render when
  // the session changes.
  const [, setSessionTick] = useState(0)
  useEffect(() => {
    if (!session) return
    return session.subscribe(() => setSessionTick((tick) => tick + 1))
  }, [session])

  // The name is resolved from the dictionary by id, so a rename or deletion
  // must re-render this node view even though the node itself is unchanged.
  const [, setDictionaryTick] = useState(0)
  useEffect(() => {
    if (!dictionary) return
    return dictionary.subscribe(() => setDictionaryTick((tick) => tick + 1))
  }, [dictionary])

  // The CONT'D marker depends on the blocks AROUND this cue, so re-render on
  // every transaction — the node view alone only updates when its own node
  // changes.
  const [, setDocTick] = useState(0)
  useEffect(() => {
    const bump = () => setDocTick((tick) => tick + 1)
    editor.on('transaction', bump)
    return () => {
      editor.off('transaction', bump)
    }
  }, [editor])

  const asian = session?.getPreferredFormat() === 'asian'

  // A cue just created locally (Enter from a dialogue, Tab-cycled into one)
  // is tagged for auto-edit (see auto-edit.ts): open the character picker
  // immediately instead of waiting for a segment click.
  const blockId = node.attrs.blockId as string | null
  const autoEditPending =
    blockId !== null && autoEditBlockKey.getState(editor.state)?.blockId === blockId
  useEffect(() => {
    if (!autoEditPending) return
    editor.commands.command(({ tr }) => {
      tagAutoEditBlock(tr, null)
      return true
    })
    setEditing(true)
  }, [autoEditPending, editor])
  // A linked cue's name is owned by the dictionary (the sole source of truth):
  // never fall back to the stored raw text, or a rename/deletion would keep
  // showing the old name. An unlinked cue still shows its raw text.
  const characterId = node.attrs.characterId as CharacterId | null
  const name = characterId
    ? resolveCharacterName(dictionary, characterId)
    : node.textContent
  const pos = typeof getPos === 'function' ? getPos() : undefined
  const continued = pos !== undefined && isContinuedCue(editor.state.doc, pos)

  return (
    <NodeViewWrapper
      as="div"
      ref={wrapperRef}
      className="dl-character-cue"
      data-block-type="character-cue"
      data-picker-open={editing ? '' : undefined}
    >
      <span
        className="dl-cue-area"
        onMouseDownCapture={(event) => {
          // Record every press in the cue (capture), including the empty
          // sides: a drag may start beside the name and release over the
          // formatted text, and the click handler needs the start point to
          // tell a selection from a caret-placing click. Portaled picker
          // presses are not cue presses (see onClick).
          if (!event.currentTarget.contains(event.target as Node)) return
          overlayPressRef.current = { x: event.clientX, y: event.clientY }
        }}
        onClick={(event) => {
          // The character picker is portaled to <body>; its option clicks
          // bubble through the React tree to this handler even though they
          // are not DOM descendants. Skip them (see the scene heading).
          if (!event.currentTarget.contains(event.target as Node)) return
          // The name segment opens the picker; every other click on the cue
          // line — the empty side, the wrapper's blank area under a wrapped
          // name, or the colon — places the caret at the cue's end.
          const target = event.target as HTMLElement | null
          if (target?.closest?.('button, [role="button"], input, textarea, select, [data-picker-open]')) return
          const press = overlayPressRef.current
          overlayPressRef.current = null
          if (
            press &&
            Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_DRAG_SLOP_PX
          ) {
            return
          }
          const pos = getPos()
          if (pos === undefined) return
          editor.view.focus()
          editor.commands.setTextSelection(pos + node.nodeSize - 1)
        }}
      >
        <span className="dl-structured-content">
        {/* The raw content must come first inside the area and stay in the
            layout: the browser places the DOM selection there (see the scene
            heading). Its text is transparent; the visible caret is drawn by
            the formatted layer (see StructuredBlockCaret). */}
        <NodeViewContent<'span'>
          as="span"
          className="dl-character-cue-content"
          style={{ color: 'transparent' }}
        />
        {/*
          Caret placement: unlike the scene heading there is no inline tail
          hit zone — in the centered (hollywood) cue an inline 3rem tail would
          be centered together with the segment, shifting the rendered name
          off the transparent raw text (where the selection lives). Instead
          the outer click area takes clicks in its empty areas and places the
          caret at the cue end — typing appends, and Backspace (see
          script-tab-cycle) deletes the block. Caret placement is gated on the
          press being a click (no drag), so the block stays mouse-selectable;
          a drag releasing here keeps the selection.
        */}
        <span className="dl-cue-formatted" contentEditable={false}>
          {editing && dictionary ? (
            <CharacterCueEditor
              node={node}
              getPos={getPos}
              editor={editor}
              dictionary={dictionary}
              defaultOpen
              onClose={() => setEditing(false)}
            />
          ) : (
            // Span + role=button (not a real <button>): form controls never
            // start a native text-selection drag, which would make the
            // rendered name unselectable. No tabIndex for the same reason.
            <span
              role="button"
              className={
                name === ''
                  ? 'dl-heading-segment dl-heading-segment-placeholder'
                  : 'dl-heading-segment'
              }
              onClick={(event) => {
                // A read-only editor (the history preview's `lease={null}`, diff
                // mode) shows the name as chrome only: the picker writes the
                // cue and may upsert a character into the real dictionary.
                if (!editor.isEditable) return
                // A press that dragged (text selection) is not a click: keep
                // the fresh selection instead of opening the picker.
                const press = overlayPressRef.current
                overlayPressRef.current = null
                if (
                  press &&
                  Math.hypot(event.clientX - press.x, event.clientY - press.y) >
                    CLICK_DRAG_SLOP_PX
                ) {
                  return
                }
                // Move the document selection into this cue (DOM focus stays
                // with the picker): a Tab from inside the open popup must
                // cycle THIS block, not wherever the caret happened to be.
                // Focus is reclaimed synchronously before the segment is
                // swapped for the editor control.
                const pos = getPos()
                editor.view.focus()
                if (pos !== undefined) editor.commands.setTextSelection(pos + 1)
                setEditing(true)
              }}
            >
              {name || tEditor('cue.fallback')}
              {/* CONT'D / （续）: same character speaking again above with only
                  a speech run in between (see cue-continued.ts). Absolutely
                  positioned out of flow in hollywood (see styles.css), so it
                  never widens the segment — the name must stay centered over
                  the transparent raw text that holds the caret. pointer-events
                  are off, so the marker never becomes editable text. */}
              {continued && (
                <span className="dl-cue-contd">{asian ? '（续）' : "(CONT'D)"}</span>
              )}
            </span>
          )}
          <span className="dl-cue-colon" hidden={!asian}>
            ：
          </span>
          <StructuredBlockCaret />
        </span>
        </span>
      </span>
    </NodeViewWrapper>
  )
}
