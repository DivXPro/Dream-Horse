import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'

const cssPath = ['packages/script-react/src/styles.css', 'src/styles.css']
  .map((path) => resolve(process.cwd(), path))
  .find(existsSync)
if (!cssPath) throw new Error('styles.css not found')
const css = readFileSync(cssPath, 'utf8')

function declarations(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`selector not found: ${selector}`)
  return css.slice(css.indexOf('{', start), css.indexOf('}', start))
}

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createDramaSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    dictionary,
    element,
  })
  return { session, dictionary, editor }
}

type Editor = ReturnType<typeof createScriptEditor>

/** The decorated DOM node for the top-level block at `index`. */
function blockDom(editor: Editor, index: number): HTMLElement {
  return editor.view.dom.querySelectorAll('[data-block-type]')[index] as HTMLElement
}

/** 节点装饰落在 flow-root wrapper 上(块有 node view 时 PM 把外层 dom
 * 当作装饰目标),断言装饰时需要从块元素爬到 wrapper。 */
function decoratedDom(block: HTMLElement): HTMLElement {
  const wrapper = block.parentElement
  return wrapper?.classList.contains('dl-block-flow') ? wrapper : block
}

describe('empty prose block placeholders', () => {
  it('decorates only the empty block containing the cursor', async () => {
    const { editor } = createEditor()
    await nextTick()
    const before = editor.view.dom.querySelectorAll('[data-block-type]').length
    editor.commands.insertContentAt(editor.state.doc.content.size, [
      { type: 'action', attrs: { blockId: 'ph_action' } },
      { type: 'dialogue', attrs: { blockId: 'ph_dialogue' } },
      { type: 'subtitle', attrs: { blockId: 'ph_subtitle' } },
      { type: 'note', attrs: { blockId: 'ph_note', visibility: 'normal' } },
      { type: 'transition', attrs: { blockId: 'ph_transition' } },
      { type: 'parenthetical', attrs: { blockId: 'ph_paren' } },
    ])
    await nextTick()

    const cases: [number, string | null][] = [
      [before, '写点画面，按 Tab 可以切换格式'],
      [before + 1, '让角色说点什么，按 Tab 可以切换格式'],
      [before + 2, '写下屏幕上的字，按 Tab 可以切换格式'],
      [before + 3, '留句创作备注，按 Tab 可以切换格式'],
      [before + 4, null],
      [before + 5, '补一句语气，按 Tab 可以切换格式'],
    ]
    const decoratedTypes = [
      'action',
      'dialogue',
      'subtitle',
      'note',
      'transition',
      'parenthetical',
    ]
    const positions: number[] = []
    editor.state.doc.forEach((node, offset) => positions.push(offset + 1))
    for (const [index, placeholder] of cases) {
      editor.commands.setTextSelection(positions[index]!)
      await nextTick()
      for (const [otherIndex] of cases) {
        const dom = decoratedDom(blockDom(editor, otherIndex))
        const expected = otherIndex === index ? placeholder : null
        expect(dom.classList.contains('dl-block-empty')).toBe(expected !== null)
        expect(dom.getAttribute('data-placeholder')).toBe(expected)
        expect(dom.getAttribute('data-empty-block-type')).toBe(
          expected === null ? null : decoratedTypes[otherIndex - before],
        )
      }
    }
    editor.destroy()
  })

  it('keeps placeholder pseudo-elements out of the text layout', () => {
    expect(declarations('.dl-block-empty')).toContain('min-height: 1em')
    for (const selector of ['.dl-block-empty::before', '.dl-block-empty::after']) {
      const block = declarations(selector)
      expect(block, selector).toContain('float: left')
      expect(block, selector).toContain('height: 0')
    }
    for (const format of ['hollywood', 'asian']) {
      expect(
        declarations(
          `.dl-format-${format} .dl-block-empty[data-empty-block-type='parenthetical']::before`,
        ),
      ).toContain('attr(data-placeholder)')
    }
    for (const pseudo of ['::before', '::after']) {
      expect(declarations(`.ProseMirror:not(:focus) .dl-block-empty${pseudo}`)).toContain(
        'visibility: hidden',
      )
      expect(declarations(`.ProseMirror:focus .dl-block-empty${pseudo}`)).toContain(
        'visibility: visible',
      )
    }
  })

  it('drops the decoration as soon as the block has text', async () => {
    const { editor } = createEditor()
    await nextTick()
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'action', attrs: { blockId: 'ph_typing' },
    })
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    await nextTick()
    const index = editor.view.dom.querySelectorAll('[data-block-type]').length - 1
    expect(decoratedDom(blockDom(editor, index)).classList.contains('dl-block-empty')).toBe(true)

    const pos = editor.state.doc.resolve(editor.state.doc.content.size)
    editor.commands.insertContentAt(pos.pos - 1, '雨夜。')
    await nextTick()
    const dom = decoratedDom(blockDom(editor, index))
    expect(dom.classList.contains('dl-block-empty')).toBe(false)
    expect(dom.getAttribute('data-placeholder')).toBeNull()
    editor.destroy()
  })
})

describe('subtitle block', () => {
  it('inserts via the toolbar command and cycles to action on Tab', async () => {
    const { editor } = createEditor()
    await nextTick()
    editor.commands.insertSubtitle()
    await nextTick()
    const last = editor.state.doc.lastChild!
    expect(last.type.name).toBe('subtitle')
    expect(last.attrs.blockId).toBeTruthy()

    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    editor.commands.cycleBlockType()
    await nextTick()
    expect(editor.state.doc.lastChild!.type.name).toBe('action')
    editor.destroy()
  })
})
