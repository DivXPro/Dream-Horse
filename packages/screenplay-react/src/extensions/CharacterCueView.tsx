import { useEffect, useRef, useState } from 'react'
import type { Editor, NodeViewProps } from '@tiptap/core'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react'
import type { CharacterId, EntityDictionary, WorkspaceSession } from '@dreamloom/screenplay-core'
import { CharacterCueEditor } from './heading-editor/CharacterCueEditor.js'
import { isInternalFocusTarget } from './heading-editor/popup-focus.js'

type SessionBridge = {
  session?: WorkspaceSession
  dictionary?: EntityDictionary
}

/**
 * React node view for the character-cue block, mirroring the scene-heading
 * pattern: the character name renders as a single segment with a placeholder
 * chip ("角色") while the cue is blank; clicking the segment swaps only that
 * segment for the dictionary picker (popup below); the asian colon is a
 * separate non-editable span shown for the asian format. The raw content
 * always stays in the layout (caret/input must work inside a blurred cue)
 * with its text transparent. Clicking an empty area of the overlay places a
 * caret at the end of the raw text, and Backspace (see screenplay-tab-cycle)
 * deletes the block.
 */
export function CharacterCueView({ node, getPos, editor }: NodeViewProps) {
  const bridge = (editor.extensionStorage as Record<string, SessionBridge>)[
    'screenplaySessionBridge'
  ]
  const session = bridge?.session
  const dictionary = bridge?.dictionary

  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const [editing, setEditing] = useState(false)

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

  const asian = session?.getPreferredFormat() === 'asian'
  // The raw cue text IS the character name; only when it is empty fall back
  // to the dictionary entry the attr points at.
  const characterId = node.attrs.characterId as CharacterId | null
  const name =
    node.textContent ||
    (characterId && dictionary ? (dictionary.getCharacter(characterId)?.name ?? '') : '')

  return (
    <NodeViewWrapper
      as="div"
      ref={wrapperRef}
      className="dl-character-cue"
      data-block-type="character-cue"
    >
      <span className="dl-cue-area">
        {/* The raw content must come first inside the area and stay in the
            layout: the browser places the caret there (see the scene
            heading). Its text is transparent, so the caret color is set in
            CSS explicitly. */}
        <NodeViewContent<'span'>
          as="span"
          className="dl-character-cue-content"
          style={{ color: 'transparent' }}
        />
        {/*
          Caret placement: unlike the scene heading there is no inline tail
          hit zone — in the centered (hollywood) cue an inline 3rem tail would
          be centered together with the segment, shifting the rendered name
          off the transparent raw text (where the caret lives). Instead the
          overlay itself takes clicks in its empty areas and places the caret
          at the end of the raw cue text — typing appends, and Backspace
          (see screenplay-tab-cycle) deletes the block.
        */}
        <span
          className="dl-cue-formatted"
          contentEditable={false}
          onMouseDown={(event) => {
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
            <button
              type="button"
              className={
                name === ''
                  ? 'dl-heading-segment dl-heading-segment-placeholder'
                  : 'dl-heading-segment'
              }
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setEditing(true)}
            >
              {name || '角色'}
            </button>
          )}
          <span className="dl-cue-colon" hidden={!asian}>
            ：
          </span>
        </span>
      </span>
    </NodeViewWrapper>
  )
}
