import { useCallback, useEffect, useRef, useState } from 'react'
import type { ComponentType, KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Editor } from '@tiptap/core'
import { useScriptComponents } from '../component-registry.js'
import {
  SELECTION_CHANGE_EVENT,
  measureSelectionRect,
} from '../extensions/selection-actions.js'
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
 * `from < to` always holds: the starting block is always one the selection
 * actually covers characters of (a start sitting on a block boundary resolves
 * forward into the block holding the first selected character). `blockId` is
 * therefore always a real replacement target.
 *
 * Offsets are characters of the block's plain text — inline atoms (character /
 * prop mentions) take a document position but no character, the same
 * convention the diff decorations use (see `change-diff.ts`).
 */
/** One covered block and the character range selected inside it. */
export type SelectionAnchor = { blockId: string; from: number; to: number }

export type SelectionSnapshot = {
  blockId: string
  blockType: string
  /** First selected character, offset into the starting block's plain text. */
  from: number
  /** One past the last selected character of that block; always > `from`. */
  to: number
  /** The selected plain text; never leads with a block separator. */
  text: string
  rect: SelectionRect
  /** The selection covers the starting block's whole text (single block only). */
  wholeBlock: boolean
  /** The selection continues past the starting block into later blocks. */
  crossBlock: boolean
  /**
   * Every block the selection touches, in document order, capped at 8
   * (the server schema's limit). `anchors[0]` repeats `blockId`/`from`/`to`,
   * so single-block consumers can ignore this field.
   */
  anchors: SelectionAnchor[]
}

export type SelectionActionBarProps = {
  /** Current selection, or null when the editor has none worth acting on. */
  selection: SelectionSnapshot | null
  /**
   * Whether the bar may render. The host hides it when focus moves to another
   * control (the agent composer) without discarding the selection snapshot, so
   * consumers can keep using that selection downstream.
   */
  visible?: boolean
  /**
   * `instruction` is set when the user submitted the inline edit prompt. An
   * instruction-less `custom` action still opens the consumer's larger
   * composer (Cmd-J / structured selections).
   */
  onAction: (action: SelectionActionId, tone?: SelectionTone, instruction?: string) => void
  onClose: () => void
  /**
   * Re-measures the live selection in viewport coordinates. The bar calls it
   * while the page scrolls or the viewport resizes, so it keeps tracking the
   * text instead of staying where the selection used to be.
   */
  measureSelectionRect?: () => SelectionRect | null
  /**
   * The editor's DOM node. `Mod-J` only fires for key events raised inside it,
   * so the same chord typed in another control keeps its own meaning. Omitted:
   * any key event anywhere counts (the default for a bar rendered standalone).
   */
  editorElement?: HTMLElement | null
}

export type SelectionActionBarComponent = ComponentType<SelectionActionBarProps>

/** Rewrite actions in display order; each id is also its `selection.*` label key. */
type RewriteActionId = Exclude<SelectionActionId, 'tone' | 'custom'>
const PRIMARY_REWRITE_ACTIONS: readonly RewriteActionId[] = ['polish', 'tighten']
const MORE_REWRITE_ACTIONS: readonly RewriteActionId[] = ['expand', 'translate']

/** Tone presets in display order; each id is its `selection.tonePreset.*` key. */
const TONES: readonly SelectionTone[] = ['restrained', 'intense', 'colloquial', 'literary']

/**
 * Inline markup for the bar's icons. The package ships no icon library, so
 * chrome glyphs are plain SVG strings (same pattern as the drag handle and the
 * @-mention popup): 1.6px strokes on `currentColor`, 14px box.
 */
const ICON_ATTRS =
  'width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"'

const AI_EDIT_ICON_SVG =
  `<svg ${ICON_ATTRS}>` +
  '<path d="M12 20h9"/>' +
  '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>' +
  '</svg>'

const MORE_ICON_SVG =
  `<svg ${ICON_ATTRS}>` +
  '<path d="M6 9l6 6 6-6"/>' +
  '</svg>'

const SEND_ICON_SVG =
  `<svg ${ICON_ATTRS}>` +
  '<path d="M12 19V5"/><path d="M5 12l7-7 7 7"/>' +
  '</svg>'

const REWRITE_ACTION_ICONS: Record<RewriteActionId, string> = {
  polish:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>' +
    '</svg>',
  tighten:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M20 10h-6V4"/><path d="M14 10l6-6"/>' +
    '<path d="M4 14h6v6"/><path d="M10 14l-6 6"/>' +
    '</svg>',
  expand:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M14 4h6v6"/><path d="M20 4l-7 7"/>' +
    '<path d="M10 20H4v-6"/><path d="M4 20l7-7"/>' +
    '</svg>',
  translate:
    `<svg ${ICON_ATTRS}>` +
    '<circle cx="12" cy="12" r="8"/><path d="M4 12h16"/>' +
    '<path d="M12 4c2.2 2.2 3.4 5 3.4 8S14.2 17.8 12 20c-2.2-2.2-3.4-5-3.4-8S9.8 6.2 12 4z"/>' +
    '</svg>',
}

