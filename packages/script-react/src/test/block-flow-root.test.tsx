import '@testing-library/jest-dom/vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createDramaSession, seedFeatureFilm } from '@dreamloom/script-core'
import { ScriptEditor } from '../index.js'

// display:flow-root 的断言需要真样式表,与 screenplay-typography.test 一样
// 手动注入 styles.css(jsdom 不加载包里的 CSS)。
const cssPath = ['packages/script-react/src/styles.css', 'src/styles.css']
  .map((path) => resolve(process.cwd(), path))
  .find(existsSync)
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

/**
 * 块间 margin 不允许折叠:每个顶层块都必须被 display:flow-root 的 wrapper
 * 隔离(普通块是 .dl-block-flow;React node view 是 tiptap 的
 * [data-node-view-wrapper]),相邻块间距 = 上前块的 margin-bottom +
 * 后块的 margin-top(累加语义)。回归:块曾是 ProseMirror 的亲儿子,
 * 相邻 margin 取 max 折叠,间距意图依赖折叠行为,脆弱且不可测。
 */
describe('块级 flow-root 隔离', () => {
  it('每个顶层文档块都包在 flow-root wrapper 里', async () => {
    const session = createDramaSession(seedFeatureFilm())
    render(<ScriptEditor session={session} episodeId="episode_001" format="hollywood" />)
    const root = await screen.findByTestId('dl-script-editor')
    const pm = root.querySelector('.ProseMirror')
    expect(pm).not.toBeNull()
    const children = Array.from(pm!.children)
    expect(children.length).toBeGreaterThan(0)
    for (const child of children) {
      // 页缝 widget / 选区装饰等 ProseMirror widget 不属于文档块。
      if (
        child.classList.contains('dl-page-gap') ||
        child.classList.contains('ProseMirror-widget')
      ) {
        continue
      }
      const isPlainWrapper = child.classList.contains('dl-block-flow')
      // React node view 的外层容器由 tiptap 渲染(react-renderer),
      // 块元素(data-node-view-wrapper)在里面一层。
      const isReactWrapper =
        child.classList.contains('react-renderer') &&
        child.querySelector('[data-node-view-wrapper]') !== null
      expect(
        isPlainWrapper || isReactWrapper,
        `顶层子元素缺少 flow-root 包装: <${child.tagName.toLowerCase()} class="${child.className}">`,
      ).toBe(true)
      expect(getComputedStyle(child).display).toBe('flow-root')
      expect(child.querySelector('[data-block-type]')).not.toBeNull()
    }
  })
})
