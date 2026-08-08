import { describe, expect, it, vi } from 'vitest'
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
import { SceneHeadingEditor } from '../extensions/heading-editor/SceneHeadingEditor.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createWorkspaceSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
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

async function renderSceneHeadingEditor() {
  const { session, dictionary, editor } = createEditor()
  await nextTick()
  const headingPos = findFirstNodePos(editor, 'sceneHeading')
  const node = editor.state.doc.nodeAt(headingPos)!
  render(
    <SceneHeadingEditor
      node={node}
      getPos={() => headingPos}
      editor={editor}
      dictionary={dictionary}
      session={session}
    />,
  )
  return { dictionary, editor, headingPos }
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

describe('SceneHeadingEditor', () => {
  it('initializes the selects and location picker from the node attrs', async () => {
    const { editor, headingPos } = await renderSceneHeadingEditor()
    const node = editor.state.doc.nodeAt(headingPos)!

    expect(node.attrs.intExt).toBe('INT')
    expect(screen.getByLabelText('内景/外景')).toHaveValue('INT')
    expect(screen.getByLabelText('时段')).toHaveValue('夜')
    expect(screen.getByLabelText('地点')).toHaveValue('旧货码头')
    editor.destroy()
  })

  it('applies int-ext and time-of-day changes to the node attrs and text', async () => {
    const { editor, headingPos } = await renderSceneHeadingEditor()
    const user = userEvent.setup()

    await user.selectOptions(screen.getByLabelText('内景/外景'), 'EXT')
    await user.selectOptions(screen.getByLabelText('时段'), '日')
    await nextTick()

    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.intExt).toBe('EXT')
    expect(node.attrs.timeOfDay).toBe('日')
    expect(node.textContent).toBe('外. 旧货码头 - 日')
    editor.destroy()
  })

  it('reuses an existing location when a matching name is committed on blur', async () => {
    const { dictionary, editor, headingPos } = await renderSceneHeadingEditor()

    fireEvent.change(screen.getByLabelText('地点'), { target: { value: '茶馆后门' } })
    fireEvent.blur(screen.getByLabelText('地点'))
    await nextTick()

    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.locationId).toBe('location_002')
    expect(dictionary.getLocations()).toHaveLength(2)
    expect(node.textContent).toBe('内. 茶馆后门 - 夜')
    editor.destroy()
  })

  it('upserts a new location when a fresh name is committed on blur', async () => {
    const { dictionary, editor, headingPos } = await renderSceneHeadingEditor()

    fireEvent.change(screen.getByLabelText('地点'), { target: { value: '新码头' } })
    fireEvent.blur(screen.getByLabelText('地点'))
    await nextTick()

    const node = editor.state.doc.nodeAt(headingPos)!
    const locationId = node.attrs.locationId as LocationId
    expect(locationId).toMatch(/^location_/)
    expect(locationId).not.toBe('location_001')
    expect(dictionary.getLocation(locationId)?.name).toBe('新码头')
    expect(dictionary.getLocations()).toHaveLength(3)
    expect(node.textContent).toBe('内. 新码头 - 夜')
    editor.destroy()
  })

  it('keeps the last location when the picker is cleared so later edits still apply', async () => {
    const { editor, headingPos } = await renderSceneHeadingEditor()
    const user = userEvent.setup()

    // Clearing the picker and blurring must not set the location to null
    // (that would early-return in apply and poison every later edit).
    fireEvent.change(screen.getByLabelText('地点'), { target: { value: '' } })
    fireEvent.blur(screen.getByLabelText('地点'))
    await user.selectOptions(screen.getByLabelText('时段'), '日')
    await nextTick()

    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.locationId).toBe('location_001')
    expect(node.textContent).toBe('内. 旧货码头 - 日')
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