/** Focusable menu items in DOM order (the roving focus ring for keyboard use). */
function menuItems(root: HTMLElement | null): HTMLElement[] {
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>('[role="menuitem"]'))
}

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
 * Whether the bar shows anything at all, and therefore whether its shortcut is
 * armed: ProseMirror also reports whitespace-only ranges, which offer nothing
 * to act on.
 */
function isActionableSelection(selection: SelectionSnapshot | null): selection is SelectionSnapshot {
  return selection !== null && selection.text.trim() !== ''
}

function sameRect(a: SelectionRect, b: SelectionRect): boolean {
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height
}

/**
 * The floating bar over a text selection. `selection` comes from
 * `readSelection` (published by the selection-actions extension); the bar
 * renders nothing for a missing or whitespace-only selection and never takes
 * focus from the editor.
 */
export function SelectionActionBar({
  selection,
  visible = true,
  onAction,
  measureSelectionRect,
  editorElement,
}: SelectionActionBarProps) {
  useScriptLanguage()
  const [menuOpen, setMenuOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  // The snapshot carries viewport coordinates from the moment the selection
  // was published. Scrolling leaves it stale, so remember the last live
  // measurement and use it until the selection snapshot itself changes.
  const [trackedRect, setTrackedRect] = useState<{
    selectionKey: string
    rect: SelectionRect
  } | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLSpanElement | null>(null)
  // Set when the menu was opened from the keyboard: the first/last item takes
  // focus once the menu is mounted. A pointer press leaves focus alone (the
  // bar never pulls focus out of the editor).
  const focusOnOpen = useRef<'first' | 'last' | null>(null)

  // Mod-J (Cmd-J on macOS) is the keyboard route to the custom action. It is
  // armed only while the bar is actually visible, and only for key events
  // raised inside the editor: the bar never owns focus, so a selection left
  // standing while the user types elsewhere (the AI composer) would otherwise
  // swallow that text field's own Cmd-J and pull focus back into the script.
  const shortcutArmed = isActionableSelection(selection)
  useEffect(() => {
    if (!shortcutArmed) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'j') return
      const target = event.target
      if (editorElement && !(target instanceof Node && editorElement.contains(target))) return
      event.preventDefault()
      onAction('custom')
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [shortcutArmed, editorElement, onAction])

  // The rewrite menu belongs to the current selection: picking a new range
  // closes it instead of leaving it hanging over unrelated text.
  useEffect(() => {
    setMenuOpen(false)
    setPrompt('')
  }, [selection?.blockId, selection?.from, selection?.to])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [menuOpen])

  useEffect(() => {
    if (!menuOpen) return
    const wanted = focusOnOpen.current
    if (!wanted) return
    focusOnOpen.current = null
    const items = menuItems(menuRef.current)
    const item = wanted === 'last' ? items[items.length - 1] : items[0]
    item?.focus()
  }, [menuOpen])

  useEffect(() => {
    if (visible) return
    setMenuOpen(false)
    setPrompt('')
  }, [visible])

  const selectionKey = isActionableSelection(selection)
    ? [
        selection.blockId,
        selection.from,
        selection.to,
        selection.rect.left,
        selection.rect.top,
        selection.rect.width,
        selection.rect.height,
      ].join(':')
    : ''

  useEffect(() => {
    if (!measureSelectionRect || !selectionKey) return
    const update = () => {
      const rect = measureSelectionRect()
      if (!rect) return
      setTrackedRect((current) =>
        current?.selectionKey === selectionKey && sameRect(current.rect, rect)
          ? current
          : { selectionKey, rect },
      )
    }
    // Capture catches scrolls from the window and from nested scroll panes.
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [measureSelectionRect, selectionKey])

  if (!visible || !isActionableSelection(selection)) return null

  // Cross-block and structured selections cannot be rewritten verbatim; they
  // fall back to the conversational action only (not a disabled trigger).
  const rewriteOffered =
    !selection.crossBlock && !STRUCTURED_BLOCK_TYPES.has(selection.blockType)
  const rect = trackedRect?.selectionKey === selectionKey ? trackedRect.rect : selection.rect
  const top = Math.max(VIEWPORT_MARGIN_PX, rect.top - BAR_OFFSET_PX)
  const left = Math.max(VIEWPORT_MARGIN_PX, rect.left + rect.width / 2)

  const hasPrompt = prompt.trim() !== ''

  const pick = (
    action: SelectionActionId,
    tone?: SelectionTone,
    instruction?: string,
  ) => {
    setMenuOpen(false)
    if (instruction) onAction(action, tone, instruction)
    else onAction(action, tone)
  }

  const submitPrompt = () => {
    const instruction = prompt.trim()
    if (!instruction) return
    pick('custom', undefined, instruction)
  }

  const openMenu = (focus: 'first' | 'last') => {
    if (menuOpen) {
      const items = menuItems(menuRef.current)
      const item = focus === 'last' ? items[items.length - 1] : items[0]
      item?.focus()
      return
    }
    focusOnOpen.current = focus
    setMenuOpen(true)
  }

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      openMenu(event.key === 'ArrowUp' ? 'last' : 'first')
      return
    }
    if (event.key === 'Escape' && menuOpen) {
      event.preventDefault()
      setMenuOpen(false)
    }
  }

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      // Only the menu closes: the selection bar (and the selection) stay put.
      event.stopPropagation()
      setMenuOpen(false)
      triggerRef.current?.focus()
      return
    }
    if (event.key === 'Tab') {
      setMenuOpen(false)
      return
    }
    const isMove =
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp' ||
      event.key === 'Home' ||
      event.key === 'End'
    if (!isMove) return
    const items = menuItems(menuRef.current)
    if (items.length === 0) return
    event.preventDefault()
    const index = items.indexOf(document.activeElement as HTMLElement)
    let next: number
    if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = items.length - 1
    else if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length
    else next = index <= 0 ? items.length - 1 : index - 1
    items[next]?.focus()
  }

  return (
    <div
      data-testid="dl-selection-bar"
      className="dl-selection-bar"
      data-has-prompt={hasPrompt || undefined}
      style={{ position: 'fixed', top, left, transform: 'translateX(-50%)' }}
      onMouseDown={(event) => {
        // Buttons must not take focus away from the editor and collapse the
        // native selection. The inline prompt is the one control that must be
        // allowed to accept focus.
        if ((event.target as Element | null)?.closest('input')) return
        event.preventDefault()
      }}
      role="toolbar"
      aria-label={tEditor('selection.barAria')}
    >
      <form
        className="dl-selection-prompt"
        onSubmit={(event) => {
          event.preventDefault()
          submitPrompt()
        }}
      >
        <input
          data-testid="dl-selection-prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && menuOpen) {
              event.preventDefault()
              setMenuOpen(false)
              return
            }
            // IME composition owns Enter: committing a Chinese/Japanese
            // candidate must not send a half-typed instruction.
            if (event.key === 'Enter' && event.nativeEvent.isComposing) {
              event.preventDefault()
            }
          }}
          placeholder={tEditor('selection.promptPlaceholder')}
          aria-label={tEditor('selection.promptAria')}
          autoComplete="off"
        />
        {hasPrompt ? (
          <button
            type="submit"
            data-testid="dl-selection-send"
            className="dl-selection-send"
            aria-label={tEditor('selection.send')}
          >
            <span className="dl-selection-icon" dangerouslySetInnerHTML={{ __html: SEND_ICON_SVG }} />
          </button>
        ) : null}
      </form>
      {rewriteOffered && !hasPrompt ? (
        <>
          <span className="dl-selection-divider" aria-hidden="true" />
          {PRIMARY_REWRITE_ACTIONS.map((action) => (
            <button
              key={action}
              type="button"
              data-testid={`dl-selection-action-${action}`}
              className="dl-selection-action dl-selection-action-primary"
              onClick={() => pick(action)}
            >
              <span
                className="dl-selection-icon"
                dangerouslySetInnerHTML={{ __html: REWRITE_ACTION_ICONS[action] }}
              />
              {tEditor(`selection.${action}`)}
            </button>
          ))}
          <span className="dl-selection-divider" aria-hidden="true" />
        </>
      ) : null}
      {rewriteOffered && !hasPrompt ? (
        <span className="dl-selection-rewrite-anchor">
          <button
            ref={triggerRef}
            type="button"
            data-testid="dl-selection-action-more"
            className="dl-selection-action dl-selection-action-more"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={tEditor('selection.more')}
            onClick={() => setMenuOpen((open) => !open)}
            onKeyDown={onTriggerKeyDown}
          >
            <span className="dl-selection-more-icon" aria-hidden="true">
              <span dangerouslySetInnerHTML={{ __html: MORE_ICON_SVG }} />
            </span>
          </button>
          {menuOpen ? (
            <span
              ref={menuRef}
              className="dl-selection-menu"
              data-testid="dl-selection-menu"
              role="menu"
              aria-label={tEditor('selection.rewriteAria')}
              onKeyDown={onMenuKeyDown}
            >
              {MORE_REWRITE_ACTIONS.map((action) => (
                <button
                  key={action}
                  type="button"
                  role="menuitem"
                  data-testid={`dl-selection-menu-${action}`}
                  className="dl-selection-action dl-selection-menu-item"
                  onClick={() => pick(action)}
                >
                  <span
                    className="dl-selection-icon"
                    dangerouslySetInnerHTML={{ __html: REWRITE_ACTION_ICONS[action] }}
                  />
                  {tEditor(`selection.${action}`)}
                </button>
              ))}
              <span className="dl-selection-menu-separator" role="separator" />
              <span
                className="dl-selection-menu-group"
                role="group"
                aria-label={tEditor('selection.toneGroup')}
              >
                {TONES.map((tone) => (
                  <button
                    key={tone}
                    type="button"
                    role="menuitem"
                    data-testid={`dl-selection-menu-${tone}`}
                    className="dl-selection-action dl-selection-menu-item dl-selection-menu-item-tone"
                    onClick={() => pick('tone', tone)}
                  >
                    {tEditor(`selection.tonePreset.${tone}`)}
                  </button>
                ))}
              </span>
              <span className="dl-selection-menu-separator" role="separator" />
              <button
                type="button"
                role="menuitem"
                data-testid="dl-selection-menu-custom"
                className="dl-selection-action dl-selection-menu-item"
                onClick={() => {
                  setMenuOpen(false)
                  onAction('custom')
                }}
              >
                <span
                  className="dl-selection-icon"
                  dangerouslySetInnerHTML={{ __html: AI_EDIT_ICON_SVG }}
                />
                {tEditor('selection.custom')}
              </button>
            </span>
          ) : null}
        </span>
      ) : null}
      {!rewriteOffered ? (
        <>
          <span className="dl-selection-divider" aria-hidden="true" />
          <button
            type="button"
            data-testid="dl-selection-action-custom"
            className="dl-selection-action dl-selection-action-custom"
            onClick={() => onAction('custom')}
          >
            <span
              className="dl-selection-icon"
              dangerouslySetInnerHTML={{ __html: AI_EDIT_ICON_SVG }}
            />
            {tEditor('selection.custom')}
          </button>
        </>
      ) : null}
    </div>
  )
}

