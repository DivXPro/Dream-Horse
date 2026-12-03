import { describe, expect, it, vi, afterEach } from 'vitest'
import { act } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import {
  createMemoryEntityDictionary,
  createMemoryEntityStore,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { CharacterId, DramaPrimaryLanguage, SetId } from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import { setScriptLanguage } from '../i18n/index.js'
import { CharacterCueEditor } from '../extensions/heading-editor/CharacterCueEditor.js'
import { applySceneHeadingFields } from '../extensions/heading-editor/apply-fields.js'
import { EntityCombobox } from '../extensions/heading-editor/EntityCombobox.js'
import { OptionSelect } from '../extensions/heading-editor/OptionSelect.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Popup items render through a Portal into document.body. */
const popupItems = () =>
  Array.from(document.body.querySelectorAll('.dl-option-item')).map(
    (item) => item.textContent,
  )

const popupInput = () =>
  document.body.querySelector('.dl-entity-combobox-input') as HTMLInputElement

/** Wait for the async-mounting popup and return its search input. */
const findPopupInput = () =>
  screen.findByLabelText(/搜索/) as Promise<HTMLInputElement>

function createEditor(primaryLanguage?: DramaPrimaryLanguage) {
  const session = createDramaSession(seedFeatureFilm(), primaryLanguage)
  const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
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

/**
 * Collect the stored `{ characterId, text }` of every `characterCue` node in
 * the document. Rename/deletion must only change how the cue is *displayed*:
 * the stored identity and text keep pointing at the original character.
 */
function collectCharacterCues(editor: Editor): { characterId: unknown; text: string }[] {
  const cues: { characterId: unknown; text: string }[] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'characterCue') {
      cues.push({ characterId: node.attrs.characterId, text: node.textContent })
    }
    return true
  })
  return cues
}

/** Mount an imperative editor and return its rendered scene-heading DOM node. */
async function mountHeadingView(primaryLanguage?: DramaPrimaryLanguage) {
  const { session, dictionary, editor } = createEditor(primaryLanguage)
  await nextTick()
  const heading = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement
  return { session, dictionary, editor, heading }
}

