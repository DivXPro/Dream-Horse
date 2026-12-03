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
  | 'sendToAgent'
  | 'rephrase'
  | 'tension'
  | 'visual'
  | 'sound'
  | 'tighten'
  | 'expand'
  | 'polish'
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

export type SelectionActionHandler = (
  selection: SelectionSnapshot,
  action: SelectionActionId,
  tone?: SelectionTone,
  instruction?: string,
) => void

/** Intents in the 改写 submenu; each id is also its `selection.*` label key. */
const REWRITE_INTENTS = ['rephrase', 'tension', 'visual', 'sound'] as const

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

const SEND_ICON_SVG =
  `<svg ${ICON_ATTRS}>` +
  '<path d="M12 19V5"/><path d="M5 12l7-7 7 7"/>' +
  '</svg>'

const MORE_ICON_SVG =
  `<svg ${ICON_ATTRS}>` +
  '<path d="M6 9l6 6 6-6"/>' +
  '</svg>'

const ACTION_ICONS = {
  sendToAgent:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.7 8.7 0 0 1-4-.9L3 20.5l1.5-4.6A8.4 8.4 0 1 1 21 11.5Z"/>' +
    '</svg>',
  rewrite:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>' +
    '<path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>' +
    '</svg>',
  expand:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M14 4h6v6"/><path d="M20 4l-7 7"/>' +
    '<path d="M10 20H4v-6"/><path d="M4 20l7-7"/>' +
    '</svg>',
  tighten:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M20 10h-6V4"/><path d="M14 10l6-6"/>' +
    '<path d="M4 14h6v6"/><path d="M10 14l-6 6"/>' +
    '</svg>',
  rephrase:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M4 7h9"/><path d="M8 4v3"/><path d="M5 7c.8 3.2 3 5.5 6 6.5"/>' +
    '<path d="M10 5c.7 4.1 3.4 7.1 7 8"/><path d="M14 17h6"/><path d="M17 14v3"/>' +
    '</svg>',
  tension:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M13 2 4.5 13H11l-1 9L19.5 10H13z"/>' +
    '</svg>',
  visual:
    `<svg ${ICON_ATTRS}>` +
    '<rect x="3" y="5" width="18" height="14" rx="2"/>' +
    '<circle cx="8.5" cy="10" r="1.5"/><path d="m21 15-5-5L5 19"/>' +
    '</svg>',
  sound:
    `<svg ${ICON_ATTRS}>` +
    '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15 9a4 4 0 0 1 0 6"/>' +
    '<path d="M18 6a8 8 0 0 1 0 12"/>' +
    '</svg>',
} as const