/**
 * Mount point used by `ScriptEditor` (same mechanics as `FormatPanel`): the
 * selection-actions extension publishes snapshots as DOM events on the editor
 * element, this host keeps the latest one in state and renders the registered
 * bar — `selectionActions` from the component registry, the built-in bar
 * otherwise. Emitting an action closes the bar and leaves focus where it is
 * (the editor keeps it when the caret was there, another control keeps it
 * otherwise); the action id / tone stop here (nothing in the package consumes
 * the rewrite request yet — the consumer owns that endpoint).
 */
export function SelectionActionBarHost({ editor }: { editor: Editor | null }) {
  const [selection, setSelection] = useState<SelectionSnapshot | null>(null)
  const [barVisible, setBarVisible] = useState(false)
  const barHostRef = useRef<HTMLDivElement | null>(null)
  const Bar = useScriptComponents().selectionActions ?? SelectionActionBar
  const measureRect = useCallback(
    () => (editor ? measureSelectionRect(editor.view) : null),
    [editor],
  )

  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<SelectionChangeDetail>).detail
      const next = detail?.selection ?? null
      setSelection(next)
      if (!next) {
        setBarVisible(false)
        return
      }
      const active = document.activeElement
      setBarVisible(
        !(active instanceof HTMLElement) ||
          active === document.body ||
          dom.contains(active) ||
          barHostRef.current?.contains(active) === true,
      )
    }
    dom.addEventListener(SELECTION_CHANGE_EVENT, onChange)
    return () => dom.removeEventListener(SELECTION_CHANGE_EVENT, onChange)
  }, [editor])

  // Moving focus into the agent composer hides the floating bar but keeps the
  // selection snapshot and its faded highlight. Returning to the editor (or
  // the bar's own prompt/menu) brings the bar back.
  useEffect(() => {
    if (!editor) return
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      const inEditor = editor.view.dom.contains(target)
      const inBar = barHostRef.current?.contains(target) === true
      setBarVisible(inEditor || inBar)
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [editor])

  if (!editor || !editor.isEditable) return null
  const close = () => {
    setSelection(null)
    setBarVisible(false)
    // Keep focus where it already is: an action taken while another control
    // owns focus (a shortcut typed in the AI composer, or a press on the bar
    // from there) must not yank focus back into the script.
    if (editor.isFocused) editor.view.dom.focus({ preventScroll: true })
  }
  return (
    <div ref={barHostRef} hidden={!barVisible}>
      <Bar
        selection={selection}
        visible={barVisible}
        onAction={close}
        onClose={close}
        measureSelectionRect={measureRect}
        editorElement={editor.view.dom}
      />
    </div>
  )
}
