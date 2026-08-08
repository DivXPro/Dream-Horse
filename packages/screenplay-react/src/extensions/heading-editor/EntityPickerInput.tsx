import { useId } from 'react'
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
 * dictionary's entries. When the typed name exactly matches an existing entry
 * it reports `{ id }` — preferring the existing entity over minting a
 * duplicate — otherwise it reports `{ name }` so the caller can upsert a new
 * entity. Clearing the field reports `null`.
 */
export function EntityPickerInput({ dictionary, kind, value, onChange, placeholder }: Props) {
  const datalistId = useId()
  const entries: readonly (Location | Character)[] =
    kind === 'locations' ? dictionary.getLocations() : dictionary.getCharacters()
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const byName = new Map(entries.map((entry) => [entry.name, entry]))

  const text =
    value === null ? '' : 'id' in value ? (byId.get(value.id)?.name ?? '') : value.name

  const handleChange = (raw: string) => {
    if (raw === '') {
      onChange(null)
      return
    }
    const existing = byName.get(raw)
    onChange(existing ? { id: existing.id } : { name: raw })
  }

  return (
    <span className={`dl-entity-picker dl-entity-picker-${kind}`}>
      <input
        type="text"
        list={datalistId}
        value={text}
        placeholder={placeholder}
        aria-label={kind === 'locations' ? '地点' : '角色'}
        onChange={(event) => handleChange(event.target.value)}
      />
      <datalist id={datalistId}>
        {entries.map((entry) => (
          <option key={entry.id} value={entry.name} />
        ))}
      </datalist>
    </span>
  )
}
