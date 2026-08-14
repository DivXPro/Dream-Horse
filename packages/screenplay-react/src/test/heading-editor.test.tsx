import { describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/screenplay-core'
import type { CharacterId, LocationId } from '@dreamloom/screenplay-core'
import { createScriptEditor } from '../index.js'
import { CharacterCueEditor } from '../extensions/heading-editor/CharacterCueEditor.js'
import { EntityCombobox } from '../extensions/heading-editor/EntityCombobox.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Popup items render through a Portal (document.body in standalone renders). */
const popupItems = () =>
  Array.from(document.body.querySelectorAll('.dl-option-item')).map(
    (item) => item.textContent,
  )

function createEditor() {
  const session = createWorkspaceSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    dictionary,
    element: document.createElement('div'),
  })
  return { session, dictionary, editor }
}

function findFirstNodePos(editor: Editor, type: string): number {
  let found = -1
  editor.state.doc.descendants((node, nodePos) => {
    if (found === -1 && node.type.name === type) {
      found = nodePos
      return false
    }
    return true
  })
  if (found === -1) throw new Error(`no ${type} node found`)
  return found
}

/** Mount an imperative editor and return its rendered scene-heading DOM node. */
async function mountHeadingView() {
  const { session, dictionary, editor } = createEditor()
  await nextTick()
  const heading = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement
  return { dictionary, editor, heading }
}

describe('EntityCombobox', () => {
  it('opens a popup listing all dictionary entries and resolves an id to its name', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="locations"
        value={{ id: 'location_001' }}
        onChange={() => {}}
      />,
    )

    expect(screen.getByLabelText('地点')).toHaveValue('旧货码头')
    expect(popupItems()).toEqual(['旧货码头', '茶馆后门'])
  })

  it('filters the popup by typed text and offers creating an unknown name', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    render(
      <EntityCombobox dictionary={dictionary} kind="locations" value={null} onChange={() => {}} />,
    )
    const input = screen.getByLabelText('地点')

    fireEvent.change(input, { target: { value: '茶馆' } })
    expect(popupItems()).toEqual(['创建「茶馆」', '茶馆后门'])

    fireEvent.change(input, { target: { value: '茶馆后门' } })
    expect(popupItems()).toEqual(['茶馆后门'])
  })

  it('commits { id } when an entry is clicked', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    render(
      <EntityCombobox dictionary={dictionary} kind="locations" value={null} onChange={onChange} />,
    )

    const items = document.body.querySelectorAll('.dl-option-item')
    await userEvent.click(items[1] as HTMLElement)
    expect(onChange).toHaveBeenLastCalledWith({ id: 'location_002' })
  })

  it('buffers typing and reports { id } or { name } only on commit (blur)', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    const { rerender } = render(
      <EntityCombobox dictionary={dictionary} kind="locations" value={null} onChange={onChange} />,
    )
    const input = screen.getByLabelText('地点')

    // Typing alone must not mint an entity per keystroke.
    fireEvent.change(input, { target: { value: '茶馆后门' } })
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith({ id: 'location_002' })

    rerender(
      <EntityCombobox
        dictionary={dictionary}
        kind="locations"
        value={{ name: '茶馆后门' }}
        onChange={onChange}
      />,
    )
    fireEvent.change(input, { target: { value: '新码头' } })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith({ name: '新码头' })

    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('trims whitespace before matching an existing entry', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    render(
      <EntityCombobox dictionary={dictionary} kind="locations" value={null} onChange={onChange} />,
    )
    const input = screen.getByLabelText('地点')

    fireEvent.change(input, { target: { value: '茶馆后门 ' } })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith({ id: 'location_002' })
  })

  it('Esc cancels: restores the committed value and reports nothing', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="locations"
        value={{ id: 'location_001' }}
        onChange={onChange}
      />,
    )
    const input = screen.getByLabelText('地点')

    fireEvent.change(input, { target: { value: '新码头' } })
    fireEvent.keyDown(input, { key: 'Escape' })

    expect(onChange).not.toHaveBeenCalled()
    expect(input).toHaveValue('旧货码头')
  })
})

