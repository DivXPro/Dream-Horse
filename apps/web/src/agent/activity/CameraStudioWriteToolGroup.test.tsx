import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { initI18n } from '../../i18n/index.js'
import { CameraStudioWriteToolGroup } from './CameraStudioWriteToolGroup.js'
import type { ToolPart } from '../tool-presentation.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const edit = (toolCallId: string, over: Partial<ToolPart> = {}): ToolPart => ({
  type: 'tool-edit_camera_studio_stage',
  toolCallId,
  state: 'output-available',
  output: { type: 'editStage', sceneId: 'scene-1', revision: 2 },
  toolMetadata: { impact: 'write', resource: 'camera-studio' },
  ...over,
})

describe('CameraStudioWriteToolGroup', () => {
  test('summarizes consecutive scene edits without showing each operation', () => {
    render(
      <CameraStudioWriteToolGroup
        parts={[edit('e1'), edit('e2'), edit('e3')]}
      />,
    )
    expect(screen.getByText('已编辑 3D 场景 · 3 项操作')).toBeInTheDocument()
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('编辑 3D 布景台')).not.toBeInTheDocument()
  })

  test('reports completed operations while the group is still running', () => {
    render(
      <CameraStudioWriteToolGroup
        parts={[edit('e1'), edit('e2', { state: 'input-available', output: undefined })]}
      />,
    )
    expect(screen.getByText('正在编辑 3D 场景 · 已完成 1/2 项')).toBeInTheDocument()
  })

  test('expands to the existing detailed change rows and collapses again', () => {
    render(<CameraStudioWriteToolGroup parts={[edit('e1'), edit('e2')]} />)
    fireEvent.click(screen.getByRole('button', { name: /已编辑 3D 场景/ }))
    expect(screen.getAllByText('编辑 3D 布景台')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: /已编辑 3D 场景/ }))
    expect(screen.queryByText('编辑 3D 布景台')).not.toBeInTheDocument()
  })

  test('keeps failures in the summary and exposes them on demand', () => {
    const failed = edit('e3', { state: 'output-error', output: undefined, errorText: '摄影棚操作失败' })
    const { rerender } = render(
      <CameraStudioWriteToolGroup parts={[edit('e1'), edit('e2'), failed]} />,
    )
    const toggle = screen.getByRole('button', { name: /已编辑 3D 场景/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('已编辑 3D 场景 · 2 项操作')
    expect(toggle).toHaveTextContent('1 个失败')
    expect(screen.queryByText('摄影棚操作失败')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByText('摄影棚操作失败')).toHaveLength(2)

    rerender(<CameraStudioWriteToolGroup parts={[edit('e1'), edit('e2'), failed, edit('e4')]} />)
    expect(screen.getByRole('button', { name: /已编辑 3D 场景/ })).toHaveAttribute('aria-expanded', 'true')
  })
})
