import { describe, expect, it } from 'vitest'
import { act } from 'react'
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
import { EntityCombobox } from '../extensions/heading-editor/EntityCombobox.js'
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

/** Place the caret at the end of the first block of the given type. */
function caretInto(editor: Editor, type: string): void {
  let pos = -1
  let size = 0
  editor.state.doc.forEach((node, offset) => {
    if (pos === -1 && node.type.name === type) {
      pos = offset
      size = node.nodeSize
    }
  })
  if (pos === -1) throw new Error(`no block of type ${type}`)
  editor.commands.setTextSelection(pos + size - 1)
}

/** Create a fresh scene heading through the continuous input flow. */
async function insertSceneHeading(editor: Editor) {
  act(() => {
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'transition',
      attrs: { blockId: 'block_transition' },
      content: [{ type: 'text', text: '切至：' }],
    })
  })
  await nextTick()
  caretInto(editor, 'transition')
  act(() => {
    editor.commands.insertNextBlock()
  })
  await nextTick()
  await nextTick()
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

  it('ignores a duplicate onClose from the previous field during the continuous flow', async () => {
    // A picker whose dismissal path reports onClose TWICE (a delayed or
    // duplicate close notification must not end the field the flow just
    // advanced to).
    const StubSelect = (props: OptionSelectProps) => (
      <button
        type="button"
        data-testid="stub-select"
        onClick={() => {
          props.onChange('EXT')
          props.onClose()
          props.onClose()
        }}
      >
        stub-select
      </button>
    )
    const StubCombobox = (props: EntityComboboxProps) => (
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
    const { editor, unregister } = createEditor({
      optionSelect: StubSelect,
      entityCombobox: StubCombobox,
    })
    await nextTick()
    await insertSceneHeading(editor)

    const originalPos = editor.state.doc.childCount - 1
    const original = () => editor.state.doc.child(originalPos)
    const childCount = editor.state.doc.childCount

    // First field (I/O): the duplicate close belongs to the OLD field and
    // must not cancel the location field the flow advances to.
    fireEvent.click(editor.view.dom.querySelector('[data-testid="stub-select"]')!)
    await nextTick()
    await nextTick()
    expect(editor.view.dom.querySelector('[data-testid="stub-combobox"]')).not.toBeNull()
    expect(editor.state.doc.childCount).toBe(childCount)

    // The sequence still completes normally from the advanced fields:
    // location → time (last field) → a fresh scene block.
    fireEvent.click(editor.view.dom.querySelector('[data-testid="stub-combobox"]')!)
    await nextTick()
    await nextTick()
    expect(editor.view.dom.querySelector('[data-testid="stub-select"]')).not.toBeNull()
    expect(editor.state.doc.childCount).toBe(childCount)
    expect(original().attrs.locationId).toBe('location_002')

    fireEvent.click(editor.view.dom.querySelector('[data-testid="stub-select"]')!)
    await nextTick()
    await nextTick()
    expect(editor.state.doc.childCount).toBe(childCount + 1)
    const headings = editor.view.dom.querySelectorAll('.dl-scene-heading')
    const nextHeading = headings[headings.length - 1] as HTMLElement
    expect(nextHeading.querySelector('[data-testid="stub-select"]')).not.toBeNull()
    editor.destroy()
    unregister()
  })

  it('keeps injected picker Tab in the continuous flow without committing its draft', async () => {
    const outsideCommitModes: Array<boolean | undefined> = []
    const StubCombobox = (props: EntityComboboxProps) => {
      outsideCommitModes.push(props.commitOnOutsidePress)
      return <EntityCombobox {...props} />
    }
    const { dictionary, editor, unregister } = createEditor({ entityCombobox: StubCombobox })
    await nextTick()
    await insertSceneHeading(editor)

    const originalPos = editor.state.doc.childCount - 1
    const original = () => editor.state.doc.child(originalPos)
    const childCount = editor.state.doc.childCount
    const ext = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '外',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(ext)
      fireEvent.click(ext)
    })
    await nextTick()
    await nextTick()

    const input = document.body.querySelector('.dl-entity-combobox-input') as HTMLInputElement
    expect(input).not.toBeNull()
    expect(outsideCommitModes.length).toBeGreaterThan(0)
    expect(outsideCommitModes.every((mode) => mode === false)).toBe(true)
    fireEvent.change(input, { target: { value: '注入器未保存地点' } })
    fireEvent.keyDown(input, { key: 'Tab' })
    await nextTick()
    await nextTick()

    expect(original().type.name).toBe('sceneHeading')
    expect(original().attrs.intExt).toBe('EXT')
    expect(original().attrs.locationId).toBeNull()
    expect(original().textContent).not.toContain('注入器未保存地点')
    expect(dictionary.getLocations()).toHaveLength(2)
    expect(editor.state.doc.childCount).toBe(childCount)
    expect(editor.view.dom.querySelector('[aria-label="时段"]')).not.toBeNull()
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