describe('SceneHeadingView segments', () => {
  it('shows three read-only segments and edits only the clicked one', async () => {
    const { editor, heading } = await mountHeadingView()

    const segments = heading.querySelectorAll('.dl-heading-segment')
    expect(segments).toHaveLength(3)
    expect(segments[0]!.textContent).toBe('内')
    expect(segments[1]!.textContent).toBe('旧货码头')
    expect(segments[2]!.textContent).toBe('夜')
    expect(heading.querySelector('.dl-option-popup')).toBeNull()

    // Clicking the I/O segment opens only its option popup; the location and
    // time segments stay as read-only text.
    act(() => {
      fireEvent.click(segments[0]!)
    })
    await nextTick()
    expect(heading.querySelector('.dl-option-select-trigger')).not.toBeNull()
    expect(heading.querySelector('.dl-option-popup')).not.toBeNull()
    expect(heading.querySelectorAll('.dl-heading-segment')).toHaveLength(2)
    editor.destroy()
  })

  it('applies an I/O change to attrs and keeps the raw location text', async () => {
    const { editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[0]!)
    })
    await nextTick()
    // Pick 外 (EXT) from the popup options. fireEvent (not userEvent) keeps
    // the synthetic mousedown away from ProseMirror's posAtCoords, which jsdom
    // cannot support; the pointerdown first is what Base UI's item click
    // requires to treat the click as a real mouse selection.
    const option = Array.from(heading.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '外',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(option)
      fireEvent.click(option)
    })
    await nextTick()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.intExt).toBe('EXT')
    // The location text is preserved (not canonicalized to the dictionary name).
    expect(node.textContent).toBe('外. 旧货码头 - 夜')
    // Picking an option closes the popup and ends the field's editing state.
    expect(heading.querySelector('.dl-option-popup')).toBeNull()
    expect(heading.querySelectorAll('.dl-heading-segment')).toHaveLength(3)
    editor.destroy()
  })

  it('reuses an existing location when a matching name is committed on blur', async () => {
    const { dictionary, editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[1]!)
    })
    await nextTick()
    const input = heading.querySelector('input')!
    // React 19 onChange listens to the input event; blur commits the draft.
    act(() => {
      fireEvent.input(input, { target: { value: '茶馆后门' } })
    })
    await nextTick()
    act(() => {
      fireEvent.blur(input)
    })
    await nextTick()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.locationId).toBe('location_002')
    expect(dictionary.getLocations()).toHaveLength(2)
    // Selecting an entry uses its dictionary name.
    expect(node.textContent).toBe('内. 茶馆后门 - 夜')
    editor.destroy()
  })

  it('upserts a new location when a fresh name is committed on blur', async () => {
    const { dictionary, editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[1]!)
    })
    await nextTick()
    const input = heading.querySelector('input')!
    act(() => {
      fireEvent.input(input, { target: { value: '新码头' } })
    })
    await nextTick()
    act(() => {
      fireEvent.blur(input)
    })
    await nextTick()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    const locationId = node.attrs.locationId as LocationId
    expect(locationId).toMatch(/^location_/)
    expect(locationId).not.toBe('location_001')
    expect(dictionary.getLocation(locationId)?.name).toBe('新码头')
    expect(dictionary.getLocations()).toHaveLength(3)
    expect(node.textContent).toBe('内. 新码头 - 夜')
    editor.destroy()
  })
})

describe('CharacterCueEditor', () => {
  it('initializes from the character id and reuses an existing character by name', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')
    const node = editor.state.doc.nodeAt(cuePos)!
    render(
      <CharacterCueEditor node={node} getPos={() => cuePos} editor={editor} dictionary={dictionary} />,
    )

    expect(screen.getByLabelText('角色')).toHaveValue('林萧')

    fireEvent.change(screen.getByLabelText('角色'), { target: { value: '林萧' } })
    fireEvent.blur(screen.getByLabelText('角色'))
    await nextTick()

    const updated = editor.state.doc.nodeAt(cuePos)!
    expect(updated.attrs.characterId).toBe('character_001')
    expect(dictionary.getCharacters()).toHaveLength(1)
    expect(updated.textContent).toBe('林萧')
    editor.destroy()
  })

  it('upserts a new character when a fresh name is committed on blur', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')
    const node = editor.state.doc.nodeAt(cuePos)!
    render(
      <CharacterCueEditor node={node} getPos={() => cuePos} editor={editor} dictionary={dictionary} />,
    )

    fireEvent.change(screen.getByLabelText('角色'), { target: { value: '阿纳托利' } })
    fireEvent.blur(screen.getByLabelText('角色'))
    await nextTick()

    const updated = editor.state.doc.nodeAt(cuePos)!
    const characterId = updated.attrs.characterId as CharacterId
    expect(characterId).toMatch(/^character_/)
    expect(characterId).not.toBe('character_001')
    expect(dictionary.getCharacter(characterId)?.name).toBe('阿纳托利')
    expect(dictionary.getCharacters()).toHaveLength(2)
    expect(updated.textContent).toBe('阿纳托利')
    editor.destroy()
  })

  it('keeps the last character when the picker is cleared so a reopened editor does not diverge', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')
    const node = editor.state.doc.nodeAt(cuePos)!
    const { rerender } = render(
      <CharacterCueEditor node={node} getPos={() => cuePos} editor={editor} dictionary={dictionary} />,
    )

    // Clearing the field and blurring must not commit a null character (that
    // would leave the committed value out of step with the node).
    fireEvent.change(screen.getByLabelText('角色'), { target: { value: '' } })
    fireEvent.blur(screen.getByLabelText('角色'))

    // Re-opening the editor (a fresh mount, as when the node view re-enters
    // editing mode) restores the last committed character, never an empty field.
    rerender(
      <CharacterCueEditor
        key="reopened"
        node={node}
        getPos={() => cuePos}
        editor={editor}
        dictionary={dictionary}
      />,
    )

    expect(screen.getByLabelText('角色')).toHaveValue('林萧')
    const updated = editor.state.doc.nodeAt(cuePos)!
    expect(updated.attrs.characterId).toBe('character_001')
    expect(updated.textContent).toBe('林萧')
    editor.destroy()
  })
})
