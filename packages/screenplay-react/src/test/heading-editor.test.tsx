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
import { EntityPickerInput } from '../extensions/heading-editor/EntityPickerInput.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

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

describe('EntityPickerInput', () => {
  it('renders the dictionary entries as datalist suggestions and resolves an id to its name', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const { container } = render(
      <EntityPickerInput
        dictionary={dictionary}
        kind="locations"
        value={{ id: 'location_001' }}
        onChange={() => {}}
      />,
    )

    expect(screen.getByLabelText('地点')).toHaveValue('旧货码头')
    const datalist = container.querySelector('datalist')
    expect(datalist).not.toBeNull()
    const names = Array.from(datalist!.querySelectorAll('option')).map((option) => option.value)
    expect(names).toEqual(['旧货码头', '茶馆后门'])
  })

  it('buffers typing and reports { id } or { name } only on commit (blur/Enter)', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    const { rerender } = render(
      <EntityPickerInput dictionary={dictionary} kind="locations" value={null} onChange={onChange} />,
    )
    const input = screen.getByLabelText('地点')

    // Typing alone must not mint an entity per keystroke.
    fireEvent.change(input, { target: { value: '茶馆后门' } })
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith({ id: 'location_002' })

    rerender(
      <EntityPickerInput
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
      <EntityPickerInput dictionary={dictionary} kind="locations" value={null} onChange={onChange} />,
    )
    const input = screen.getByLabelText('地点')

    fireEvent.change(input, { target: { value: '茶馆后门 ' } })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenLastCalledWith({ id: 'location_002' })
  })
})

describe('SceneHeadingView segments', () => {
  it('shows three read-only segments and edits only the clicked one', async () => {
    const { editor, heading } = await mountHeadingView()

    const segments = heading.querySelectorAll('.dl-heading-segment')
    expect(segments).toHaveLength(3)
    expect(segments[0]!.textContent).toBe('内')
    expect(segments[1]!.textContent).toBe('旧货码头仓库')
    expect(segments[2]!.textContent).toBe('夜')
    expect(heading.querySelector('.dl-heading-editor-control')).toBeNull()

    // Clicking the I/O segment flips only it into a select; the location and
    // time segments stay as read-only text.
    act(() => {
      fireEvent.click(segments[0]!)
    })
    await nextTick()
    expect(heading.querySelector('select')).not.toBeNull()
    expect(heading.querySelectorAll('.dl-heading-segment')).toHaveLength(2)
    editor.destroy()
  })

  it('applies an I/O change to attrs and keeps the raw location text', async () => {
    const { editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[0]!)
    })
    await nextTick()
    const select = heading.querySelector('select')!
    act(() => {
      fireEvent.change(select, { target: { value: 'EXT' } })
    })
    await nextTick()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.intExt).toBe('EXT')
    // The location text is preserved (not canonicalized to the dictionary name).
    expect(node.textContent).toBe('外. 旧货码头仓库 - 夜')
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
