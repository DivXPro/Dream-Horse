import { useEffect, useState } from 'react'
import type { ComponentType } from 'react'
import type { Editor } from '@tiptap/core'
import { useScriptComponents } from '../component-registry.js'
import { SELECTION_CHANGE_EVENT } from '../extensions/selection-actions.js'
import type { SelectionChangeDetail } from '../extensions/selection-actions.js'
import { tEditor, useScriptLanguage } from '../i18n/index.js'

/** Viewport (client) rect of the selected text; the bar floats above it. */
export type SelectionRect = {
  left: number
  top: number
  width: number
  height: number
}

export type SelectionTone = 'restrained' | 'intense' | 'colloquial' | 'literary'

export type SelectionActionId =
  | 'polish'
  | 'tighten'
  | 'expand'
  | 'tone'
  | 'translate'
  | 'custom'

/**
 * What the user selected, in block coordinates. `blockId` / `blockType` /
 * `from` / `to` always describe the block the selection STARTS in: for a
 * selection running into later blocks (`crossBlock`), `from`/`to` cover only
 * that first block (so `to` runs to its text end) while `text` carries the
 * whole selected plain text, blocks joined with `\n`.
 *
 * Offsets are characters of the block's plain text — inline atoms (character /
 * prop mentions) take a document position but no character, the same
 * convention the diff decorations use (see `change-diff.ts`).
 */
export type SelectionSnapshot = {
  blockId: string
  blockType: string
  /** First selected character, offset into the starting block's plain text. */
  from: number
  /** One past the last selected character of that block. */
  to: number
  /** The selected plain text. */
  text: string
  rect: SelectionRect
  /** The selection covers the starting block's whole text (single block only). */
  wholeBlock: boolean
  /** The selection continues past the starting block into later blocks. */
  crossBlock: boolean
}

export type SelectionActionBarProps = {
  /** Current selection, or null when the editor has none worth acting on. */
  selection: SelectionSnapshot | null
  onAction: (action: SelectionActionId, tone?: SelectionTone) => void
  onClose: () => void
}

export type SelectionActionBarComponent = ComponentType<SelectionActionBarProps>

/** Quick actions in display order; each id is also its `selection.*` label key. */
const QUICK_ACTIONS: readonly SelectionActionId[] = [
  'polish',
  'tighten',
  'expand',
  'tone',
  'translate',
]

/** Tone presets in display order; each id is its `selection.tonePreset.*` key. */
const TONES: readonly SelectionTone[] = ['restrained', 'intense', 'colloquial', 'literary']

/**
 * Structured fields (scene heading, character cue, transition): their visible
 * text is formatted chrome over structured data, so replacing a fragment
 * verbatim would corrupt the field. They only get the conversational action.
 */
const STRUCTURED_BLOCK_TYPES = new Set(['sceneHeading', 'characterCue', 'transition'])

/** Gap between the selection and the bar above it, and the viewport margin. */
const BAR_OFFSET_PX = 44
const VIEWPORT_MARGIN_PX = 8

/**
 * The floating bar over a text selection. `selection` comes from
 * `readSelection` (published by the selection-actions extension); the bar
 * renders nothing for a missing or whitespace-only selection and never takes
 * focus from the editor.
 */
export function SelectionActionBar({ selection, onAction, onClose }: SelectionActionBarProps) {
  useScriptLanguage()
  const [toneOpen, setToneOpen] = useState(false)

  // Mod-J (Cmd-J on macOS) is the keyboard route to the custom action while
  // the bar is visible. Listened on the document: the bar never owns focus, so
  // the editor keeps receiving the key events.
  useEffect(() => {
    if (!selection) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'j') return
      event.preventDefault()
      onAction('custom')
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [selection, onAction])

  // The preset menu belongs to the current selection: picking a new range
  // closes it instead of leaving it hanging over unrelated text.
  useEffect(() => {
    setToneOpen(false)
  }, [selection?.blockId, selection?.from, selection?.to])

  if (!selection || selection.text.trim() === '') return null

  const quick = selection.crossBlock || STRUCTURED_BLOCK_TYPES.has(selection.blockType)
    ? []
    : QUICK_ACTIONS
  const top = Math.max(VIEWPORT_MARGIN_PX, selection.rect.top - BAR_OFFSET_PX)
  const left = Math.max(VIEWPORT_MARGIN_PX, selection.rect.left + selection.rect.width / 2)
  // Plain quick actions never carry a tone preset.
  const run = (action: SelectionActionId) => onAction(action, undefined)

  return (
    <div
      data-testid="dl-selection-bar"
      className="dl-selection-bar"
      style={{ position: 'fixed', top, left, transform: 'translateX(-50%)' }}
      onMouseDown={(event) => event.preventDefault()}
      role="toolbar"
      aria-label={tEditor('selection.barAria')}
    >
      {quick.map((action) =>
        action === 'tone' ? (
          <span key={action} className="dl-selection-tone-anchor">
            <button
              type="button"
              data-testid="dl-selection-action-tone"
              className="dl-selection-action"
              aria-haspopup="menu"
              aria-expanded={toneOpen}
              onClick={() => setToneOpen((open) => !open)}
            >
              {tEditor('selection.tone')}
            </button>
            {toneOpen ? (
              <span className="dl-selection-tone-menu" role="menu">
                {TONES.map((tone) => (
                  <button
                    key={tone}
                    type="button"
                    role="menuitem"
                    data-testid={`dl-selection-tone-${tone}`}
                    className="dl-selection-action"
                    onClick={() => {
                      setToneOpen(false)
                      onAction('tone', tone)
                    }}
                  >
                    {tEditor(`selection.tonePreset.${tone}`)}
                  </button>
                ))}
              </span>
            ) : null}
          </span>
        ) : (
          <button
            key={action}
            type="button"
            data-testid={`dl-selection-action-${action}`}
            className="dl-selection-action"
            onClick={() => run(action)}
          >
            {tEditor(`selection.${action}`)}
          </button>
        ),
      )}
      <button
        type="button"
        data-testid="dl-selection-action-custom"
        className="dl-selection-action dl-selection-action-custom"
        onClick={() => onAction('custom')}
      >
        {tEditor('selection.custom')}
      </button>
      <button
        type="button"
        data-testid="dl-selection-close"
        className="dl-selection-close"
        aria-label={tEditor('selection.close')}
        onClick={onClose}
      >
        ×
      </button>
    </div>
  )
}

/**
 * Mount point used by `ScriptEditor` (same mechanics as `FormatPanel`): the
 * selection-actions extension publishes snapshots as DOM events on the editor
 * element, this host keeps the latest one in state and renders the registered
 * bar — `selectionActions` from the component registry, the built-in bar
 * otherwise. Emitting an action closes the bar and hands focus back to the
 * editor; the action id / tone stop here (nothing in the package consumes the
 * rewrite request yet — the consumer owns that endpoint).
 */
export function SelectionActionBarHost({ editor }: { editor: Editor | null }) {
  const [selection, setSelection] = useState<SelectionSnapshot | null>(null)
  const Bar = useScriptComponents().selectionActions ?? SelectionActionBar

  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<SelectionChangeDetail>).detail
      setSelection(detail?.selection ?? null)
    }
    dom.addEventListener(SELECTION_CHANGE_EVENT, onChange)
    return () => dom.removeEventListener(SELECTION_CHANGE_EVENT, onChange)
  }, [editor])

  if (!editor || !editor.isEditable) return null
  const close = () => {
    setSelection(null)
    editor.view.dom.focus({ preventScroll: true })
  }
  return <Bar selection={selection} onAction={close} onClose={close} />
}
