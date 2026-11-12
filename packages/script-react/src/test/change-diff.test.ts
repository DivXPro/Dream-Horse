import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { createDramaSession, seedFeatureFilm } from '@dreamloom/script-core'
import { createScriptEditor, destroyScriptEditor } from '../editor/create-script-editor.js'

const cssPath = ['packages/script-react/src/styles.css', 'src/styles.css']
  .map((path) => resolve(process.cwd(), path))
  .find(existsSync)
if (!cssPath) throw new Error('styles.css not found')

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * Mount a real editor on a fresh episode and put `text` into its second block
 * (the action block created by `createEpisodeTree`). The Loro bridge decodes
 * the episode into the ProseMirror document on the tick after mount, so the
 * `await nextTick()` is what makes `blockId` really address a document node.
 */
async function mountEditor(text: string) {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const blockId = session.getEpisodeBlocks(episodeId)[1]!.blockId
  session.setBlockText(blockId, text)
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = createScriptEditor({ session, episodeId, format: 'screenplay', element } as never)
  await nextTick()
  return { editor, blockId }
}

/** Mount an editor on the seeded feature film (structured blocks with real ids). */
async function mountSeededEditor() {
  const session = createDramaSession(seedFeatureFilm())
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element,
  })
  await nextTick()
  return editor
}

/** First block of `typeName` in the live document, after the Loro sync tick. */
function firstBlock(editor: ReturnType<typeof createScriptEditor>, typeName: string) {
  const found: { pos: number; blockId: string; text: string }[] = []
  editor.state.doc.descendants((node, pos) => {
    if (found.length > 0) return false
    if (node.type.name === typeName) {
      found.push({ pos, blockId: node.attrs['blockId'] as string, text: node.textContent })
      return false
    }
    return true
  })
  const block = found[0]
  if (!block) throw new Error(`no ${typeName} block in the document`)
  return block
}

