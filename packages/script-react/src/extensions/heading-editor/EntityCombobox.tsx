import { useState, useRef } from 'react'
import type { ComponentType, KeyboardEvent } from 'react'
import { Combobox } from '@base-ui/react/combobox'
import type { Character, Location } from '@dreamloom/script-core'
import type { EntityDictionary } from '@dreamloom/script-core'
import { tEditor, useScriptLanguage } from '../../i18n/index.js'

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

export type EntityComboboxProps = {
  dictionary: EntityDictionary
  kind: 'locations' | 'characters'
  value: EntityRef | null
  onChange: (value: EntityRef | null) => void
  /** Any close (pick, Esc, outside press) ends the field's editing state. */
  onClose: () => void
  /**
   * Tab is a skip gesture, not a commit: report it so the parent advances to
   * the next field. The typed draft stays uncommitted.
   */
  onTab?: () => void
  /**
   * Commit the typed draft when the popup closes by outside press / focus
   * leaving (default, the manual single-field edit behavior). A continuous
   * input flow passes `false`: the outside press discards the draft and the
   * bare `onClose` reports the cancellation.
   */
  commitOnOutsidePress?: boolean
  placeholder?: string
  /**
   * Open the popup as soon as the component mounts. Use it when mounting the
   * picker IS the explicit open gesture (e.g. clicking a heading segment);
   * leave it off when the picker appears as a side effect (e.g. the caret
   * entering a character cue) so the popup only opens on a trigger click.
   */
  defaultOpen?: boolean
}

const CREATE_KEY = '__create__'

/**
 * Dictionary-backed entity picker. The display keeps the segment's plain-text
 * look (a trigger button); the search input lives INSIDE the popup below it —
 * never inline in the rendered content. This matters beyond layout: with an
 * inline input Base UI's focus manager aria-hides every outside element, which
 * mutates the editor's block DOM, and ProseMirror's reconciliation then
 * rebuilds the node views from the first mutated block onward, resetting their
 * React editing state. With the input in the popup, no element inside the
 * editor is ever marked.
 *
 * Commit semantics: picking an entry reports `{ id }`; Enter on a typed name
 * that matches nothing exactly reports `{ name }` (the caller upserts it);
 * clicking outside commits the typed text (unless `commitOnOutsidePress` is
 * false, in which case the draft is discarded and only `onClose` reports);
 * Esc cancels. A trimmed name that
 * exactly matches an existing entry reports `{ id }` — preferring the existing
 * entity over minting a duplicate. Clearing the input reports `null` so the
 * caller can decide how to handle it.
 */
export function EntityCombobox({
  dictionary,
  kind,
  value,
  onChange,
  onClose,
  onTab,
  commitOnOutsidePress = true,
  placeholder,
  defaultOpen,
}: EntityComboboxProps) {
  useScriptLanguage()
  const entries: readonly (Location | Character)[] =
    kind === 'locations' ? dictionary.getLocations() : dictionary.getCharacters()
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const byName = new Map(entries.map((entry) => [entry.name, entry]))

  const committedText =
    value === null ? '' : 'id' in value ? (byId.get(value.id)?.name ?? '') : value.name
  // The search input opens EMPTY: the current value lives on the trigger, and
  // a blank box invites typing a filter right away. Filtering follows the
  // typed text only, so the popup opens with the FULL entry list. Typing adds
  // a leading "create" item when the name matches nothing exactly — with
  // `autoHighlight` it is what Enter picks: Enter on an exact match reuses
  // the entry, Enter on a fresh name creates it.
  const [draft, setDraft] = useState('')

  const resolveCommit = (raw: string): EntityRef | null => {
    const trimmed = raw.trim()
    if (trimmed === '') return null
    const existing = byName.get(trimmed)
    return existing ? { id: existing.id } : { name: trimmed }
  }

  const query = draft.trim()
  const lowered = query.toLowerCase()
  const exact = query !== '' && byName.has(query)
  const items: Item[] = [
    ...(query !== '' && !exact ? [{ key: CREATE_KEY, name: query, entityId: null }] : []),
    ...entries
      .filter((entry) => lowered === '' || entry.name.toLowerCase().includes(lowered))
      .map((entry) => ({ key: entry.id, name: entry.name, entityId: entry.id })),
  ]

  // A pick already reported `onChange`; Esc must report nothing. Both skip
  // the close-time commit of the typed draft.
  const selectedRef = useRef(false)
  // Tab is owned by the parent's field flow: the popup must not commit the
  // typed draft when the close that follows it arrives.
  const tabSkippedRef = useRef(false)
  const handleTabKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab' || event.shiftKey || !onTab) return
    event.preventDefault()
    event.stopPropagation()
    tabSkippedRef.current = true
    onTab()
  }

  const close = (commit: boolean) => {
    if (commit && !selectedRef.current) onChange(resolveCommit(draft))
    selectedRef.current = false
    onClose()
  }

  return (
    <Combobox.Root<Item>
      items={items}
      filteredItems={items}
      // Only auto-highlight once there is a typed query: Enter then picks the
      // first item (the create item, or the exact match). Without a query,
      // Enter must not silently pick the first entry.
      autoHighlight={query !== ''}
      defaultOpen={defaultOpen}
      inputValue={draft}
      onInputValueChange={(next) => {
        setDraft(String(next))
      }}
      onValueChange={(item) => {
        if (!item) return
        selectedRef.current = true
        onChange(item.entityId ? { id: item.entityId } : { name: item.name })
      }}
      onOpenChange={(open, details) => {
        if (open) return
        if (tabSkippedRef.current) {
          tabSkippedRef.current = false
          return
        }
        if (details.reason === 'escape-key') {
          close(false)
        } else if (details.reason === 'item-press') {
          close(false) // the pick already committed via onValueChange
        } else {
          // Outside press / focus leaving: commit the typed draft by
          // default; a continuous flow opts out (the draft is discarded and
          // the bare onClose reports the cancellation).
          close(commitOnOutsidePress)
        }
      }}
      itemToStringLabel={(item) => item.name}
      isItemEqualToValue={(a, b) => a.key === b.key}
    >
      <Combobox.Trigger
        className={
          committedText === ''
            ? 'dl-option-select-trigger dl-heading-segment-placeholder'
            : 'dl-option-select-trigger'
        }
        aria-label={
          kind === 'locations' ? tEditor('combobox.location.aria') : tEditor('combobox.character.aria')
        }
      >
        {committedText || placeholder}
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner
          side="bottom"
          align="start"
          sideOffset={4}
          className="dl-option-positioner"
        >
          {/* finalFocus=false: do not return focus to the trigger on close —
              letting the focus drop ends the node view's editing session via
              its focusout logic. */}
          <Combobox.Popup
            className="dl-option-popup"
            finalFocus={false}
            data-tab-skip={onTab ? '' : undefined}
            onKeyDown={handleTabKeyDown}
          >
            <div className="dl-option-search">
              <Combobox.Input
                className="dl-entity-combobox-input"
                placeholder={placeholder}
                aria-label={
                  kind === 'locations'
                    ? tEditor('combobox.location.searchAria')
                    : tEditor('combobox.character.searchAria')
                }
              />
            </div>
            <Combobox.Empty className="dl-option-empty">{tEditor('combobox.noMatch')}</Combobox.Empty>
            <Combobox.List className="dl-option-list">
              {(item: Item) => (
                <Combobox.Item key={item.key} value={item} className="dl-option-item">
                  {item.entityId ? item.name : tEditor('combobox.create')(item.name)}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}

/** Component type for an externally injected entity picker. */
export type EntityComboboxComponent = ComponentType<EntityComboboxProps>
