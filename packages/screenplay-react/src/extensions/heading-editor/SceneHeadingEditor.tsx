import { useState } from 'react'
import type { ChangeEvent } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type {
  EntityDictionary,
  IntExt,
  LocationId,
  WorkspaceSession,
} from '@dreamloom/screenplay-core'
import { parseHeadingFields } from '../../editor/format.js'
import { applySceneHeadingFields } from './apply-fields.js'
import type { HeadingLocationRef } from './apply-fields.js'
import { INT_EXT_OPTIONS, TIME_OF_DAY_OPTIONS } from './constants.js'
import { EntityPickerInput } from './EntityPickerInput.js'
import type { EntityRef } from './EntityPickerInput.js'

type Props = {
  node: PMNode
  getPos: () => number | undefined
  editor: Editor
  dictionary: EntityDictionary
  session: WorkspaceSession
}

/**
 * Resolve the three editable fields from a scene-heading node. Structured
 * attrs win when present; an empty attrs fall back to parsing the rendered
 * text (`内. 旧货码头仓库 - 夜`) so an unparsed heading still opens fully
 * populated.
 */
function resolveHeadingFields(node: PMNode): {
  intExt: IntExt
  location: EntityRef | null
  timeOfDay: string
} {
  const parsed = parseHeadingFields(node.textContent)
  const attrsIntExt = node.attrs.intExt as IntExt | null
  const intExt: IntExt =
    attrsIntExt === 'EXT' || attrsIntExt === 'INT_EXT' || attrsIntExt === 'INT'
      ? attrsIntExt
      : parsed?.intExt ?? 'INT'
  const timeOfDay: string = node.attrs.timeOfDay || parsed?.timeOfDay || ''
  const locationId = node.attrs.locationId as LocationId | null
  const location: EntityRef | null = locationId
    ? { id: locationId }
    : parsed
      ? { name: parsed.location }
      : null
  return { intExt, timeOfDay, location }
}

/**
 * Structured scene-heading editor. Renders the I/O marker and time-of-day as
 * `<select>`s and the location as a dictionary-backed picker; any change
 * rebuilds the fields and applies them through `applySceneHeadingFields`.
 */
export function SceneHeadingEditor({ node, getPos, editor, dictionary }: Props) {
  const initial = resolveHeadingFields(node)
  const [intExt, setIntExt] = useState<IntExt>(initial.intExt)
  const [location, setLocation] = useState<EntityRef | null>(initial.location)
  const [timeOfDay, setTimeOfDay] = useState<string>(initial.timeOfDay)

  const apply = (fields: { intExt: IntExt; location: EntityRef | null; timeOfDay: string }) => {
    if (fields.location === null) return
    const pos = getPos()
    if (pos === undefined) return
    // `EntityRef` erases the id brand; the value is a real dictionary id at
    // runtime, so re-branding here is safe.
    const locationRef: HeadingLocationRef =
      'name' in fields.location ? { name: fields.location.name } : { id: fields.location.id as LocationId }
    applySceneHeadingFields(
      editor,
      pos,
      { intExt: fields.intExt, location: locationRef, timeOfDay: fields.timeOfDay },
      dictionary,
    )
  }

  const handleIntExt = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value as IntExt
    setIntExt(value)
    apply({ intExt: value, location, timeOfDay })
  }

  const handleLocation = (value: EntityRef | null) => {
    if (value === null) {
      // A heading must always have a location. Clearing the picker must not
      // poison later edits (apply() would early-return on a null location and
      // every subsequent field change would be dropped), so keep the last
      // committed location applied.
      return
    }
    setLocation(value)
    apply({ intExt, location: value, timeOfDay })
  }

  const handleTimeOfDay = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value
    setTimeOfDay(value)
    apply({ intExt, location, timeOfDay: value })
  }

  // Keep a time not in the curated list selectable instead of rendering blank.
  const timeOptions = TIME_OF_DAY_OPTIONS.includes(timeOfDay)
    ? TIME_OF_DAY_OPTIONS
    : [...TIME_OF_DAY_OPTIONS, timeOfDay]

  return (
    <div className="dl-scene-heading-editor" data-testid="scene-heading-editor">
      <select value={intExt} onChange={handleIntExt} aria-label="内景/外景">
        {INT_EXT_OPTIONS.map(({ label, value }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <EntityPickerInput
        dictionary={dictionary}
        kind="locations"
        value={location}
        onChange={handleLocation}
        placeholder="地点"
      />
      <select value={timeOfDay} onChange={handleTimeOfDay} aria-label="时段">
        {timeOptions.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </div>
  )
}