/** Focusable menu items in DOM order (the roving focus ring for keyboard use). */
function menuItems(root: HTMLElement | null): HTMLElement[] {
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>('[role="menuitem"]'))
}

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
  const [customOpen, setCustomOpen] = useState(false)
  const [customPrompt, setCustomPrompt] = useState('')
  // The snapshot carries viewport coordinates from the moment the selection
  // was published. Scrolling leaves it stale, so remember the last live
  // measurement and use it until the selection snapshot itself changes.
  const [trackedRect, setTrackedRect] = useState<{
    selectionKey: string
    rect: SelectionRect
  } | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLSpanElement | null>(null)
  const customInputRef = useRef<HTMLInputElement | null>(null)
  // Set when the menu was opened from the keyboard: the first/last item takes
  // focus once the menu is mounted. A pointer press leaves focus alone (the
  // bar never pulls focus out of the editor).
  const focusOnOpen = useRef<'first' | 'last' | null>(null)

  // Mod-J (Cmd-J on macOS) is the keyboard route to the custom action. It is
  // armed only while the bar is actually visible, and only for key events
  // raised inside the editor: the bar never owns focus, so a selection left
  // standing while the user types elsewhere (the AI composer) would otherwise
  // swallow that text field's own Cmd-J and pull focus back into the script.
  const shortcutArmed = visible && isActionableSelection(selection)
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
    setCustomOpen(false)
    setCustomPrompt('')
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
    if (customOpen) customInputRef.current?.focus()
  }, [customOpen])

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
    setCustomOpen(false)
    setCustomPrompt('')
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

  const rect = trackedRect?.selectionKey === selectionKey ? trackedRect.rect : selection.rect
  const top = Math.max(VIEWPORT_MARGIN_PX, rect.top - BAR_OFFSET_PX)
  const left = Math.max(VIEWPORT_MARGIN_PX, rect.left + rect.width / 2)

  const pick = (
    action: SelectionActionId,
    tone?: SelectionTone,
    instruction?: string,
  ) => {
    setMenuOpen(false)
    setCustomOpen(false)
    setCustomPrompt('')
    if (instruction) onAction(action, tone, instruction)
    else onAction(action, tone)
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
      style={{ position: 'fixed', top, left, transform: 'translateX(-50%)' }}
      onMouseDown={(event) => {
        // Buttons must not take focus away from the editor and collapse the
        // native selection. The custom prompt is the one control that must
        // be allowed to accept focus.
        if ((event.target as Element | null)?.closest('input')) return
        event.preventDefault()
      }}
      role="toolbar"
      aria-label={tEditor('selection.barAria')}
    >
      {customOpen ? (
        <form
          className="dl-selection-custom"
          data-testid="dl-selection-custom"
          onSubmit={(event) => {
            event.preventDefault()
            const instruction = customPrompt.trim()
            if (instruction) pick('custom', undefined, instruction)
          }}
        >
          <input
            ref={customInputRef}
            data-testid="dl-selection-custom-prompt"
            value={customPrompt}
            onChange={(event) => setCustomPrompt(event.target.value)}
            placeholder={tEditor('selection.customPlaceholder')}
            aria-label={tEditor('selection.customPromptAria')}
            autoComplete="off"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                editorElement?.focus({ preventScroll: true })
                setCustomOpen(false)
                setCustomPrompt('')
              }
              if (event.key === 'Enter' && event.nativeEvent.isComposing) {
                event.preventDefault()
              }
            }}
          />
          <button
            type="submit"
            data-testid="dl-selection-custom-submit"
            className="dl-selection-send"
            disabled={customPrompt.trim() === ''}
            aria-label={tEditor('selection.customSubmit')}
          >
            <span className="dl-selection-icon" dangerouslySetInnerHTML={{ __html: SEND_ICON_SVG }} />
          </button>
        </form>
      ) : (
        <>
          <button
            type="button"
            data-testid="dl-selection-action-sendToAgent"
            className="dl-selection-action dl-selection-action-primary"
            onClick={() => pick('sendToAgent')}
          >
            <span className="dl-selection-icon" dangerouslySetInnerHTML={{ __html: ACTION_ICONS.sendToAgent }} />
            {tEditor('selection.sendToAgent')}
          </button>
          <span className="dl-selection-divider" aria-hidden="true" />
          <span className="dl-selection-rewrite-anchor">
            <button
              ref={triggerRef}
              type="button"
              data-testid="dl-selection-action-rewrite"
              className="dl-selection-action"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              onKeyDown={onTriggerKeyDown}
            >
              <span className="dl-selection-icon" dangerouslySetInnerHTML={{ __html: ACTION_ICONS.rewrite }} />
              {tEditor('selection.rewrite')}
              <span className="dl-selection-more-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: MORE_ICON_SVG }} />
            </button>
            {menuOpen && (
              <span
                ref={menuRef}
                className="dl-selection-menu"
                data-testid="dl-selection-menu"
                role="menu"
                aria-label={tEditor('selection.rewriteAria')}
                onKeyDown={onMenuKeyDown}
              >
                {REWRITE_INTENTS.map((action) => (
                  <button
                    key={action}
                    type="button"
                    role="menuitem"
                    data-testid={`dl-selection-menu-${action}`}
                    className="dl-selection-action dl-selection-menu-item"
                    onClick={() => pick(action)}
                  >
                    <span className="dl-selection-icon" dangerouslySetInnerHTML={{ __html: ACTION_ICONS[action] }} />
                    {tEditor(`selection.${action}`)}
                  </button>
                ))}
                <span className="dl-selection-menu-separator" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  data-testid="dl-selection-menu-custom"
                  className="dl-selection-action dl-selection-menu-item"
                  onClick={() => {
                    setMenuOpen(false)
                    setCustomOpen(true)
                  }}
                >
                  <span className="dl-selection-icon" dangerouslySetInnerHTML={{ __html: AI_EDIT_ICON_SVG }} />
                  {tEditor('selection.custom')}
                </button>
              </span>
            )}
          </span>
          <span className="dl-selection-divider" aria-hidden="true" />
          {(['expand', 'tighten'] as const).map((action) => (
            <button
              key={action}
              type="button"
              data-testid={`dl-selection-action-${action}`}
              className="dl-selection-action"
              onClick={() => pick(action)}
            >
              <span className="dl-selection-icon" dangerouslySetInnerHTML={{ __html: ACTION_ICONS[action] }} />
              {tEditor(`selection.${action}`)}
            </button>
          ))}
        </>
      )}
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
export function SelectionActionBarHost({ editor, onSelectionAction }: {
  editor: Editor | null
  onSelectionAction?: SelectionActionHandler | undefined
}) {
  const [selection, setSelection] = useState<SelectionSnapshot | null>(null)
  const [barVisible, setBarVisible] = useState(false)
  const barHostRef = useRef<HTMLDivElement | null>(null)
  const registeredBar = useScriptComponents().selectionActions
  const Bar = onSelectionAction ? SelectionActionBar : registeredBar ?? SelectionActionBar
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
        onAction={(action, tone, instruction) => {
          close()
          if (selection) onSelectionAction?.(selection, action, tone, instruction)
        }}
        onClose={close}
        measureSelectionRect={measureRect}
        editorElement={editor.view.dom}
      />
    </div>
  )
}