describe('EntityCombobox', () => {
  it.each(['sets', 'characters'] as const)(
    'renders a decorative search icon in the %s picker search box',
    async (kind) => {
      render(
        <EntityCombobox
          dictionary={createMemoryEntityDictionary(seedFeatureFilmEntities())}
          kind={kind}
          value={null}
          onChange={() => {}}
          onClose={() => {}}
          defaultOpen
        />,
      )

      const input = await findPopupInput()
      const icon = input.previousElementSibling
      expect(icon).toHaveClass('dl-option-search-icon')
      expect(icon).toHaveAttribute('aria-hidden', 'true')
    },
  )

  it.each([
    ['林萧', 'character_001'],
    ['林', 'character_001'],
    ['全新角色', null],
  ])('confirms the best character match or a fresh name for %s', async (draft, id) => {
    const dictionary = createMemoryEntityDictionary({
      characters: {
        character_contains: {
          id: 'character_contains',
          name: '小林萧',
          color: 'amber',
          createdAt: 0,
        },
        ...seedFeatureFilmEntities().characters,
      },
    })
    const onChange = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="characters"
        value={null}
        onChange={onChange}
        onClose={() => {}}
        defaultOpen
      />,
    )
    await userEvent.type(popupInput(), draft)
    if (draft === '林') expect(popupItems()).toEqual(['林萧', '小林萧', '创建「林」'])
    await userEvent.keyboard('{Enter}')
    expect(onChange).toHaveBeenCalledExactlyOnceWith(id ? { id } : { name: draft })
  })

  it('allows explicitly choosing to create a character despite a prefix match', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="characters"
        value={null}
        onChange={onChange}
        onClose={() => {}}
        defaultOpen
      />,
    )
    fireEvent.change(popupInput(), { target: { value: '林' } })
    await userEvent.click(screen.getByRole('option', { name: '创建「林」' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ name: '林' })
  })

  it('keeps the plain-text trigger and opens a popup with a search input and all entries', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="sets"
        value={{ id: 'set_001' }}
        onChange={() => {}}
        onClose={() => {}}
        defaultOpen
      />,
    )

    // The trigger resolves the id to its name; the search input opens empty
    // (the current value is not pre-filled) with the full entry list.
    expect(screen.getByLabelText('布景')).toHaveTextContent('旧货码头')
    expect(popupInput()).toHaveValue('')
    expect(popupItems()).toEqual(['旧货码头', '茶馆后门'])
  })

  it('filters the popup by typed text and offers creating an unknown name', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="sets"
        value={null}
        onChange={() => {}}
        onClose={() => {}}
        defaultOpen
      />,
    )

    fireEvent.change(popupInput(), { target: { value: '茶馆' } })
    expect(popupItems()).toEqual(['创建「茶馆」', '茶馆后门'])

    fireEvent.change(popupInput(), { target: { value: '茶馆后门' } })
    expect(popupItems()).toEqual(['茶馆后门'])
  })

  it('commits { id } when an entry is clicked', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    const onClose = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="sets"
        value={null}
        onChange={onChange}
        onClose={onClose}
        defaultOpen
      />,
    )

    const items = document.body.querySelectorAll('.dl-option-item')
    await userEvent.click(items[1] as HTMLElement)
    expect(onChange).toHaveBeenLastCalledWith({ id: 'set_002' })
    expect(onClose).toHaveBeenCalled()
  })

  it('commits { name } when Enter is pressed on a fresh name (the create item)', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="sets"
        value={null}
        onChange={onChange}
        onClose={() => {}}
        defaultOpen
      />,
    )

    fireEvent.change(popupInput(), { target: { value: '新码头' } })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.keyDown(popupInput(), { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith({ name: '新码头' })
  })

  it('commits the typed text on outside press; an empty input reports null', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="sets"
        value={null}
        onChange={onChange}
        onClose={() => {}}
        defaultOpen
      />,
    )

    // Typing alone must not mint an entity per keystroke.
    fireEvent.change(popupInput(), { target: { value: '茶馆后门 ' } })
    expect(onChange).not.toHaveBeenCalled()
    // Outside press commits, trimming and matching the existing entry.
    fireEvent.pointerDown(document.body)
    expect(onChange).toHaveBeenLastCalledWith({ id: 'set_002' })
  })

  it('commits null when the input is cleared and the popup is dismissed', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="sets"
        value={{ id: 'set_001' }}
        onChange={onChange}
        onClose={() => {}}
        defaultOpen
      />,
    )

    fireEvent.change(popupInput(), { target: { value: '' } })
    fireEvent.pointerDown(document.body)
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('Esc cancels: reports nothing and closes', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    const onClose = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="sets"
        value={{ id: 'set_001' }}
        onChange={onChange}
        onClose={onClose}
        defaultOpen
      />,
    )

    fireEvent.change(popupInput(), { target: { value: '新码头' } })
    fireEvent.keyDown(popupInput(), { key: 'Escape' })

    expect(onChange).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
})

describe('picker Tab confirmation', () => {
  it('OptionSelect ignores the initial focus but confirms an option reached by keyboard', async () => {
    const onChange = vi.fn()
    const onClose = vi.fn()
    const onTab = vi.fn()
    render(
      <OptionSelect
        options={[{ value: 'INT', label: '内' }, { value: 'EXT', label: '外' }]}
        value=""
        ariaLabel="内景/外景"
        onChange={onChange}
        onClose={onClose}
        onTab={onTab}
        placeholder="内/外"
      />,
    )
    const first = await screen.findByRole('option', { name: '内' })
    const ext = screen.getByRole('option', { name: '外' })
    fireEvent.keyDown(first, { key: 'Tab' })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    fireEvent.keyDown(ext, { key: 'Tab' })
    expect(onChange).toHaveBeenCalledExactlyOnceWith('EXT')
    expect(onTab).toHaveBeenCalledTimes(2)
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each([
    ['茶馆后门 ', { id: 'set_002' }],
    ['新码头', { name: '新码头' }],
    ['   ', null],
  ])('confirms only the typed set value on Tab for %j', (draft, expected) => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    const onClose = vi.fn()
    const onTab = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="sets"
        value={null}
        onChange={onChange}
        onClose={onClose}
        onTab={onTab}
        placeholder="布景"
        defaultOpen
      />,
    )
    fireEvent.change(popupInput(), { target: { value: draft } })
    fireEvent.keyDown(popupInput(), { key: 'Tab' })
    expect(onTab).toHaveBeenCalledTimes(1)
    if (expected) expect(onChange).toHaveBeenCalledExactlyOnceWith(expected)
    else expect(onChange).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(dictionary.getSets()).toHaveLength(2)
  })

  it('uses a keyboard-selected set instead of the typed prefix on Tab', async () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    const onTab = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="sets"
        value={null}
        onChange={onChange}
        onClose={() => {}}
        onTab={onTab}
        defaultOpen
      />,
    )
    await userEvent.type(popupInput(), '茶馆')
    await userEvent.keyboard('{ArrowDown}{Tab}')
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ id: 'set_002' })
    expect(onTab).toHaveBeenCalledTimes(1)
  })
})

