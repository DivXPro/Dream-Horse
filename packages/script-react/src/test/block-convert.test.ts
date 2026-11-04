import { describe, expect, it } from 'vitest'
import { TextSelection } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import {
  createMemoryEntityStore,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import { resolvedBlockText } from '../extensions/block-convert.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createDramaSession(seedFeatureFilm())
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

type Editor = ReturnType<typeof createScriptEditor>

function blocks(editor: Editor): { pos: number; node: PMNode }[] {
  const out: { pos: number; node: PMNode }[] = []
  editor.state.doc.forEach((node, pos) => out.push({ pos, node }))
  return out
}

function selectBlocks(editor: Editor, firstIndex: number, lastIndex: number) {
  const all = blocks(editor)
  const from = all[firstIndex]!.pos + 1
  const last = all[lastIndex]!
  const to = last.pos + last.node.nodeSize - 1
  editor.commands.setTextSelection(TextSelection.create(editor.state.doc, from, to))
}

describe('block format conversion', () => {
  it('prose → prose keeps the text and inline mention atoms', async () => {
    const { editor } = createEditor()
    await nextTick()
    // Append a mention to the first action block.
    const action = blocks(editor).find((b) => b.node.type.name === 'action')!
    editor.commands.insertContentAt(action.pos + action.node.nodeSize - 1, [
      { type: 'characterMention', attrs: { characterId: 'character_001' } },
    ])
    await nextTick()

    const index = blocks(editor).findIndex((b) => b.node.type.name === 'action')
    selectBlocks(editor, index, index)
    editor.commands.convertBlocksToFormat('dialogue')
    await nextTick()

    const converted = editor.state.doc.child(index)
    expect(converted.type.name).toBe('dialogue')
    const mention = converted.content.content.find(
      (child) => child.type.name === 'characterMention',
    )
    expect(mention?.attrs.characterId).toBe('character_001')
    editor.destroy()
  })

  it('prose → prose keeps both character and prop mention atoms', async () => {
    const { editor } = createEditor()
    await nextTick()
    const action = blocks(editor).find((b) => b.node.type.name === 'action')!
    editor.commands.insertContentAt(action.pos + 1, [
      { type: 'text', text: '他拿出' },
      { type: 'characterMention', attrs: { characterId: 'character_001' } },
      { type: 'text', text: '又收起' },
      { type: 'propMention', attrs: { propId: 'prop_001', name: '怀表' } },
      { type: 'text', text: '。' },
    ])
    await nextTick()

    const index = blocks(editor).findIndex((b) => b.node.type.name === 'action')
    selectBlocks(editor, index, index)
    editor.commands.convertBlocksToFormat('dialogue')
    await nextTick()

    const converted = editor.state.doc.child(index)
    expect(converted.type.name).toBe('dialogue')
    const childTypes = converted.content.content.map((child) => child.type.name)
    expect(childTypes).toContain('characterMention')
    expect(childTypes).toContain('propMention')
    const prop = converted.content.content.find((child) => child.type.name === 'propMention')
    expect(prop?.attrs.propId).toBe('prop_001')
    expect(prop?.attrs.name).toBe('怀表')
    editor.destroy()
  })

  it('resolvedBlockText resolves mixed mentions to the latest names, with a prop snapshot fallback', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const action = blocks(editor).find((b) => b.node.type.name === 'action')!
    editor.commands.insertContentAt(action.pos + action.node.nodeSize, [
      {
        type: 'action',
        attrs: { blockId: 'block_mixed_mentions' },
        content: [
          { type: 'text', text: '他拿出' },
          { type: 'propMention', attrs: { propId: 'prop_001', name: '怀表' } },
          { type: 'text', text: '，朝' },
          { type: 'characterMention', attrs: { characterId: 'character_001' } },
          { type: 'text', text: '晃了晃。' },
        ],
      },
    ])
    await nextTick()
    const node = editor.state.doc.child(
      blocks(editor).findIndex((b) => b.node.attrs.blockId === 'block_mixed_mentions'),
    )

    expect(resolvedBlockText(node, dictionary)).toBe('他拿出怀表，朝林萧晃了晃。')

    dictionary.upsertProp({ id: 'prop_001', name: '黄铜怀表', createdAt: 1 })
    expect(resolvedBlockText(node, dictionary)).toBe('他拿出黄铜怀表，朝林萧晃了晃。')

    // 道具删除后回退到 atom 里的 name 快照,相邻标点保持原位。
    dictionary.deleteProp('prop_001')
    expect(resolvedBlockText(node, dictionary)).toBe('他拿出怀表，朝林萧晃了晃。')
    editor.destroy()
  })

  it('prose with a mention → characterCue resolves the atom to name text and matches the dictionary', async () => {
    const { editor } = createEditor()
    await nextTick()
    const action = blocks(editor).find((b) => b.node.type.name === 'action')!
    editor.commands.insertContentAt(
      action.pos + 1,
      { type: 'characterCue', attrs: { blockId: 'block_tmp' }, content: [] },
    )
    // Build a prose block whose whole text is one mention atom.
    editor.commands.insertContentAt(action.pos + 1, {
      type: 'action',
      attrs: { blockId: 'block_mention' },
      content: [{ type: 'characterMention', attrs: { characterId: 'character_001' } }],
    })
    await nextTick()

    const index = blocks(editor).findIndex((b) => b.node.attrs.blockId === 'block_mention')
    selectBlocks(editor, index, index)
    editor.commands.convertBlocksToFormat('characterCue')
    await nextTick()

    const converted = editor.state.doc.child(index)
    expect(converted.type.name).toBe('characterCue')
    // Atom resolved to plain text, name matched to the dictionary id.
    expect(converted.textContent).toBe('林萧')
    expect(converted.attrs.characterId).toBe('character_001')
    expect(converted.content.size).toBeGreaterThan(0)
    editor.destroy()
  })

  it('characterCue → action uses the latest dictionary name after rename', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    dictionary.upsertCharacter({
      id: 'character_001',
      name: '萧林',
      color: 'amber',
      createdAt: 0,
    })
    const index = blocks(editor).findIndex((block) => block.node.attrs.blockId === 'block_003')

    selectBlocks(editor, index, index)
    editor.commands.convertBlocksToFormat('action')
    await nextTick()

    expect(editor.state.doc.child(index).textContent).toBe('萧林')
    editor.destroy()
  })

  it('characterCue → action renders an unknown character after deletion', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    dictionary.deleteCharacter('character_001')
    const index = blocks(editor).findIndex((block) => block.node.attrs.blockId === 'block_003')

    selectBlocks(editor, index, index)
    editor.commands.convertBlocksToFormat('action')
    await nextTick()

    expect(editor.state.doc.child(index).textContent).toBe('未知角色')
    editor.destroy()
  })

  it('converting a blockId-less block (paste/drop) to sceneHeading mints a fresh blockId', async () => {
    const { session, editor } = createEditor()
    await nextTick()
    // 粘贴/拖入产生的块不带 attrs,schema 默认 blockId=null;直接透传会产出
    // 缺稳定 id 的 sceneHeading(线上事故同款:导出时当场炸)。
    editor.commands.insertContentAt(0, {
      type: 'action',
      content: [{ type: 'text', text: '手写的一行戏' }],
    })
    await nextTick()

    selectBlocks(editor, 0, 0)
    editor.commands.convertBlocksToFormat('sceneHeading')
    await nextTick()

    const converted = editor.state.doc.child(0)
    expect(converted.type.name).toBe('sceneHeading')
    expect(converted.attrs.blockId).toMatch(/^block_[a-z0-9]{12}$/)
    expect(converted.attrs.sceneId).toMatch(/^scene_[a-z0-9]{12}$/)
    // 回归锚点:这种块曾让 exportSnapshot(持久化第一步)直接抛错。
    expect(() => session.exportSnapshot()).not.toThrow()
    editor.destroy()
  })

  it('sceneHeading → action keeps the raw text and drops structured attrs', async () => {
    const { editor } = createEditor()
    await nextTick()
    const headingIndex = blocks(editor).findIndex((b) => b.node.type.name === 'sceneHeading')
    const rawText = editor.state.doc.child(headingIndex).textContent

    selectBlocks(editor, headingIndex, headingIndex)
    editor.commands.convertBlocksToFormat('action')
    await nextTick()

    const converted = editor.state.doc.child(headingIndex)
    expect(converted.type.name).toBe('action')
    expect(converted.textContent).toBe(rawText)
    expect(converted.attrs.sceneId).toBeUndefined()
    expect(converted.attrs.locationId).toBeUndefined()
    expect(converted.attrs.blockId).toBe('block_001')
    editor.destroy()
  })

  it('prose → sceneHeading parses the heading triple and matches the location', async () => {
    const { editor } = createEditor()
    await nextTick()
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'action',
      attrs: { blockId: 'block_future_heading' },
      content: [{ type: 'text', text: '内景. 旧货码头 - 夜' }],
    })
    await nextTick()

    const index = blocks(editor).findIndex((b) => b.node.attrs.blockId === 'block_future_heading')
    selectBlocks(editor, index, index)
    editor.commands.convertBlocksToFormat('sceneHeading')
    await nextTick()

    const converted = editor.state.doc.child(index)
    expect(converted.type.name).toBe('sceneHeading')
    expect(converted.attrs.intExt).toBe('INT')
    expect(converted.attrs.locationId).toBe('location_001')
    expect(converted.attrs.timeOfDay).toBe('夜')
    expect(converted.attrs.sceneId).toMatch(/^scene_/)
    expect(converted.attrs.status).toBe('draft')
    expect(converted.attrs.blockId).toBe('block_future_heading')
    editor.destroy()
  })

  it('converts every block touched by a multi-block selection', async () => {
    const { editor } = createEditor()
    await nextTick()
    const before = blocks(editor).map((b) => b.node.textContent)
    // Select across the first heading + action + cue: all become dialogue.
    selectBlocks(editor, 0, 2)
    editor.commands.convertBlocksToFormat('dialogue')
    await nextTick()

    const after = blocks(editor)
    expect(after[0]!.node.type.name).toBe('dialogue')
    expect(after[1]!.node.type.name).toBe('dialogue')
    expect(after[2]!.node.type.name).toBe('dialogue')
    // Texts preserved through the conversion.
    expect(after[0]!.node.textContent).toBe(before[0])
    expect(after[1]!.node.textContent).toBe(before[1])
    expect(after[2]!.node.textContent).toBe(before[2])
    // Untouched blocks keep their types.
    expect(after[3]!.node.type.name).toBe('dialogue')
    expect(after.length).toBe(before.length)
    editor.destroy()
  })

  it('prose that is not a character name becomes a blank cue', async () => {
    const { editor } = createEditor()
    await nextTick()
    const index = blocks(editor).findIndex((b) => b.node.type.name === 'action')
    selectBlocks(editor, index, index)
    editor.commands.convertBlocksToFormat('characterCue')
    await nextTick()
    const converted = editor.state.doc.child(index)
    expect(converted.type.name).toBe('characterCue')
    expect(converted.attrs.characterId).toBeNull()
    // The source prose is dropped: a cue is a dictionary reference, not text.
    expect(converted.textContent).toBe('')
    editor.destroy()
  })

  it('prose that does not parse as a heading becomes a blank scene heading', async () => {
    const { editor } = createEditor()
    await nextTick()
    const index = blocks(editor).findIndex((b) => b.node.type.name === 'action')
    selectBlocks(editor, index, index)
    editor.commands.convertBlocksToFormat('sceneHeading')
    await nextTick()
    const converted = editor.state.doc.child(index)
    expect(converted.type.name).toBe('sceneHeading')
    expect(converted.textContent).toBe('')
    expect(converted.attrs.sceneId).toMatch(/^scene_/)
    expect(converted.attrs.intExt).toBe('INT')
    expect(converted.attrs.locationId).toBeNull()
    expect(converted.attrs.timeOfDay).toBe('')
    expect(converted.attrs.status).toBe('draft')
    editor.destroy()
  })
})
