import { useEffect, useRef, useState } from 'react'
import { Combobox } from '@base-ui/react/combobox'
import type { Character, Location } from '@dreamloom/screenplay-core'
import type { EntityDictionary } from '@dreamloom/screenplay-core'

/**
 * A reference to an entity: an existing dictionary entry (`{ id }`) or a fresh
 * name typed by the user (`{ name }`) that has not been committed to the
 * dictionary yet.
 */
export type EntityRef = { id: string } | { name: string }

type Item = {
  /** Stable identity for highlight comparison across re-renders. */
  key: string
  name: string
  /** The dictionary id when this item refers to an existing entry. */
  entityId: string | null
}

type Props = {
  dictionary: EntityDictionary
  kind: 'locations' | 'characters'
  value: EntityRef | null
  onChange: (value: EntityRef | null) => void
  placeholder?: string
  /**
   * Element the popup portals into. Pass the node view wrapper so the popup's
   * DOM stays inside it and the wrapper's focusout editing logic keeps seeing
   * the focus as internal. Defaults to document.body.
   */
  container?: HTMLElement | null | undefined
}

const CREATE_KEY = '__create__'

/**
 * Dictionary-backed entity picker: a search input whose matching entries open
 * in a popup BELOW the input (Base UI Combobox), replacing the old
 * input+`<datalist>` that swapped the rendered text for a native control.
 * Typing is buffered locally and only COMMITTED on blur, Enter, or an item
 * pick, so typing a name does not mint one entity per keystroke. A trimmed
 * name that exactly matches an existing entry reports `{ id }` — preferring
 * the existing entity over minting a duplicate — otherwise it reports
 * `{ name }` so the caller can upsert a new entity. Clearing the field reports
 * `null` so the caller can decide how to handle it. Esc cancels: the committed
 * value is restored and no change is reported.
 *
 * The popup portals into the node view wrapper (`container`), so the wrapper's
 * focusout editing logic keeps seeing the focus as internal.
 */