describe('SceneHeadingView segments', () => {
  afterEach(() => setScriptLanguage('zh-CN'))

  it('keeps a legacy set name unlinked when another field is changed', async () => {
    const { editor, dictionary, heading } = await mountHeadingView()
    try {
      act(() => {
        editor.commands.command(({ tr }) => {
          tr.setNodeMarkup(0, undefined, { ...tr.doc.firstChild!.attrs, setId: null })
          return true
        })
      })
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[2]!)
      await userEvent.click(await screen.findByRole('option', { name: '日', exact: true }))
      expect(editor.state.doc.firstChild!.attrs).toMatchObject({ setId: null, timeOfDay: '日' })
      expect(editor.state.doc.firstChild!.textContent).toContain('旧货码头')
      expect(dictionary.getSets()).toHaveLength(2)
    } finally {
      editor.destroy()
    }
  })

  it('confirms a set edit on Tab and cancels the next draft on Esc without adding blocks', async () => {
    const { editor, dictionary, heading } = await mountHeadingView()
    try {
      const { sceneId, blockId } = editor.state.doc.firstChild!.attrs
      const count = editor.state.doc.childCount
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[1]!)
      await nextTick()
      fireEvent.change(popupInput(), { target: { value: '茶馆后门' } })
      fireEvent.keyDown(popupInput(), { key: 'Tab' })
      await nextTick()

      expect(editor.state.doc.childCount).toBe(count)
      const saved = editor.state.doc.firstChild!
      expect(saved.type.name).toBe('sceneHeading')
      expect(saved.attrs).toMatchObject({ sceneId, blockId, setId: 'set_002' })
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[1]!)
      await nextTick()
      fireEvent.change(popupInput(), { target: { value: '取消地点' } })
      fireEvent.keyDown(popupInput(), { key: 'Escape' })
      await nextTick()

      expect(editor.state.doc.childCount).toBe(count)
      expect(editor.state.doc.firstChild!.eq(saved)).toBe(true)
      expect(dictionary.getSets()).toHaveLength(2)
      expect(document.body.querySelector('.dl-option-popup')).toBeNull()
    } finally {
      editor.destroy()
    }
  })

  it('keeps scene labels and options in the drama language when the editor UI changes', async () => {
    setScriptLanguage('en')
    const { editor, heading } = await mountHeadingView('fr')
    try {
      const segments = () => heading.querySelectorAll('.dl-heading-segment')
      expect(segments()[0]!.textContent).toBe('INT.')
      expect(segments()[2]!.textContent).toBe('NUIT')
      expect(heading.querySelector('.dl-heading-sep')?.textContent).toBe(' ')

      act(() => setScriptLanguage('zh-CN'))
      act(() => fireEvent.click(segments()[0]!))
      await nextTick()
      expect(popupItems()).toEqual(['INT.', 'EXT.', 'INT./EXT.', 'EXT./INT.'])
    } finally {
      editor.destroy()
    }
  })

  it('updates an open heading picker when the drama primary language changes', async () => {
    const { session, editor, heading } = await mountHeadingView('zh-CN')
    try {
      const before = editor.state.doc.toJSON()
      const segments = () => heading.querySelectorAll('.dl-heading-segment')
      act(() => fireEvent.click(segments()[0]!))
      await nextTick()
      expect(popupItems()).toEqual(['内', '外', '内外', '外内'])

      act(() => session.setPrimaryLanguage('en'))

      expect(popupItems()).toEqual(['INT', 'EXT', 'INT/EXT', 'EXT/INT'])
      expect(segments()[1]!.textContent).toBe('NIGHT')
      expect(editor.state.doc.toJSON()).toEqual(before)
    } finally {
      editor.destroy()
    }
  })

  it('renders English time and I/O labels without changing stored values', async () => {
    setScriptLanguage('en')
    const { editor, heading } = await mountHeadingView()

    const segments = heading.querySelectorAll('.dl-heading-segment')
    expect(segments[0]!.textContent).toBe('INT')
    expect(segments[2]!.textContent).toBe('NIGHT')

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.timeOfDay).toBe('夜')
    expect(node.attrs.intExt).toBe('INT')
    editor.destroy()
  })

  it('offers EXT/INT in English and stores the canonical EXT_INT value', async () => {
    setScriptLanguage('en')
    const { editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[0]!)
    })
    await nextTick()
    expect(popupItems()).toEqual(['INT', 'EXT', 'INT/EXT', 'EXT/INT'])
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === 'EXT/INT',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(option)
      fireEvent.click(option)
    })
    await nextTick()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.intExt).toBe('EXT_INT')
    expect(node.textContent).toBe('外内. 旧货码头 - 夜')
    editor.destroy()
  })

  it('localizes the time-of-day picker while storing the Chinese value', async () => {
    setScriptLanguage('en')
    const { editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[2]!)
    })
    await nextTick()
    expect(popupItems()).toEqual([
      'DAY',
      'NIGHT',
      'DUSK',
      'DAWN',
      'MORNING',
      'AFTERNOON',
      'CONTINUOUS',
      'LATER',
      'MOMENTS LATER',
      'SAME TIME',
    ])
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === 'DAY',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(option)
      fireEvent.click(option)
    })
    await nextTick()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.timeOfDay).toBe('日')
    expect(heading.querySelectorAll('.dl-heading-segment')[2]!.textContent).toBe('DAY')
    editor.destroy()
  })

  // 相对时间标记(连续/稍后/片刻之后/同时)也在同一个时段的选项里:写入的是
  // canonical 中文值,显示跟随语言。
  it('picks a relative time marker and stores its canonical value', async () => {
    setScriptLanguage('en')
    const { editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[2]!)
    })
    await nextTick()
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === 'MOMENTS LATER',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(option)
      fireEvent.click(option)
    })
    await nextTick()

    const node = editor.state.doc.nodeAt(findFirstNodePos(editor, 'sceneHeading'))!
    expect(node.attrs.timeOfDay).toBe('片刻之后')
    expect(heading.querySelectorAll('.dl-heading-segment')[2]!.textContent).toBe('MOMENTS LATER')
    editor.destroy()
  })

  // Agent 写出的时段是自由文本(「晨」). 展示层按档译成 MORNING,且选择器
  // 每个档只占一行(不会同时出现 MORNING 与 晨),存储值保持原样。
  it('presents a non-preset time as its translated bucket in the picker', async () => {
    setScriptLanguage('en')
    const { editor, heading, dictionary } = await mountHeadingView()
    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    act(() => {
      applySceneHeadingFields(
        editor,
        headingPos,
        { intExt: 'INT', set: { name: '旧货码头' }, timeOfDay: '晨' },
        dictionary,
      )
    })
    await nextTick()
    expect(heading.querySelectorAll('.dl-heading-segment')[2]!.textContent).toBe('MORNING')

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[2]!)
    })
    await nextTick()
    expect(popupItems()).toEqual([
      'DAY',
      'NIGHT',
      'DUSK',
      'DAWN',
      'MORNING',
      'AFTERNOON',
      'CONTINUOUS',
      'LATER',
      'MOMENTS LATER',
      'SAME TIME',
    ])

    const node = editor.state.doc.nodeAt(findFirstNodePos(editor, 'sceneHeading'))!
    expect(node.attrs.timeOfDay).toBe('晨')

    act(() => {
      fireEvent.keyDown(document.body, { key: 'Escape' })
    })
    await nextTick()
    editor.destroy()
  })

  it('shows three read-only segments and edits only the clicked one', async () => {
    const { editor, heading } = await mountHeadingView()

    const segments = heading.querySelectorAll('.dl-heading-segment')
    expect(segments).toHaveLength(3)
    expect(segments[0]!.textContent).toBe('内')
    expect(segments[1]!.textContent).toBe('旧货码头')
    expect(segments[2]!.textContent).toBe('夜')
    expect(document.body.querySelector('.dl-option-popup')).toBeNull()

    // Clicking the I/O segment opens only its option popup (portaled to
    // document.body, outside the rendered content); the set and time
    // segments stay as read-only text.
    act(() => {
      fireEvent.click(segments[0]!)
    })
    await nextTick()
    expect(heading.querySelector('.dl-option-select-trigger')).not.toBeNull()
    expect(document.body.querySelector('.dl-option-popup')).not.toBeNull()
    expect(heading.querySelector('.dl-option-popup')).toBeNull()
    expect(heading.querySelectorAll('.dl-heading-segment')).toHaveLength(2)
    editor.destroy()
  })

  it('applies an I/O change to attrs and keeps the raw set text', async () => {
    const { editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[0]!)
    })
    await nextTick()
    // Pick 外 (EXT) from the popup options. fireEvent (not userEvent) keeps
    // the synthetic mousedown away from ProseMirror's posAtCoords, which jsdom
    // cannot support; the pointerdown first is what Base UI's item click
    // requires to treat the click as a real mouse selection.
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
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
    // The set text is preserved (not canonicalized to the dictionary name).
    expect(node.textContent).toBe('外. 旧货码头 - 夜')
    // Picking an option closes the popup and ends the field's editing state.
    expect(document.body.querySelector('.dl-option-popup')).toBeNull()
    expect(heading.querySelectorAll('.dl-heading-segment')).toHaveLength(3)
    editor.destroy()
  })

  it('reuses an existing set when its entry is picked from the popup', async () => {
    const { dictionary, editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[1]!)
    })
    await nextTick()
    // The popup search input opens empty; filter and pick.
    expect(popupInput()).toHaveValue('')
    act(() => {
      fireEvent.input(popupInput(), { target: { value: '茶馆' } })
    })
    await nextTick()
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '茶馆后门',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(option)
      fireEvent.click(option)
    })
    await nextTick()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.setId).toBe('set_002')
    expect(dictionary.getSets()).toHaveLength(2)
    // Selecting an entry uses its dictionary name.
    expect(node.textContent).toBe('内. 茶馆后门 - 夜')
    editor.destroy()
  })

  it('places the caret at the heading end after a manual last-field pick', async () => {
    const { editor, heading } = await mountHeadingView()
    const childCount = editor.state.doc.childCount
    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[2]!)
    })
    await nextTick()
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '日',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(option)
      fireEvent.click(option)
    })
    await nextTick()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const currentNode = editor.state.doc.nodeAt(headingPos)!
    expect(currentNode.attrs.timeOfDay).toBe('日')
    expect(editor.state.doc.childCount).toBe(childCount)
    expect(editor.state.selection.from).toBe(headingPos + currentNode.nodeSize - 1)
    editor.destroy()
  })

  it('places the caret at the end of the raw heading text when the tail is clicked', async () => {
    const { editor, heading } = await mountHeadingView()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const nodeSize = editor.state.doc.nodeAt(headingPos)!.nodeSize
    const tail = heading.querySelector('.dl-heading-tail')!
    expect(tail).not.toBeNull()
    // Caret placement moved from mousedown to click: the overlay's text is
    // mouse-selectable now, and a bare mousedown may become a drag-selection.
    act(() => {
      fireEvent.mouseDown(tail)
      fireEvent.click(tail)
    })
    await nextTick()

    expect(editor.state.selection.from).toBe(headingPos + nodeSize - 1)
    editor.destroy()
  })

  it('keeps the selection when a drag releases on the tail instead of placing a caret', async () => {
    const { editor, heading } = await mountHeadingView()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const nodeSize = editor.state.doc.nodeAt(headingPos)!.nodeSize
    const before = editor.state.selection.from
    const tail = heading.querySelector('.dl-heading-tail')!
    // Press on a segment, drag across the overlay, release on the tail: the
    // gesture reads as a drag (moved past the slop), so no caret is placed.
    const segment = heading.querySelector('.dl-heading-segment')!
    act(() => {
      fireEvent.mouseDown(segment, { clientX: 0, clientY: 0 })
      fireEvent.click(tail, { clientX: 40, clientY: 0 })
    })
    await nextTick()

    expect(editor.state.selection.from).toBe(before)
    expect(editor.state.selection.from).not.toBe(headingPos + nodeSize - 1)
    editor.destroy()
  })

  it('upserts a new set when a fresh name is created from the popup', async () => {
    const { dictionary, editor, heading } = await mountHeadingView()

    act(() => {
      fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[1]!)
    })
    await nextTick()
    act(() => {
      fireEvent.input(popupInput(), { target: { value: '新码头' } })
    })
    await nextTick()
    const create = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '创建「新码头」',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(create)
      fireEvent.click(create)
    })
    await nextTick()

    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    const setId = node.attrs.setId as SetId
    expect(setId).toMatch(/^set_/)
    expect(setId).not.toBe('set_001')
    expect(dictionary.getSet(setId)?.name).toBe('新码头')
    expect(dictionary.getSets()).toHaveLength(3)
    expect(node.textContent).toBe('内. 新码头 - 夜')
    editor.destroy()
  })
})