describe('ChangeDiffExtension', () => {
  test('highlights inserted characters and renders deleted ones as widgets', async () => {
    const { editor, blockId } = await mountEditor('她轻轻推开窗。')
    editor.commands.setChangeDiff([
      { blockId, kind: 'update', beforeText: '她推开窗户。', afterText: '她轻轻推开窗。' },
    ])
    const root = editor.view.dom
    expect(root.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0)
    expect(root.querySelectorAll('[data-dl-diff="delete"]').length).toBeGreaterThan(0)
    editor.commands.clearChangeDiff()
    expect(root.querySelectorAll('.dl-diff-insert')).toHaveLength(0)
    expect(root.querySelectorAll('[data-dl-diff="delete"]')).toHaveLength(0)
    destroyScriptEditor(editor)
  })

  test('marks a whole-block insert and a whole-block delete', async () => {
    const { editor, blockId } = await mountEditor('整块新写的。')
    editor.commands.setChangeDiff([
      { blockId, kind: 'insert', beforeText: '', afterText: '整块新写的。' },
    ])
    const root = editor.view.dom
    expect(root.querySelector('[data-dl-diff-block="insert"]')).not.toBeNull()
    expect(root.querySelectorAll('.dl-diff-block-insert').length).toBe(1)
    // The marker sits on the block's own DOM (the node view's outer element for
    // a node-view block, the element itself otherwise) — never on a wrapper that
    // spans other blocks.
    expect(root.querySelector('[data-dl-diff-block="insert"] [data-block-type="action"]')).not.toBeNull()

    editor.commands.setChangeDiff([
      { blockId, kind: 'delete', beforeText: '整块新写的。', afterText: '' },
    ])
    const deleted = root.querySelector('[data-dl-diff-block="delete"]')
    expect(deleted).not.toBeNull()
    expect(deleted!.querySelector('[data-dl-diff="delete"]')!.textContent).toBe('整块新写的。')
    destroyScriptEditor(editor)
  })

  // Structured blocks (sceneHeading / characterCue / transition) render their
  // visible text through a React node view: the block-level marker still lands
  // on the element the reader sees, which is why it is the reliable cue there.
  test('marks a whole-block insert on a formatted scene heading', async () => {
    const editor = await mountSeededEditor()
    const heading = firstBlock(editor, 'sceneHeading')
    editor.commands.setChangeDiff([
      { blockId: heading.blockId, kind: 'insert', beforeText: '', afterText: heading.text },
    ])
    const marker = editor.view.dom.querySelector('[data-dl-diff-block="insert"]')
    expect(marker).not.toBeNull()
    // The marker wraps the node view's own block element.
    expect(marker!.querySelector('.dl-scene-heading')).not.toBeNull()
    destroyScriptEditor(editor)
  })

  // Structured blocks draw their readable text in a formatted overlay composed
  // from fields, so the inline decoration inevitably lands in the raw layer
  // (`[data-node-view-content-react]`). The block-level marker is what makes it
  // readable: `styles.css` hides the overlay under `dl-diff-block-update` and
  // shows the raw text the decorations mark.
  test('lands a scene heading inline diff in the raw content layer, not the formatted overlay', async () => {
    const editor = await mountSeededEditor()
    const heading = firstBlock(editor, 'sceneHeading')
    editor.commands.setChangeDiff([
      {
        blockId: heading.blockId,
        kind: 'update',
        beforeText: heading.text.slice(1),
        afterText: heading.text,
      },
    ])
    const inserted = editor.view.dom.querySelector('.dl-diff-insert')
    expect(inserted).not.toBeNull()
    expect(inserted!.closest('[data-node-view-content-react]')).not.toBeNull()
    expect(editor.view.dom.querySelector('.dl-scene-heading-formatted .dl-diff-insert')).toBeNull()
    // ...which is exactly why the block is marked: CSS then hides the overlay.
    const marked = editor.view.dom.querySelector('[data-dl-diff-raw]')
    expect(marked).not.toBeNull()
    expect(marked!.getAttribute('data-dl-diff-block')).toBe('update')
    destroyScriptEditor(editor)
  })

  test('maps character offsets through inline mentions', async () => {
    const { editor, blockId } = await mountEditor('她走开。')
    let blockPos = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.attrs['blockId'] === blockId) {
        blockPos = pos
        return false
      }
      return true
    })
    // A mention atom holds one document position but no character of the block
    // text, so char offsets after it are off by one against raw positions.
    editor.commands.insertContentAt(blockPos + 2, {
      type: 'characterMention',
      attrs: { characterId: 'character_001' },
    })
    editor.commands.setChangeDiff([
      { blockId, kind: 'update', beforeText: '她开。', afterText: '她走开。' },
    ])
    const inserted = editor.view.dom.querySelectorAll('.dl-diff-insert')
    expect(inserted).toHaveLength(1)
    expect(inserted[0]!.textContent).toBe('走')
    expect(inserted[0]!.querySelector('.dl-character-mention')).toBeNull()
    destroyScriptEditor(editor)
  })

  test('drops runs the document text no longer covers', async () => {
    const { editor, blockId } = await mountEditor('她走开。')
    // The agent applied text the user has since removed: the inserted run has
    // no anchor in the block any more, so it must not be highlighted somewhere
    // else in the line.
    editor.commands.setChangeDiff([
      { blockId, kind: 'update', beforeText: '她走开。', afterText: '她走开。加一段新的。' },
    ])
    expect(editor.view.dom.querySelectorAll('.dl-diff-insert')).toHaveLength(0)
    destroyScriptEditor(editor)
  })

  test('drops a same-length stale change instead of mis-marking characters', async () => {
    const { editor, blockId } = await mountEditor('她走开。')
    // Same length as the document text, different content: the offset math
    // would happily map it onto characters the change never described.
    editor.commands.setChangeDiff([
      { blockId, kind: 'update', beforeText: '她跑开。', afterText: '她爬开。' },
    ])
    expect(editor.view.dom.querySelectorAll('.dl-diff-insert')).toHaveLength(0)
    expect(editor.view.dom.querySelectorAll('[data-dl-diff="delete"]')).toHaveLength(0)
    destroyScriptEditor(editor)
  })

  test('silently skips a change whose block is not in the document', async () => {
    const { editor } = await mountEditor('新写的一段。')
    editor.commands.setChangeDiff([
      { blockId: 'block_new', kind: 'insert', beforeText: '', afterText: '新写的一段。' },
    ])
    expect(editor.view.dom.querySelectorAll('[data-dl-diff-block="insert"]').length).toBe(0)
    destroyScriptEditor(editor)
  })
})

describe('structured block diff styling', () => {
  test('hides the formatted overlay while a structured block carries an update', () => {
    const css = readFileSync(cssPath, 'utf8')
    const rule = css.slice(css.indexOf('.dl-diff-block-update .dl-scene-heading-formatted'))
    // One rule hides all three overlays, so the marker added by the plugin is
    // enough for scene headings, cues and transitions alike.
    expect(rule.slice(0, 400)).toContain('.dl-cue-formatted')
    expect(rule.slice(0, 400)).toContain('.dl-transition-formatted')
    expect(rule.slice(0, 400)).toContain('display: none')
  })
})
