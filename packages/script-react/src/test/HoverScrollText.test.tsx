import { readFileSync } from 'node:fs'
// jsdom 环境的全局 URL 遇到 file: 基址会退回 http://localhost:3000 基址,
// 导致 readFileSync 抛 ERR_INVALID_URL_SCHEME;且 vitest 变换会把裸标识符
// URL 重写为 jsdom 全局(别名/命名空间成员访问则不受影响),故以 NodeURL
// 别名遮蔽,按文件基址解析 '../styles.css'。
import { URL as NodeURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { HoverScrollText } from '../index.js'

describe('HoverScrollText', () => {
  it('wraps inline content in the shared clipping and scrolling structure', () => {
    const { container } = render(
      <HoverScrollText><span>很长的标题</span></HoverScrollText>,
    )
    const clip = container.firstElementChild
    const text = clip?.firstElementChild
    expect(clip).toHaveClass('dl-hover-scroll')
    expect(text).toHaveClass('dl-hover-scroll-text')
    expect(text?.textContent).toBe('很长的标题')
  })

  it('defines single-line clipping and a width-aware hover animation', () => {
    const css = readFileSync(new NodeURL('../styles.css', import.meta.url), 'utf8')
    expect(css).toContain('container-type: inline-size')
    expect(css).toContain('white-space: nowrap')
    expect(css).toContain('.dl-hover-scroll:hover .dl-hover-scroll-text')
    expect(css).toContain('translateX(min(0px, calc(100cqw - 100%)))')
    expect(css).toContain('2.4s ease-in-out 300ms both')
  })
})