export function EntityCombobox({ dictionary, kind, value, onChange, placeholder, container }: Props) {
  const entries: readonly (Location | Character)[] =
    kind === 'locations' ? dictionary.getLocations() : dictionary.getCharacters()
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const byName = new Map(entries.map((entry) => [entry.name, entry]))

  const committedText =
    value === null ? '' : 'id' in value ? (byId.get(value.id)?.name ?? '') : value.name
  const [draft, setDraft] = useState(committedText)

  // Keep the draft in step when the committed value changes externally (e.g.
  // the heading was re-applied with the entity the caller just resolved).
  useEffect(() => {
    setDraft(committedText)
  }, [committedText])

  const resolveCommit = (raw: string): EntityRef | null => {
    const trimmed = raw.trim()
    if (trimmed === '') return null
    const existing = byName.get(trimmed)
    return existing ? { id: existing.id } : { name: trimmed }
  }

  const commit = (raw: string) => {
    const next = resolveCommit(raw)
    onChange(next)
    setDraft(next === null ? '' : 'name' in next ? next.name : (byId.get(next.id)?.name ?? ''))
  }

  // The popup opens with the FULL entry list; only text the user actually
  // types filters it (the input starts pre-filled with the committed name —
  // filtering on it upfront would show just the current entry). Typing also
  // adds a leading "create" item when the name matches nothing exactly — with
  // `autoHighlight` it is what Enter picks, which reproduces the old commit
  // semantics: Enter on an exact match reuses the entry, Enter on a fresh
  // name creates it.
  const [touched, setTouched] = useState(false)
  const query = touched ? draft.trim() : ''
  const lowered = query.toLowerCase()
  const exact = query !== '' && byName.has(query)
  const items: Item[] = [
    ...(query !== '' && !exact ? [{ key: CREATE_KEY, name: query, entityId: null }] : []),
    ...entries
      .filter((entry) => lowered === '' || entry.name.toLowerCase().includes(lowered))
      .map((entry) => ({ key: entry.id, name: entry.name, entityId: entry.id })),
  ]

  const inputRef = useRef<HTMLInputElement | null>(null)
  // Close-path guards: a pick already reported `onChange`, and Esc must report
  // nothing — both skip the blur/unmount commit below.
  const selectedRef = useRef(false)
  const cancelledRef = useRef(false)

  // The node view ends editing via its own focusout listener, which runs before
  // React's synthetic onBlur — so the picker unmounts while the input still has
  // focus and the typed draft would be lost. Commit the draft on unmount only
  // when the input still has focus (a normal blur already committed it — a
  // second unmount commit would upsert twice). Refs keep the cleanup reading
  // the latest values; only onChange fires, never a setState on an unmounted
  // tree.
  const draftRef = useRef(draft)
  draftRef.current = draft
  const committedRef = useRef(committedText)
  committedRef.current = committedText
  const resolveRef = useRef(resolveCommit)
  resolveRef.current = resolveCommit
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const focusedRef = useRef(false)
  useEffect(() => {
    return () => {
      if (cancelledRef.current || selectedRef.current) return
      if (focusedRef.current && draftRef.current !== committedRef.current) {
        onChangeRef.current(resolveRef.current(draftRef.current))
      }
    }
  }, [])

  const cancel = () => {
    cancelledRef.current = true
    setDraft(committedRef.current)
    inputRef.current?.blur()
  }

  return (
    <Combobox.Root<Item>
      items={items}
      filteredItems={items}
      // Only auto-highlight once there is a typed query: Enter then picks the
      // first item (the create item, or the exact match). Without a query,
      // Enter must not silently pick the first entry.
      autoHighlight={touched && query !== ''}
      defaultOpen
      inputValue={draft}
      onInputValueChange={(next, details) => {
        // After Esc, Base UI syncs the input to the (unselected) value when
        // the close completes — the cancel already restored the draft.
        if (cancelledRef.current) return
        setDraft(String(next))
        if (details.reason === 'input-change' || details.reason === 'input-clear') {
          setTouched(true)
        }
      }}
      onValueChange={(item) => {
        if (!item) return
        selectedRef.current = true
        onChange(item.entityId ? { id: item.entityId } : { name: item.name })
      }}
      onOpenChange={(open, details) => {
        if (open) return
        if (details.reason === 'escape-key') {
          cancel()
          return
        }
        // Item pick or outside press: leave editing by dropping the input's
        // focus; the wrapper's focusout logic then closes the editing state.
        inputRef.current?.blur()
      }}
      itemToStringLabel={(item) => item.name}
      isItemEqualToValue={(a, b) => a.key === b.key}
    >
      <Combobox.Input
        ref={inputRef}
        className="dl-entity-combobox-input"
        placeholder={placeholder}
        aria-label={kind === 'locations' ? '地点' : '角色'}
        autoFocus
        onFocus={() => {
          focusedRef.current = true
        }}
        onBlur={() => {
          focusedRef.current = false
          if (cancelledRef.current || selectedRef.current) return
          commit(draft)
        }}
        onKeyDown={(event) => {
          // When the popup is open Base UI closes it and `onOpenChange`
          // cancels; when it is already closed, cancel here directly.
          if (event.key === 'Escape' && !cancelledRef.current) {
            cancel()
          }
        }}
      />
      <Combobox.Portal container={container}>
        <Combobox.Positioner
          side="bottom"
          align="start"
          sideOffset={4}
          className="dl-option-positioner"
        >
          <Combobox.Popup className="dl-option-popup">
            <Combobox.Empty className="dl-option-empty">无匹配条目</Combobox.Empty>
            <Combobox.List className="dl-option-list">
              {(item: Item) => (
                <Combobox.Item key={item.key} value={item} className="dl-option-item">
                  {item.entityId ? item.name : `创建「${item.name}」`}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
