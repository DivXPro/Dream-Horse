import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor, NodeViewProps } from '@tiptap/core'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Menu } from '@base-ui/react/menu'
import type {
  EntityDictionary,
  IntExt,
  LocationId,
  SceneId,
  ScriptFormatConfig,
  DramaSession,
} from '@dreamloom/script-core'
import { setSceneOmitted } from '@dreamloom/script-core'
import { deriveSceneNumber, parseHeadingFields, shortIntExt } from '../editor/format.js'
import type { SceneRef } from '../editor/format.js'
import { applySceneHeadingFields } from './heading-editor/apply-fields.js'
import type { HeadingLocationRef } from './heading-editor/apply-fields.js'
import {
  intExtLabelKey,
  intExtOptions,
  presetTimeOfDayFor,
  timeOfDayLabel,
  timeOfDayOptions,
} from './heading-editor/constants.js'
import { OptionSelect } from './heading-editor/OptionSelect.js'
import { EntityCombobox } from './heading-editor/EntityCombobox.js'
import type { EntityRef } from './heading-editor/EntityCombobox.js'
import { useScriptComponents } from '../component-registry.js'
import { tEditor, useScriptLanguage } from '../i18n/index.js'
import { isInternalFocusTarget } from './heading-editor/popup-focus.js'
import { autoEditBlockKey, tagAutoEditBlock } from './auto-edit.js'
import { StructuredBlockCaret } from './structured-caret.js'
import { useEditorPickerOpen } from '../editor/picker-open.js'
import { useStructuredTextSelection } from './structured-selection.js'

type SessionBridge = {
  session?: DramaSession
  dictionary?: EntityDictionary
}

type HeadingField = 'intExt' | 'location' | 'timeOfDay'

/**
 * Movement (px) beyond which a press-release counts as a drag-selection, not
 * a click. Used by the overlay hit zones: a drag must not collapse the fresh
 * text selection into a caret.
 */
const CLICK_DRAG_SLOP_PX = 4

/**
 * Derive a scene's display number from the live document + format config. A
 * scene whose I/O and location are identical to the previous scene is a
 * continuous scene: with `skipIO` it takes no new number. The current scene is
 * matched by node identity (blockId), never by position: a node view's
 * `getPos()` can lag behind after a structural change (e.g. a drag-move),
 * which would blank the number.
 */
function computeSceneNumber(
  editor: Editor,
  node: PMNode,
  config: ScriptFormatConfig,
): number | null {
  const refs: SceneRef[] = []
  let current: SceneRef | null = null
  editor.state.doc.descendants((child) => {
    if (current) return false
    if (child.type.name === 'sceneHeading') {
      const ref: SceneRef = {
        intExt: child.attrs.intExt as IntExt,
        locationId: (child.attrs.locationId as LocationId | null) ?? null,
      }
      if (
        child === node ||
        (node.attrs.blockId !== null && child.attrs.blockId === node.attrs.blockId)
      ) {
        current = ref
      } else {
        refs.push(ref)
      }
    }
    return true
  })
  if (!current) return null
  const previous = refs.length > 0 ? refs[refs.length - 1]! : null
  return deriveSceneNumber(previous, current, refs.length, config)
}

/**
 * Resolve the three heading fields from a node. Structured attrs win when
 * present; empty attrs fall back to parsing the rendered text so an unparsed
 * heading still opens fully populated. The location text prefers the raw
 * heading text (so editing does not jump position) and only falls back to the
 * dictionary name when the text cannot be parsed.
 */
