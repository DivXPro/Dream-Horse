import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { HookSidebar } from '../index.js'

// jsdom 的 getBoundingClientRect 恒返回零矩形;导轨的可见性判断依赖真实
// 几何信息,这里按元素角色注入伪矩形来模拟浏览器布局。
function mockLayout(itemHeight: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    if (this.hasAttribute('data-hook-sidebar')) return new DOMRect(0, 100, 240, 400)
    if (this.hasAttribute('data-hook-sidebar-item')) {
      return new DOMRect(0, 100, 240, itemHeight)
    }
    return new DOMRect(0, 0, 0, 0)
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('HookSidebar 导轨可见性', () => {
  it('active rail 显示在选中行上', () => {
    mockLayout(30)
    render(
      <HookSidebar activeIndex={1}>
        <ul>
          <li data-hook-sidebar-item="">场 1</li>
          <li data-hook-sidebar-item="">场 2</li>
        </ul>
      </HookSidebar>,
    )
    expect(screen.getByTestId('hook-sidebar-active-rail')).toHaveAttribute(
      'data-visible',
      'true',
    )
  })

  it('ancestor 为 display:none 时项报告零矩形,active rail 必须隐藏', () => {
    // ScriptView 用 display:none 隐藏编辑器内嵌大纲,但 HookSidebar 外壳仍在
    // DOM 中;零矩形项的中心是伪值,曾让导轨画到剧本容器左缘(虚线 bug)。
    mockLayout(0)
    render(
      <HookSidebar activeIndex={0}>
        <ul style={{ display: 'none' }}>
          <li data-hook-sidebar-item="">场 1</li>
        </ul>
      </HookSidebar>,
    )
    expect(screen.getByTestId('hook-sidebar-active-rail')).toHaveAttribute(
      'data-visible',
      'false',
    )
  })
})
