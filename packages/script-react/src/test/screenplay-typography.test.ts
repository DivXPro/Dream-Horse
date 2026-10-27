import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

const cssPath = [
  'packages/script-react/src/styles.css',
  'src/styles.css',
].map((p) => resolve(process.cwd(), p)).find(existsSync)
if (!cssPath) throw new Error('styles.css not found')
const css = readFileSync(cssPath, 'utf8')

let style: HTMLStyleElement

beforeEach(() => {
  style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
})

afterEach(() => {
  style.remove()
  document.body.replaceChildren()
})

function renderBlock(type: string, followingAction = false) {
  const root = document.createElement('div')
  root.className = 'dl-script-editor dl-script-paged dl-format-hollywood'
  const pane = document.createElement('div')
  pane.className = 'dl-editor-pane'
  const proseMirror = document.createElement('div')
  proseMirror.className = 'ProseMirror'
  const block = document.createElement('div')
  block.dataset.blockType = type
  block.textContent = '123凌晨三点。'
  if (followingAction) {
    const action = document.createElement('div')
    action.dataset.blockType = 'action'
    proseMirror.append(action)
  }
  proseMirror.append(block)
  pane.append(proseMirror)
  root.append(pane)
  document.body.append(root)
  return { root, block }
}

describe('Hollywood 剧本文字样式', () => {
  test('分页正文使用 Courier 与明确的中文衬线回退', () => {
    const { root } = renderBlock('action')
    expect(getComputedStyle(root).getPropertyValue('--dl-font-family')).toBe(
      "'Courier New', Courier, 'Noto Serif SC', 'Songti SC', 'Songti TC', SimSun, serif",
    )
  })

  test('普通块使用 2px 上下间距', () => {
    const { block } = renderBlock('action')
    expect(getComputedStyle(block).marginTop).toBe('2px')
    expect(getComputedStyle(block).marginBottom).toBe('2px')
  })

  test('后续场标题使用独立间距与中等字重', () => {
    const { block } = renderBlock('scene-heading', true)
    expect(getComputedStyle(block).marginTop).toBe('22pt')
    expect(getComputedStyle(block).marginBottom).toBe('0.67em')
    expect(getComputedStyle(block).fontWeight).toBe('500')
  })

  test('首个场标题没有额外顶部间距', () => {
    const { block } = renderBlock('scene-heading')
    expect(getComputedStyle(block).marginTop).toBe('0px')
  })

  test('角色名和转场使用中等字重', () => {
    for (const type of ['character-cue', 'transition']) {
      const { block } = renderBlock(type)
      expect(getComputedStyle(block).fontWeight).toBe('500')
      block.remove()
    }
  })

  test('括注使用斜体并降低不透明度', () => {
    const { block } = renderBlock('parenthetical')
    expect(getComputedStyle(block).fontStyle).toBe('italic')
    expect(getComputedStyle(block).opacity).toBe('0.5')
  })
})
