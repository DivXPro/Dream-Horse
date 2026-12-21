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

function renderBlock(type: string, followingAction = false, paged = true) {
  const root = document.createElement('div')
  root.className = `dl-script-editor ${paged ? 'dl-script-paged ' : ''}dl-format-hollywood`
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

  test('普通视图与分页视图字体一致(切换模式不跳变)', () => {
    // 回归:字体栈曾只挂在 .dl-script-paged 下,普通视图回落宋体栈,
    // 切换 普通/分页 时整套字体跳变。两种模式必须解析到同一栈。
    const paged = renderBlock('action', false, true).root
    const normal = renderBlock('action', false, false).root
    expect(getComputedStyle(normal).getPropertyValue('--dl-font-family')).toBe(
      getComputedStyle(paged).getPropertyValue('--dl-font-family'),
    )
    expect(getComputedStyle(normal).getPropertyValue('--dl-font-family')).toContain('Courier New')
    normal.remove()
  })

  test('普通块各贡献 1px,相邻两块间距 2px(累加口径)', () => {
    const { block } = renderBlock('action')
    expect(getComputedStyle(block).marginTop).toBe('1px')
    expect(getComputedStyle(block).marginBottom).toBe('1px')
  })

  test('后续场标题使用独立间距与中等字重', () => {
    const { block } = renderBlock('scene-heading', true)
    // jsdom 对 calc 的序列化不稳定(pt 项会解析成 px,em 项保留原样),按
    // 单位逐项换算再求值:22pt = 29.3333px,0.67em(@16px)= 10.72px。
    const calcPx = (cssValue: string, fontPx: number) => {
      const pattern = /(-|\+)?\s*([\d.]+)(pt|px|em)/g
      let sum = 0
      let match: RegExpExecArray | null
      while ((match = pattern.exec(cssValue)) !== null) {
        const value =
          Number(match[2]) * (match[3] === 'pt' ? 96 / 72 : match[3] === 'em' ? fontPx : 1)
        sum += match[1] === '-' ? -value : value
      }
      return sum
    }
    // jsdom 不解析 var() 回退,继承的 font-size 取不到值;样式表默认
    // 16px,这里直接按 16px 换算 em 项。
    const fontPx = 16
    expect(calcPx(getComputedStyle(block).marginTop, fontPx)).toBeCloseTo(28.3333, 2)
    expect(calcPx(getComputedStyle(block).marginBottom, fontPx)).toBeCloseTo(9.72, 1)
    expect(getComputedStyle(block).fontWeight).toBe('500')
  })

  test('首个场标题没有额外顶部间距', () => {
    const { block } = renderBlock('scene-heading')
    expect(getComputedStyle(block).marginTop).toBe('0px')
  })

  test('虚拟光标 widget 位于首场标题之前时,首场标题仍没有顶部间距', () => {
    // 回归:空选区的虚拟光标是 .ProseMirror 的第一个孩子(零尺寸 widget),
    // 选中文本后 widget 消失。首场标题的 margin-top 不能在两种状态下跳变。
    const { root, block } = renderBlock('scene-heading')
    const proseMirror = root.querySelector('.ProseMirror')!
    const headingWrapper = document.createElement('div')
    headingWrapper.className = 'react-renderer node-sceneHeading'
    headingWrapper.append(block)
    proseMirror.append(headingWrapper)

    const cursorWidget = document.createElement('div')
    cursorWidget.className =
      'prosemirror-virtual-cursor prosemirror-virtual-cursor-animation'
    proseMirror.prepend(cursorWidget)

    expect(getComputedStyle(block).marginTop).toBe('0px')

    cursorWidget.remove()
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