describe('placeholder segments', () => {
  it.each([
    [undefined, ['内/外', '布景', '时段']],
    ['en', ['Int/Ext', 'Set', 'Time']],
  ] as const)('renders blank heading placeholders for drama language %s', async (language, labels) => {
    const { editor } = await mountHeadingView(language)

    act(() => {
      editor.commands.insertContentAt(0, { type: 'sceneHeading' })
    })
    await nextTick()

    const blank = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement
    const segments = blank.querySelectorAll('.dl-heading-segment')
    expect(Array.from(segments).map((segment) => segment.textContent)).toEqual(labels)
    segments.forEach((segment) => {
      expect(segment.classList.contains('dl-heading-segment-placeholder')).toBe(true)
    })
    editor.destroy()
  })

  it('renders placeholders per field: filled fields keep their value', async () => {
    const { editor } = await mountHeadingView()

    // Unparsed text: the heading is not blank (I/O keeps its default label)
    // but set and time have no value and get placeholders.
    act(() => {
      editor.commands.insertContentAt(0, {
        type: 'sceneHeading',
        content: [{ type: 'text', text: '旧货码头' }],
      })
    })
    await nextTick()

    const heading = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement
    const segments = heading.querySelectorAll('.dl-heading-segment')
    expect(segments).toHaveLength(3)
    expect(segments[0]!.textContent).toBe('内')
    expect(segments[0]!.classList.contains('dl-heading-segment-placeholder')).toBe(false)
    expect(segments[1]!.textContent).toBe('布景')
    expect(segments[1]!.classList.contains('dl-heading-segment-placeholder')).toBe(true)
    expect(segments[2]!.textContent).toBe('时段')
    expect(segments[2]!.classList.contains('dl-heading-segment-placeholder')).toBe(true)
    editor.destroy()
  })

  it('clicking a placeholder segment opens its editor', async () => {
    const { editor } = await mountHeadingView()

    act(() => {
      editor.commands.insertContentAt(0, { type: 'sceneHeading' })
    })
    await nextTick()
    const blank = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement

    act(() => {
      fireEvent.click(blank.querySelectorAll('.dl-heading-segment')[2]!)
    })
    await nextTick()
    expect(document.body.querySelector('.dl-option-popup')).not.toBeNull()
    editor.destroy()
  })

  it('keeps the placeholder look on the trigger while the popup is open', async () => {
    const { editor } = await mountHeadingView()

    act(() => {
      editor.commands.insertContentAt(0, { type: 'sceneHeading' })
    })
    await nextTick()
    const blank = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement

    // Time-of-day has no value: its trigger keeps the placeholder text and
    // class, and carries data-popup-open while the popup is open. (Re-query
    // the heading: the click may have re-created the node view DOM.)
    act(() => {
      fireEvent.click(blank.querySelectorAll('.dl-heading-segment')[2]!)
    })
    await nextTick()
    const heading = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement
    const trigger = heading.querySelector('.dl-option-select-trigger') as HTMLElement
    expect(trigger.textContent).toBe('时段')
    expect(trigger.classList.contains('dl-heading-segment-placeholder')).toBe(true)
    expect(trigger.hasAttribute('data-popup-open')).toBe(true)
    editor.destroy()
  })

  it('keeps the I/O placeholder when the popup opens on a blank heading', async () => {
    const { editor } = await mountHeadingView()

    act(() => {
      editor.commands.insertContentAt(0, { type: 'sceneHeading' })
    })
    await nextTick()
    const blank = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement

    // The attr's 'INT' default must not leak into the trigger of a blank
    // heading: it shows the placeholder until the user actually picks.
    act(() => {
      fireEvent.click(blank.querySelectorAll('.dl-heading-segment')[0]!)
    })
    await nextTick()
    const heading = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement
    const trigger = heading.querySelector('.dl-option-select-trigger') as HTMLElement
    expect(trigger.textContent).toBe('内/外')
    expect(trigger.classList.contains('dl-heading-segment-placeholder')).toBe(true)

    // Picking applies even without a set: intExt lands in the attrs and
    // the other two fields keep their placeholders.
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '外',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(option)
      fireEvent.click(option)
    })
    await nextTick()
    const updated = editor.view.dom.querySelector('.dl-scene-heading') as HTMLElement
    expect(Array.from(updated.querySelectorAll('.dl-heading-segment')).map((s) => s.textContent)).toEqual(['外', '布景', '时段'])
    const headingPos = findFirstNodePos(editor, 'sceneHeading')
    const node = editor.state.doc.nodeAt(headingPos)!
    expect(node.attrs.intExt).toBe('EXT')
    expect(node.attrs.setId).toBeNull()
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

    // The trigger shows the current character; the popup opens on click
    // (asynchronously — wait a tick for it to mount).
    expect(screen.getByLabelText('角色')).toHaveTextContent('林萧')
    await userEvent.click(screen.getByLabelText('角色'))
    await nextTick()
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '林萧',
    ) as HTMLElement
    await userEvent.click(option)
    await nextTick()

    const updated = editor.state.doc.nodeAt(cuePos)!
    expect(updated.attrs.characterId).toBe('character_001')
    expect(dictionary.getCharacters()).toHaveLength(2)
    expect(updated.textContent).toBe('林萧')
    editor.destroy()
  })

  it('upserts a new character when a fresh name is created from the popup', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')
    const node = editor.state.doc.nodeAt(cuePos)!
    render(
      <CharacterCueEditor node={node} getPos={() => cuePos} editor={editor} dictionary={dictionary} />,
    )

    await userEvent.click(screen.getByLabelText('角色'))
    fireEvent.change(await findPopupInput(), { target: { value: '阿纳托利' } })
    const create = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '创建「阿纳托利」',
    ) as HTMLElement
    await userEvent.click(create)
    await nextTick()

    const updated = editor.state.doc.nodeAt(cuePos)!
    const characterId = updated.attrs.characterId as CharacterId
    expect(characterId).toMatch(/^character_/)
    expect(characterId).not.toBe('character_001')
    expect(dictionary.getCharacter(characterId)?.name).toBe('阿纳托利')
    expect(dictionary.getCharacters()).toHaveLength(3)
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

    // Clearing the search input and dismissing must not commit a null
    // character (that would leave the committed value out of step with the
    // node).
    await userEvent.click(screen.getByLabelText('角色'))
    fireEvent.change(await findPopupInput(), { target: { value: '' } })
    fireEvent.pointerDown(document.body)
    await nextTick()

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

    expect(screen.getByLabelText('角色')).toHaveTextContent('林萧')
    const updated = editor.state.doc.nodeAt(cuePos)!
    expect(updated.attrs.characterId).toBe('character_001')
    expect(updated.textContent).toBe('林萧')
    editor.destroy()
  })
})

