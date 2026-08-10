import { useEffect, useId, useRef, useState } from 'react'
import type { Character, Location } from '@dreamloom/screenplay-core'
import type { EntityDictionary } from '@dreamloom/screenplay-core'

/**
 * A reference to an entity: an existing dictionary entry (`{ id }`) or a fresh
 * name typed by the user (`{ name }`) that has not been committed to the
 * dictionary yet.
 */
export type EntityRef = { id: string } | { name: string }

type Props = {
  dictionary: EntityDictionary
  kind: 'locations' | 'characters'
  value: EntityRef | null
  onChange: (value: EntityRef | null) => void
  placeholder?: string
}

/**
 * Compound entity picker: a free-text input backed by a `<datalist>` of the
 * dictionary's entries. Typing is buffered locally and only COMMITTED on blur
 * or Enter, so a real user typing a name does not mint one entity per
 * keystroke. On commit, a trimmed name that exactly matches an existing entry
 * reports `{ id }` — preferring the existing entity over minting a duplicate —
 * otherwise it reports `{ name }` so the caller can upsert a new entity.
 * Clearing the field reports `null` so the caller can decide how to handle it.
 */
export function EntityPickerInput({ dictionary, kind, value, onChange, placeholder }: Props) {
  const datalistId = useId()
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
    const value = resolveCommit(raw)
    onChange(value)
    setDraft(value === null ? '' : 'name' in value ? value.name : (byId.get(value.id)?.name ?? ''))
  }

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
      if (focusedRef.current && draftRef.current !== committedRef.current) {
        onChangeRef.current(resolveRef.current(draftRef.current))
      }
    }
  }, [])

  return (
    <span className={`dl-entity-picker dl-entity-picker-${kind}`}>
      <input
        type="text"
        list={datalistId}
        value={draft}
        placeholder={placeholder}
        aria-label={kind === 'locations' ? '地点' : '角色'}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={() => {
          focusedRef.current = true
        }}
        onBlur={() => {
          focusedRef.current = false
          commit(draft)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit(draft)
            event.currentTarget.blur()
          }
        }}
      />
      <datalist id={datalistId}>
        {entries.map((entry) => (
          <option key={entry.id} value={entry.name} />
        ))}
      </datalist>
    </span>
  )
}
