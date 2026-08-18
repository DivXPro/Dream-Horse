import { describe, expect, it } from 'vitest'
import { fireEvent } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import type { OptionSelectProps } from '../extensions/heading-editor/OptionSelect.js'
import type { EntityComboboxProps } from '../extensions/heading-editor/EntityCombobox.js'
import type { PickerComponents } from '../extensions/heading-editor/pickers.js'
import { registerScriptComponents } from '../component-registry.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor(pickers: PickerComponents) {
  const unregister = registerScriptComponents({ pickers })
  const session = createWorkspaceSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    dictionary,
    element: document.createElement('div'),
  })
  return { session, dictionary, editor, unregister }
}

function firstNodeAttrs(editor: Editor, type: string): Record<string, unknown> {
  let attrs: Record<string, unknown> | null = null
  editor.state.doc.descendants((node) => {
    if (!attrs && node.type.name === type) {
      attrs = { ...node.attrs }
      return false
    }
    return true
  })
  if (!attrs) throw new Error(`no ${type} node`)
  return attrs
}

describe('injected pickers', () => {
  it('uses the injected optionSelect for heading fields and applies its onChange', async () => {
    const seen: string[][] = []
    const StubSelect = (props: OptionSelectProps) => {
      seen.push(props.options.map((option) => option.value))
      return (
        <button
          type="button"
          data-testid="stub-select"
          onClick={() => {
            props.onChange(props.options[1]!.value)
            props.onClose()
          }}
        >
          stub-select
        </button>
      )
    }
    const { editor, unregister } = createEditor({ optionSelect: StubSelect })
    await nextTick()
    const heading = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement

    // Click the I/O segment: the injected picker replaces it.
    fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[0] as HTMLElement)
    await nextTick()
    const stub = heading.querySelector('[data-testid="stub-select"]') as HTMLElement
    expect(stub).not.toBeNull()
    expect(seen[0]).toEqual(['INT', 'EXT', 'INT_EXT'])

    // Its onChange applies through the normal heading-field path.
    fireEvent.click(stub)
    await nextTick()
    expect(firstNodeAttrs(editor, 'sceneHeading')['intExt']).toBe('EXT')
    // onClose ended the segment's editing state (stub swapped back out).
    expect(heading.querySelector('[data-testid="stub-select"]')).toBeNull()
    editor.destroy()
    unregister()
  })

  it('uses the injected entityCombobox for the heading location and the character cue', async () => {
    const kinds: string[] = []
    const StubCombobox = (props: EntityComboboxProps) => {
      kinds.push(props.kind)
      return (
        <button
          type="button"
          data-testid="stub-combobox"
          onClick={() => {
            props.onChange({ id: 'location_002' })
            props.onClose()
          }}
        >
          stub-combobox
        </button>
      )
    }
    const { editor, unregister } = createEditor({ entityCombobox: StubCombobox })
    await nextTick()

    // Heading location segment.
    const heading = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement
    fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[1] as HTMLElement)
    await nextTick()
    const locationStub = heading.querySelector('[data-testid="stub-combobox"]') as HTMLElement
    expect(locationStub).not.toBeNull()
    fireEvent.click(locationStub)
    await nextTick()
    expect(firstNodeAttrs(editor, 'sceneHeading')['locationId']).toBe('location_002')

    // Character cue segment: same injected picker, character kind.
    const cue = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement
    fireEvent.click(cue.querySelector('.dl-heading-segment') as HTMLElement)
    await nextTick()
    expect(cue.querySelector('[data-testid="stub-combobox"]')).not.toBeNull()
    expect(kinds).toEqual(['locations', 'characters'])
    editor.destroy()
    unregister()
  })

  it('falls back to the built-in pickers when nothing is injected', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element: document.createElement('div'),
    })
    await nextTick()
    const heading = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement
    fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[0] as HTMLElement)
    await nextTick()
    // Built-in Base UI select trigger with its aria label.
    expect(heading.querySelector('[aria-label="内景/外景"]')).not.toBeNull()
    editor.destroy()
  })
})