describe('CharacterCueView', () => {
  /** Mount an imperative editor and return its rendered character-cue DOM node. */
  async function mountCueView() {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cue = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement
    return { dictionary, editor, cue }
  }

  it('renders the character name as a segment and keeps the raw text transparent', async () => {
    const { editor, cue } = await mountCueView()

    const segment = cue.querySelector('.dl-heading-segment') as HTMLElement
    expect(segment.textContent).toBe('林萧')
    expect(segment.classList.contains('dl-heading-segment-placeholder')).toBe(false)
    const content = cue.querySelector('.dl-character-cue-content') as HTMLElement
    expect(content.style.color).toBe('transparent')
    editor.destroy()
  })

  it('re-renders every character cue with the latest dictionary name after rename', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cues = () =>
      Array.from(editor.view.dom.querySelectorAll('.dl-character-cue .dl-heading-segment'))
    expect(cues().map((cue) => cue.textContent)).toEqual(['林萧', '林萧'])

    act(() => {
      dictionary.upsertCharacter({
        id: 'character_001',
        name: '萧林',
        color: 'amber',
        createdAt: 0,
      })
    })
    await nextTick()

    expect(cues().map((cue) => cue.textContent)).toEqual(['萧林', '萧林'])
    // Display only: the rename must not rewrite the document. Both cues keep
    // their original character id and stored text.
    expect(collectCharacterCues(editor)).toEqual([
      { characterId: 'character_001', text: '林萧' },
      { characterId: 'character_001', text: '林萧' },
    ])
    editor.destroy()
  })

  it('keeps the cue and dialogue but shows an unknown character after deletion', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()

    act(() => {
      dictionary.deleteCharacter('character_001')
    })
    await nextTick()

    const cues = Array.from(
      editor.view.dom.querySelectorAll('.dl-character-cue .dl-heading-segment'),
    )
    expect(cues.map((cue) => cue.textContent)).toEqual(['未知角色', '未知角色'])
    expect(
      Array.from(editor.view.dom.querySelectorAll('[data-block-type="dialogue"]')).map(
        (dialogue) => dialogue.textContent,
      ),
    ).toEqual(['我被跟踪了。', '再会。'])
    // Display only: deletion resolves to the unknown placeholder at render
    // time; the two cues keep their original id and stored text so a
    // re-associated character still matches them.
    expect(collectCharacterCues(editor)).toEqual([
      { characterId: 'character_001', text: '林萧' },
      { characterId: 'character_001', text: '林萧' },
    ])
    editor.destroy()
  })

  it('renders a blank cue as a placeholder segment', async () => {
    const { editor } = await mountCueView()

    act(() => {
      editor.commands.insertContentAt(0, { type: 'characterCue' })
    })
    await nextTick()

    const blank = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement
    const segment = blank.querySelector('.dl-heading-segment') as HTMLElement
    expect(segment.textContent).toBe('角色')
    expect(segment.classList.contains('dl-heading-segment-placeholder')).toBe(true)
    editor.destroy()
  })

  it('clicking the segment opens the picker popup', async () => {
    const { editor, cue } = await mountCueView()

    act(() => {
      fireEvent.click(cue.querySelector('.dl-heading-segment')!)
    })
    await nextTick()

    expect(document.body.querySelector('.dl-option-popup')).not.toBeNull()
    const trigger = cue.querySelector('.dl-option-select-trigger') as HTMLElement
    expect(trigger.textContent).toBe('林萧')
    expect(trigger.hasAttribute('data-popup-open')).toBe(true)
    editor.destroy()
  })

  it('keeps the placeholder look on the trigger while the popup is open on a blank cue', async () => {
    const { editor } = await mountCueView()

    act(() => {
      editor.commands.insertContentAt(0, { type: 'characterCue' })
    })
    await nextTick()
    const blank = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement

    act(() => {
      fireEvent.click(blank.querySelector('.dl-heading-segment')!)
    })
    await nextTick()

    const cue = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement
    const trigger = cue.querySelector('.dl-option-select-trigger') as HTMLElement
    expect(trigger.textContent).toBe('角色')
    expect(trigger.classList.contains('dl-heading-segment-placeholder')).toBe(true)
    expect(trigger.hasAttribute('data-popup-open')).toBe(true)
    editor.destroy()
  })

  it('picking a character applies it and swaps back to the read-only segment', async () => {
    const { dictionary, editor } = await mountCueView()

    act(() => {
      editor.commands.insertContentAt(0, { type: 'characterCue' })
    })
    await nextTick()
    const blank = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement

    act(() => {
      fireEvent.click(blank.querySelector('.dl-heading-segment')!)
    })
    await nextTick()
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '林萧',
    ) as HTMLElement
    act(() => {
      fireEvent.pointerDown(option)
      fireEvent.click(option)
    })
    await nextTick()

    // Re-query: the pick may have re-created the node view DOM.
    const cue = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement
    const segment = cue.querySelector('.dl-heading-segment') as HTMLElement
    expect(segment.textContent).toBe('林萧')
    expect(segment.classList.contains('dl-heading-segment-placeholder')).toBe(false)

    const cuePos = findFirstNodePos(editor, 'characterCue')
    const node = editor.state.doc.nodeAt(cuePos)!
    expect(node.attrs.characterId).toBe('character_001')
    expect(node.textContent).toBe('林萧')
    expect(dictionary.getCharacters()).toHaveLength(2)
    editor.destroy()
  })
})