function resolveFields(node: PMNode, dictionary?: EntityDictionary) {
  const parsed = parseHeadingFields(node.textContent)
  const attrsIntExt = node.attrs.intExt as IntExt | null
  const intExt: IntExt =
    attrsIntExt === 'EXT' ||
    attrsIntExt === 'INT_EXT' ||
    attrsIntExt === 'EXT_INT' ||
    attrsIntExt === 'INT'
      ? attrsIntExt
      : parsed?.intExt ?? 'INT'
  const timeOfDay: string = node.attrs.timeOfDay || parsed?.timeOfDay || ''
  const locationId = node.attrs.locationId as LocationId | null
  const locationText =
    parsed?.location ??
    (locationId && dictionary ? (dictionary.getLocation(locationId)?.name ?? '') : '')
  return { intExt, intExtLabel: shortIntExt(intExt), timeOfDay, locationId, locationText }
}

/**
 * React node view for the scene-heading block. The heading renders as three
 * independently editable segments (I/O marker, location, time of day) with
 * static separators. Clicking a segment swaps only that segment for its editor
 * control; the others stay as read-only text, so editing one field never flips
 * the others into editing state. The raw content always stays in the layout
 * (caret/input must work inside a blurred heading) with its text transparent.
 */
export function SceneHeadingView({ node, getPos, editor }: NodeViewProps) {
  useScriptLanguage()
  const bridge = (editor.extensionStorage as unknown as Record<string, SessionBridge>)[
    'scriptSessionBridge'
  ]
  const session = bridge?.session
  const dictionary = bridge?.dictionary

  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const overlayPressRef = useRef<{ x: number; y: number } | null>(null)
  const [editingField, setEditingField] = useState<HeadingField | null>(null)
  useEditorPickerOpen(editor, editingField !== null)

  // Native drag selection over the rendered heading (scene heading text is a
  // formatted overlay; the raw text is transparent). See structured-selection.
  useStructuredTextSelection(wrapperRef)

  // Auto-open sequence for a freshly created heading (see auto-edit.ts): the
  // visually-first field's picker opens on mount. An applied value advances
  // to the next field; Tab skips the current field without applying it; the
  // last field's pick saves the heading and appends an empty action below,
  // while the last field's Tab converts the heading in place to action. A
  // dismiss (Esc / outside press) cancels the whole sequence with no new
  // block. `null` marks a manual single-field edit — never an empty queue.
  const autoQueueRef = useRef<HeadingField[] | null>(null)
  const appliedRef = useRef(false)
  const closeHandledRef = useRef(false)
  // Per-field-session token: every time a field's picker mounts (initial
  // open, each advance, a manual open) the generation increments, and the
  // onClose/onTab handed to that picker capture it. A duplicate or delayed
  // report from a PREVIOUS field's picker then mismatches and is ignored —
  // otherwise it would cancel the field the flow just advanced to.
  const fieldGenRef = useRef(0)

  // Focus drives editing: leaving the editor (or this node view) ends the
  // currently edited segment. Focus moving within the node view (e.g. from a
  // select into the location input) keeps editing alive. Plain setState — no
  // flushSync: calling flushSync from a focusin/focusout lifecycle handler
  // throws ("flushSync was called from inside a lifecycle method") and aborts
  // the pending editing-mode render.
  const [active, setActive] = useState(() => editor.isFocused)

  useEffect(() => {
    const onFocus = () => setActive(true)
    const onBlur = (props: { editor: Editor; event: FocusEvent | null }) => {
      if (wrapperRef.current && isInternalFocusTarget(wrapperRef.current, props.event?.relatedTarget ?? null)) return
      setActive(false)
      setEditingField(null)
      autoQueueRef.current = null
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
    const onFocusIn = () => setActive(true)
    const onFocusOut = (event: FocusEvent) => {
      if (isInternalFocusTarget(el, event.relatedTarget)) return
      setActive(false)
      setEditingField(null)
      autoQueueRef.current = null
    }
    el.addEventListener('focusin', onFocusIn)
    el.addEventListener('focusout', onFocusOut)
    return () => {
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener('focusout', onFocusOut)
    }
  }, [])

  // A heading just created locally (Enter from a transition, Tab-cycled into
  // one) is tagged for auto-edit: consume the tag and open the first field.
  const blockId = node.attrs.blockId as string | null
  const autoEditPending =
    blockId !== null && autoEditBlockKey.getState(editor.state)?.blockId === blockId
  useEffect(() => {
    if (!autoEditPending) return
    editor.commands.command(({ tr }) => {
      tagAutoEditBlock(tr, null)
      return true
    })
    const order: HeadingField[] =
      (session?.getPreferredFormat() ?? 'hollywood') === 'hollywood'
        ? ['intExt', 'location', 'timeOfDay']
        : ['location', 'timeOfDay', 'intExt']
    autoQueueRef.current = order.slice(1)
    appliedRef.current = false
    closeHandledRef.current = false
    fieldGenRef.current += 1
    setActive(true)
    setEditingField(order[0]!)
  }, [autoEditPending, editor, session])

  const selectionIsInCurrentHeading = (requireEmpty: boolean) => {
    const pos = getPos()
    if (pos === undefined) return false
    const currentNode = editor.state.doc.nodeAt(pos)
    const { selection } = editor.state
    return (
      currentNode?.type.name === 'sceneHeading' &&
      (!requireEmpty || selection.empty) &&
      selection.$from.depth >= 1 &&
      selection.$from.before(1) === pos &&
      selection.$from.node(1) === currentNode
    )
  }

  /** Advance the continuous sequence to its next field, or — when the last
   *  field was reached — save the heading and append an empty action below
   *  (`insertNextBlock`). Returns false for manual edits (the queue is
   *  `null`) or when the selection is no longer an empty caret in this heading.
   *  An empty queue means the current field
   *  IS the last one; it is consumed either way. */
  const advanceContinuousField = () => {
    const remaining = autoQueueRef.current
    if (remaining === null) return false
    autoQueueRef.current = null
    appliedRef.current = false
    if (remaining.length > 0) {
      closeHandledRef.current = false
      fieldGenRef.current += 1
      setEditingField(remaining[0]!)
      autoQueueRef.current = remaining.slice(1)
      return true
    }
    closeHandledRef.current = true
    setEditingField(null)
    if (!selectionIsInCurrentHeading(true)) return false
    return editor.commands.insertNextBlock()
  }

  /** A field's picker closed: an applied value advances the sequence; any
   *  other close (Esc / outside press, a manual edit, or the sequence's end)
   *  just exits — no new block. `gen` is the closing picker's field-session
   *  token: a report from a previous field (fired after an advance) is
   *  stale and must not end the field the flow just opened. */
  const handleFieldClose = (gen: number) => {
    if (gen !== fieldGenRef.current) return
    if (closeHandledRef.current) return
    closeHandledRef.current = true
    if (appliedRef.current) {
      // Capture the manual/continuous distinction BEFORE advancing: a failed
      // final insertion clears the queue, so reading it afterwards would
      // mistake the continuous flow's failure for a manual commit and
      // collapse the user's selection into a caret at the heading end.
      const manual = autoQueueRef.current === null
      if (advanceContinuousField()) return
      // The continuous sequence ended: either the last pick inserted the new
      // action block and the command moved the caret into it, or the command
      // was rejected (selection left exactly as it was). Only a manual commit
      // restores the caret here.
      autoQueueRef.current = null
      appliedRef.current = false
      setEditingField(null)
      if (manual) placeCaretAtEnd()
      return
    }
    autoQueueRef.current = null
    setEditingField(null)
  }

  /** Tab is a skip: leave the current value, highlighted option, and any
   *  location draft untouched, and advance without applying. On the last
   *  field it converts the current heading in place to action
   *  (`cycleBlockType` — nothing to save, no new block). Middle fields must
   *  not commit; only the last field's Tab converts. Same session-token
   *  guard as handleFieldClose. */
  const handleFieldTab = (gen: number) => {
    if (gen !== fieldGenRef.current) return
    const remaining = autoQueueRef.current
    if (remaining === null) return
    closeHandledRef.current = true
    if (remaining.length === 0) {
      autoQueueRef.current = null
      appliedRef.current = false
      setEditingField(null)
      if (selectionIsInCurrentHeading(false)) editor.commands.cycleBlockType()
      return
    }
    advanceContinuousField()
  }

  /** Move the document selection (NOT the DOM focus — the picker popup keeps
   *  it) into this block, so commands that read the selection — Tab cycling
   *  from inside the popup, for one — act on the block being edited. */
  const placeCaretInside = () => {
    const pos = getPos()
    if (pos !== undefined) editor.commands.setTextSelection(pos + 1)
  }

  /** Restore the caret to the end of this heading after a manual commit —
   *  the sequence paths (continuous advance, new block below, in-place
   *  conversion) own the caret themselves. */
  const placeCaretAtEnd = () => {
    const pos = getPos()
    if (pos === undefined) return
    const currentNode = editor.state.doc.nodeAt(pos)
    if (!currentNode) return
    // `editor.view.focus()` is synchronous; the `.focus()` command defers to
    // the next animation frame, which would swallow a keystroke typed
    // immediately after a click or a picker closing.
    editor.view.focus()
    editor.commands.setTextSelection(pos + currentNode.nodeSize - 1)
  }

  /** Manual segment click: plain single-field edit, no auto sequence. */
  const openField = (field: HeadingField) => {
    // A read-only editor (the history preview's `lease={null}`, diff mode)
    // renders the segments as chrome only: ProseMirror's own read-only flag
    // never reaches these node views, so every write path checks it here.
    if (!editor.isEditable) return
    autoQueueRef.current = null
    appliedRef.current = false
    closeHandledRef.current = false
    fieldGenRef.current += 1
    // Reclaim DOM focus BEFORE the segment button is swapped for its editor
    // control: since the button is mousedown-focusable now (its preventDefault
    // was dropped so the overlay's text stays mouse-selectable), letting it
    // die focused would drop focus to <body> and trip the focusout handler,
    // instantly clearing the editing state it is about to set. The focusout
    // this call fires is batched away by the setEditingField below.
    editor.view.focus()
    placeCaretInside()
    setEditingField(field)
  }

  /** Segment/tail click entry: a press that dragged (text selection) is not
   *  a click — the fresh selection must survive; otherwise the gesture opens
   *  the field editor (segment) or places the caret (tail). */
  const wasDrag = (event: { clientX: number; clientY: number }): boolean => {
    const press = overlayPressRef.current
    overlayPressRef.current = null
    return (
      press !== null &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_DRAG_SLOP_PX
    )
  }

  // Re-render when the session changes (preferred format, format config, scene
  // status) so the formatted text and scene number stay current.
  const [, setSessionTick] = useState(0)
  useEffect(() => {
    if (!session) return
    return session.subscribe(() => setSessionTick((tick) => tick + 1))
  }, [session])

  const fields = useMemo(() => resolveFields(node, dictionary), [node, dictionary])

  // Registered pickers (registerScriptComponents) override the built-ins.
  const pickers = useScriptComponents().pickers
  const OptionSelectImpl = pickers?.optionSelect ?? OptionSelect
  const EntityComboboxImpl = pickers?.entityCombobox ?? EntityCombobox

  const apply = (patch: Partial<Pick<HeadingField, never>> & {
    intExt?: IntExt
    location?: HeadingLocationRef
    timeOfDay?: string
  }) => {
    // Same read-only guard as `openField`: a picker mounted by an earlier
    // editable render (or by the continuous sequence) must not write attrs,
    // the heading text, or a fresh dictionary location after all.
    if (!editor.isEditable) return
    const pos = getPos()
    if (pos === undefined || !dictionary) return
    const intExt = patch.intExt ?? fields.intExt
    const timeOfDay = patch.timeOfDay ?? fields.timeOfDay
    let location: HeadingLocationRef
    if (patch.location) {
      location = patch.location
    } else if (fields.locationId) {
      location = { id: fields.locationId, name: fields.locationText }
    } else {
      location = { name: fields.locationText }
    }
    // No location guard: I/O and time-of-day choices must apply even before a
    // location is chosen — `applySceneHeadingFields` keeps `locationId` null
    // for an empty location name.
    applySceneHeadingFields(editor, pos, { intExt, location, timeOfDay }, dictionary)
  }

  const handleLocationChange = (value: EntityRef | null) => {
    if (value === null) return // the heading must always have a location
    appliedRef.current = true
    if ('id' in value) {
      // Selecting an existing dictionary entry: use its name (the user chose
      // it); other field edits keep the raw heading text untouched.
      const entry = dictionary?.getLocation(value.id as LocationId)
      if (!entry) return
      apply({ location: { id: entry.id as LocationId, name: entry.name } })
    } else {
      apply({ location: { name: value.name } })
    }
  }

  const config = session?.getFormatConfig()
  const hidden = config ? config.minimal || !config.showSceneNumbers : false
  const sceneId = node.attrs.sceneId as SceneId | null
  const live = sceneId ? session?.getScene(sceneId) : undefined
  const omitted = live?.omitted ?? Boolean(node.attrs.omitted)
  let numberText = ''
  if (config && !hidden) {
    if (omitted) {
      numberText = config.omittedText
    } else {
      const number = computeSceneNumber(editor, node, config)
      numberText =
        number === null ? '' : config.numberingStyle === 'asian' ? `第${number}场` : `${number}.`
    }
  }

  // 场号菜单:仅 OMITTED 开关。取消省略即恢复正常场号。
  const [numberMenuOpen, setNumberMenuOpen] = useState(false)
  const toggleOmitted = () => {
    // `setSceneOmitted` writes the real scene row behind the preview's session:
    // never from a read-only editor.
    if (!editor.isEditable || !session || !sceneId || !live) return
    const result = setSceneOmitted(session, {
      sceneId,
      omitted: !live.omitted,
    })
    if (result.ok) setNumberMenuOpen(false)
  }

  // Keep a custom (non-preset) value selectable; an empty value is not an
  // option — it is what the placeholder is for. Labels are localized and the
  // stored value stays canonical (e.g. 夜). A custom value that folds onto a
  // preset bucket (an agent's 「晨」 → MORNING) presents that preset as the
  // selection, so each bucket appears once; a value no bucket knows (「雨夜」)
  // gets its own row.
  const presetTime = presetTimeOfDayFor(fields.timeOfDay)
  const timeOptions =
    fields.timeOfDay === '' || presetTime !== null
      ? timeOfDayOptions()
      : [...timeOfDayOptions(), { value: fields.timeOfDay, label: timeOfDayLabel(fields.timeOfDay) }]

  const locationRef: EntityRef | null = fields.locationId
    ? { id: fields.locationId }
    : fields.locationText
      ? { name: fields.locationText }
      : null

  return (
    <NodeViewWrapper
      as="div"
      ref={wrapperRef}
      className="dl-scene-heading"
      data-block-type="scene-heading"
      data-picker-open={editingField !== null ? '' : undefined}
    >
      <span className="dl-scene-heading-area"
        onMouseDownCapture={(event) => {
          // Recorded for every press inside the heading (capture): a drag
          // releasing on a different child clicks through to that child (or
          // a common ancestor), and the start point is what tells a
          // drag-selection apart from a caret-placing/field-opening click.
          // Portaled picker presses are not heading presses (see onClick).
          if (!event.currentTarget.contains(event.target as Node)) return
          overlayPressRef.current = { x: event.clientX, y: event.clientY }
        }}
        onClick={(event) => {
          // Field pickers are portaled to <body>: a click on one of their
          // options still bubbles through the React tree to this handler,
          // while `event.target` is NOT a DOM descendant of the heading. Skip
          // those, or picking a field option would collapse the caret to the
          // heading end and derail the continuous field flow.
          if (!event.currentTarget.contains(event.target as Node)) return
          // The rendered segments open their own field editors; every other
          // click on the heading line — the empty right side, the wrapper's
          // blank area under a short wrapped line, a separator, or the tail —
          // is the tail gesture: place the caret at the heading end.
          const target = event.target as HTMLElement | null
          if (target?.closest?.('button, [role="button"], input, textarea, select, [data-picker-open]')) return
          if (wasDrag(event)) return
          placeCaretAtEnd()
        }}
      >
        <span className="dl-structured-content">
        {/* The raw content must come first inside the area: a contentEditable
            child ahead of it would make Chromium park the caret on the block
            boundary (before the heading) when the editor is focused at the
            document start, silently dropping keystrokes. */}
        <NodeViewContent<'span'>
          as="span"
          className="dl-scene-heading-content"
          style={{ color: 'transparent' }}
        />
        <div
          className="dl-scene-heading-formatted"
          contentEditable={false}
        >
          {/* 场号必须是 formatted 里的普通行内文本(而非 flex 项/原子
              inline-block):只有与字段段共享同一个行盒,浏览器才会按文本基线
              对齐——实测 Blink 对嵌套 inline-block 结构算出的基线会偏低约
              13px,flex/原子盒方案都会把场号压到文字线之下。可点击的场号
              同样保持行内 span(用 Base UI Menu 的 render prop 换底),
              菜单浮层 portal 到 body。只读编辑器(历史预览/diff)不挂菜单:
              菜单项会改真实场状态,`toggleOmitted` 另有运行时守卫。 */}
          {hidden || !session || sceneId === null || !editor.isEditable ? (
            <span className="dl-scene-no" contentEditable={false} hidden={hidden}>
              {numberText}
            </span>
          ) : (
            <Menu.Root open={numberMenuOpen} onOpenChange={setNumberMenuOpen}>
              <Menu.Trigger
                render={
                  <span
                    className="dl-scene-no"
                    contentEditable={false}
                    role="button"
                    aria-label={
                      omitted
                        ? tEditor('heading.numberAria.omitted')(numberText)
                        : tEditor('heading.numberAria.normal')(numberText)
                    }
                  />
                }
              >
                {numberText}
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner
                  className="dl-option-positioner"
                  side="bottom"
                  align="start"
                  sideOffset={4}
                >
                  <Menu.Popup className="dl-option-popup dl-scene-no-popup">
                    <Menu.Item className="dl-option-item" onClick={toggleOmitted}>
                      {omitted ? tEditor('heading.number.unmark') : tEditor('heading.number.mark')}
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          )}
          {(() => {
            // Placeholder segments: a field with no real value yet renders as
            // a placeholder chip (always-on background, mirroring the
            // hover/focused style) so a blank heading reads as three editable
            // slots instead of stray punctuation. The I/O value always has
            // the 'INT' default, so it counts as untouched only while the
            // whole heading is still blank.
            const blank = node.textContent.trim() === ''
            // Session token captured at render: the onClose/onTab handed to a
            // mounted picker belong to THIS field session (the ref is bumped
            // before every setEditingField that mounts the picker).
            const fieldGen = fieldGenRef.current
            const segment = (
              placeholder: boolean,
              text: string,
              field: HeadingField,
            ) => (
              // A span with role=button, not a <button>: native text selection
              // never starts on a form control, so a real button would make the
              // rendered heading text (what the user reads and copies)
              // unselectable. The segment stays clickable and announces as a
              // button; it is deliberately not tabbable — a focusable span
              // swallows the drag for the same reason.
              <span
                role="button"
                className={
                  placeholder
                    ? 'dl-heading-segment dl-heading-segment-placeholder'
                    : 'dl-heading-segment'
                }
                onClick={(event) => {
                  if (wasDrag(event)) return
                  openField(field)
                }}
              >
                {text}
              </span>
            )
            const io =
              editingField === 'intExt' ? (
                // A blank heading's I/O has no real choice yet — the attr's
                // 'INT' default must not surface as the current value, so the
                // trigger keeps the placeholder until the user picks.
                <OptionSelectImpl
                  options={intExtOptions()}
                  value={blank ? '' : fields.intExt}
                  ariaLabel={tEditor('heading.intExt.aria')}
                  onChange={(value) => {
                    appliedRef.current = true
                    apply({ intExt: value as IntExt })
                  }}
                  onClose={() => handleFieldClose(fieldGen)}
                  // Tab only skips within the continuous flow; a manual edit
                  // omits the prop entirely (exactOptionalPropertyTypes).
                  {...(autoQueueRef.current !== null
                    ? { onTab: () => handleFieldTab(fieldGen) }
                    : {})}
                  placeholder={tEditor('heading.intExt.placeholder')}
                />
              ) : (
                segment(
                  blank,
                  blank ? tEditor('heading.intExt.placeholder') : tEditor(intExtLabelKey(fields.intExt)),
                  'intExt',
                )
              )
            const location =
              editingField === 'location' ? (
                <EntityComboboxImpl
                  dictionary={dictionary!}
                  kind="locations"
                  value={locationRef}
                  onChange={handleLocationChange}
                  onClose={() => handleFieldClose(fieldGen)}
                  {...(autoQueueRef.current !== null
                    ? { onTab: () => handleFieldTab(fieldGen) }
                    : {})}
                  // Outside press commits the typed draft for manual edits
                  // only; in the continuous flow it cancels (draft discarded,
                  // the bare onClose ends the sequence).
                  commitOnOutsidePress={autoQueueRef.current === null}
                  placeholder={tEditor('heading.location.placeholder')}
                  defaultOpen
                />
              ) : (
                segment(
                  fields.locationText === '',
                  fields.locationText || tEditor('heading.location.placeholder'),
                  'location',
                )
              )
            const time =
              editingField === 'timeOfDay' ? (
                <OptionSelectImpl
                  options={timeOptions}
                  value={presetTime ?? fields.timeOfDay}
                  ariaLabel={tEditor('heading.time.aria')}
                  onChange={(value) => {
                    appliedRef.current = true
                    apply({ timeOfDay: value })
                  }}
                  onClose={() => handleFieldClose(fieldGen)}
                  {...(autoQueueRef.current !== null
                    ? { onTab: () => handleFieldTab(fieldGen) }
                    : {})}
                  placeholder={tEditor('heading.time.placeholder')}
                />
              ) : (
                segment(
                  fields.timeOfDay === '',
                  fields.timeOfDay === ''
                    ? tEditor('heading.time.placeholder')
                    : timeOfDayLabel(fields.timeOfDay),
                  'timeOfDay',
                )
              )
            // The segment order and separators follow the presentation format.
            const hollywood = (session?.getPreferredFormat() ?? 'hollywood') === 'hollywood'
            const nodes = hollywood
              ? [io, <span key="d1" className="dl-heading-sep">. </span>, location, <span key="d2" className="dl-heading-sep"> - </span>, time]
              : [location, <span key="d1" className="dl-heading-sep"> </span>, time, <span key="d2" className="dl-heading-sep"> </span>, io]
            return nodes.map((child, index) => <Fragment key={index}>{child}</Fragment>)
          })()}
          <StructuredBlockCaret />
        </div>
        </span>
        {/* Tail strip: an explicit 3rem-wide, text-cursor zone right after the
            visible text, so the end of the line reads as "click here to place
            the caret". The click itself is handled by the heading area above
            (this strip bubbles there along with the rest of the line). Text
            input is swallowed (see script-tab-cycle's sceneHeadingReadonlyText
            plugin); the caret exists for block-level keys: Backspace deletes
            the block, Enter appends an action below. Caret placement is gated
            on the press being a click (no drag), so the overlay's text stays
            mouse-selectable; a drag releasing here keeps the selection
            instead of collapsing it into a caret. */}
        <span className="dl-heading-tail" />
      </span>
    </NodeViewWrapper>
  )
}
