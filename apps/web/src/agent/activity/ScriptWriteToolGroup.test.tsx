import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { initI18n } from '../../i18n/index.js'
import { ScriptWriteToolGroup } from './ScriptWriteToolGroup.js'
import type { ToolPart } from '../tool-presentation.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const write = (toolCallId: string, name: 'create_scene' | 'append_blocks', over: Partial<ToolPart> = {}): ToolPart => ({
  type: `tool-${name}`,
  toolCallId,
  state: 'output-available',
  output: name === 'create_scene' ? { sceneId: toolCallId } : { blockIds: ['b1', 'b2'] },
  toolMetadata: name === 'create_scene' ? { impact: 'write', resource: 'scene' } : { impact: 'write', resource: 'script' },
  ...over,
})

describe('ScriptWriteToolGroup', () => {
  test('summarizes successful scenes and blocks without showing every call', () => {
    render(
      <ScriptWriteToolGroup
        parts={[
          write('s1', 'create_scene'),
          write('b1', 'append_blocks'),
          write('s2', 'create_scene'),
          write('b2', 'append_blocks', { output: { blockIds: ['b3'] } }),
        ]}
      />,
    )
    expect(screen.getByText('已录入剧本 · 2 场 · 3 个正文块')).toBeInTheDocument()
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('创建场景')).not.toBeInTheDocument()
  })

  test('reports completed calls while the group is still running', () => {
    render(
      <ScriptWriteToolGroup
        parts={[
          write('s1', 'create_scene'),
          write('s2', 'create_scene', { state: 'input-available', output: undefined }),
        ]}
      />,
    )
    expect(screen.getByText('正在录入剧本 · 已完成 1/2 项')).toBeInTheDocument()
  })

  test('expands to the existing detailed change rows', () => {
    render(
      <ScriptWriteToolGroup
        parts={[write('s1', 'create_scene'), write('b1', 'append_blocks')]}
      />,
    )
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('已保存场景')).toBeInTheDocument()
    expect(screen.getByText('已写入 2 个剧本块')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /已录入剧本/ }))
    expect(screen.queryByText('创建场景')).not.toBeInTheDocument()
  })

  test('failures stay collapsed by default and can be expanded on demand', () => {
    const failed = write('b1', 'append_blocks', { state: 'output-error', errorText: '写入失败' })
    const { rerender } = render(
      <ScriptWriteToolGroup parts={[write('s1', 'create_scene'), failed]} />,
    )
    const toggle = screen.getByRole('button', { name: /已录入剧本/ })
    // 大批次导入里失败很常见；默认展开会把上百行变更卡一起挂进 DOM，
    // 让信息流滚动卡死。失败数保留在摘要里，详情由用户主动展开。
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('1 个失败')
    expect(screen.queryByText('写入失败')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('写入失败')).toBeInTheDocument()

    rerender(
      <ScriptWriteToolGroup
        parts={[write('s1', 'create_scene'), failed, write('s2', 'create_scene')]}
      />,
    )
    expect(screen.getByRole('button', { name: /已录入剧本/ })).toHaveAttribute('aria-expanded', 'true')
  })
})
