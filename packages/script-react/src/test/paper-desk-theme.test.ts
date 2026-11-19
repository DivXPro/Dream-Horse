import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

/**
 * 纸面/工作台配色契约:浅色主题的工作台透明,露出宿主页面背景,仅由
 * 暖白纸面的边界和阴影形成层次;深色主题保留深色工作台与浅一档纸面的对比。
 * 该接线只在 styles.css 生效,故直接对样式表文本断言。
 */
// vitest drama 从仓库根跑;也兼容从包目录直跑。
const cssPath = [
  'packages/script-react/src/styles.css',
  'src/styles.css',
].map((p) => resolve(process.cwd(), p)).find(existsSync)
if (!cssPath) throw new Error('styles.css not found')
const css = readFileSync(cssPath, 'utf8')

/** 取出所有匹配选择器的声明块;样式表每层一对花括号,粗糙但够用。 */
function blocksOf(selector: string): string[] {
  const blocks: string[] = []
  let from = 0
  for (;;) {
    const start = css.indexOf(selector, from)
    if (start === -1) break
    const open = css.indexOf('{', start)
    const close = css.indexOf('}', open)
    blocks.push(css.slice(open, close))
    from = close
  }
  return blocks
}

/** 声明浅色纸面色的那个块(即浅色主题块)。 */
function lightThemeBlock(): string {
  const block = blocksOf('.dl-script-editor {').find((b) => b.includes('--dl-paper-bg:'))
  if (!block) throw new Error('light theme block not found')
  return block
}

describe('工作台背景色接线', () => {
  test('浅色主题:透明工作台露出宿主页面背景', () => {
    const light = lightThemeBlock()
    expect(light).toMatch(/--dl-desk-bg:\s*transparent/)
    expect(light).not.toMatch(/--dl-desk-bg:\s*var\(--dl-paper-bg\)/)
  })

  test('暗色主题:保留自己的工作台色(纸面浅一档浮起)', () => {
    const dark = blocksOf('.dark .dl-script-editor')[0]
    expect(dark).toMatch(/--dl-desk-bg:\s*var\(--background/)
    expect(dark).toMatch(/--dl-paper-bg:\s*var\(--card/)
  })

  test('纸纹统一:噪声纹理定义一次,纸面/页缝共享同一变量;页码不铺背景', () => {
    // 纯色块贴在纹理纸面上会显得更亮更白(页缝当年同款问题)——
    // 凡是盖在纸面上的色块都必须叠同一份纸纹。页码处线段已断开,
    // 不再需要衬底;铺背景会和页缝纹理叠加出可见色差。
    const noiseDefs = css.match(/--dl-paper-noise:\s*url\(/g) ?? []
    expect(noiseDefs).toHaveLength(1)
    for (const selector of ['.dl-script-editor .dl-paper {', '.dl-page-gap {']) {
      const block = blocksOf(selector)[0]
      expect(block, selector).toContain('var(--dl-paper-noise)')
    }
    const pageNumber = blocksOf('.dl-page-number {')[0]!
    expect(pageNumber).not.toContain('background-color:')
    expect(pageNumber).not.toContain('background-image:')
  })

  test('格式切换:共享页宽固定为 816px,不允许按格式覆盖', () => {
    expect(lightThemeBlock()).toMatch(/--dl-page-width:\s*816px/)
    for (const selector of ['.dl-script-editor.dl-format-hollywood', '.dl-script-editor.dl-format-asian']) {
      expect(blocksOf(selector)[0], selector).not.toContain('--dl-page-width:')
    }
  })

  test('选择器复用宿主主题令牌并保留舒适的选项间距', () => {
    const popup = blocksOf('.dl-option-popup {')[0]!
    expect(popup).toContain('var(--popover, #fff)')
    expect(popup).toContain('var(--popover-foreground, #2a2f2c)')
    expect(popup).toContain('var(--border, #d8dcd9)')
    expect(popup).toContain('var(--radius-lg, 6px)')
    expect(popup).toContain('var(--shadow-md,')
    expect(popup).toContain('var(--spacing, 0.25rem)')

    const item = blocksOf('.dl-option-item {')[0]!
    expect(item).toContain('calc(var(--spacing, 0.25rem) * 1.5)')
    expect(item).toContain('var(--radius-md, 4px)')
    expect(blocksOf('.dl-option-item[data-highlighted],')[0]).toContain('var(--accent,')
    expect(blocksOf('.dl-option-search {')[0]).toContain('var(--border, #e4e8e5)')
  })
})
