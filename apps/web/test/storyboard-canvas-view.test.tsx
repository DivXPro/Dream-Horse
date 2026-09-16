import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { StoryboardCanvasView } from '../src/views/StoryboardCanvasView.js'
import { createTestRuntime, renderWithRuntime } from './helpers.js'

const seedShot = (
  runtime: ReturnType<typeof import('./helpers.js').createTestRuntime>,
  over: Partial<Shot> & Pick<Shot, 'sceneId' | 'order'>,
) => {
  const shot: Shot = {
    id: createId('shot'),
    episodeId: 'episode_001',
    description: '',
    createdAt: 0,
    ...over,
  }
  act(() => {
    runtime.session.upsertShot(shot)
  })
  return shot
}

test('renders current scene shots at grid positions, toolbar shows scene heading', async () => {
  const { runtime } = renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 1, description: '镜头乙' })

  expect(await screen.findByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByText('镜头甲')).toBeInTheDocument()
  expect(screen.getByText('镜头乙')).toBeInTheDocument()
  expect(screen.getByText('SHOT 01')).toBeInTheDocument()
  expect(screen.getByText('SHOT 02')).toBeInTheDocument()
  // Toolbar heading: scene order + location + timeOfDay from the projection.
  expect(screen.getByText(/1\./)).toBeInTheDocument()
})

test('drag handle + pointer move + up persists canvas coordinates', async () => {
  const { runtime } = renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0 })

  const handle = await screen.findByTestId('canvas-card-handle')
  act(() => {
    handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 200, clientY: 200 }))
    window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 260, clientY: 290 }))
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 260, clientY: 290 }))
  })

  await waitFor(() => {
    const saved = runtime.session.getShot(shot.id)
    expect(saved?.canvasX).toBeCloseTo(100)
    expect(saved?.canvasY).toBeCloseTo(130)
  })
})

test('dragging then clicking 镜头设置 opens the settings popover', async () => {
  const { runtime } = renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0 })

  const handle = await screen.findByTestId('canvas-card-handle')
  // Drag the card.
  act(() => {
    handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 200, clientY: 200 }))
    window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 260, clientY: 290 }))
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 260, clientY: 290 }))
  })

  // Immediately opening the settings popover must still work: a drag's
  // trailing click can never target the button (it is not a descendant of
  // the drag strip), so no stale suppression is needed.
  fireEvent.click(screen.getByRole('button', { name: '镜头设置' }))
  expect(await screen.findByTestId('shot-settings-popover')).toBeInTheDocument()
})

test('新增镜头 creates the shot immediately (no dialog)', async () => {
  const { runtime } = renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )

  fireEvent.click(await screen.findByRole('button', { name: '新增镜头' }))

  expect(screen.queryByTestId('shot-edit-drawer')).not.toBeInTheDocument()
  await waitFor(() => {
    expect(runtime.session.getShotsByScene('scene_001' as SceneId)).toHaveLength(1)
  })
})

test('consecutive shots are joined by order connectors', async () => {
  const { runtime } = renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0 })
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 1 })
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 2 })

  await screen.findByTestId('storyboard-canvas')
  // Three shots → two bezier connectors.
  const connectors = screen.getAllByTestId('canvas-connector')
  expect(connectors).toHaveLength(2)
  // No arrowheads — the dashed stroke carries the flow animation instead.
  for (const connector of connectors) {
    expect(connector).not.toHaveAttribute('marker-end')
    expect(connector).toHaveAttribute('stroke-dasharray')
    expect(connector).toHaveClass('canvas-connector-flow')
  }
  expect(document.querySelector('marker')).toBeNull()
})

test('整理画布 clears persisted coordinates back to the grid', async () => {
  const { runtime } = renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0 })
  act(() => {
    runtime.session.moveShotOnCanvas(shot.id, 500, 500)
  })

  fireEvent.click(await screen.findByRole('button', { name: '整理画布' }))

  await waitFor(() => {
    expect(runtime.session.getShot(shot.id)?.canvasX).toBeUndefined()
  })
})

test('上一场/下一场 switches scene via onSceneChange; empty scene shows hint', async () => {
  const onSceneChange = vi.fn()
  renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={onSceneChange}
    />,
  )

  expect(await screen.findByText('暂无镜头，点击新增')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '下一场' }))
  expect(onSceneChange).toHaveBeenCalled()
})

test('本场剧本 panel lists the scene blocks', async () => {
  renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )

  fireEvent.click(await screen.findByRole('button', { name: '本场剧本' }))
  const panel = await screen.findByTestId('scene-script-panel')
  expect(panel).toBeInTheDocument()
  expect(within(panel).getByText('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')).toBeInTheDocument()
})

test('two-finger trackpad drag pans the canvas', async () => {
  renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  await screen.findByTestId('storyboard-canvas')
  const plane = screen.getByTestId('canvas-plane')

  act(() => {
    plane.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        deltaX: 60,
        deltaY: 40,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      }),
    )
  })

  expect(plane.style.transform).toMatch(/translate\(-60px,\s*-40px\)/)
  expect(plane.style.transform).toMatch(/scale\(1\)/)
})

test('trackpad pinch with ctrlKey zooms continuously', async () => {
  renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  await screen.findByTestId('storyboard-canvas')
  const plane = screen.getByTestId('canvas-plane')

  act(() => {
    plane.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        deltaY: 10,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
        ctrlKey: true,
      }),
    )
  })

  expect(plane.style.transform).toMatch(/scale\(0\.98[0-9]*\)/)
})

test('mouse wheel with line delta zooms in discrete steps', async () => {
  renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  await screen.findByTestId('storyboard-canvas')
  const plane = screen.getByTestId('canvas-plane')

  act(() => {
    plane.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        deltaY: 3,
        deltaMode: WheelEvent.DOM_DELTA_LINE,
      }),
    )
  })

  // One discrete notch: exp(-0.2) ≈ 0.82 regardless of the line-unit count.
  expect(plane.style.transform).toMatch(/scale\(0\.81[0-9]*\)/)
})

test('a large purely-vertical pixel delta (Chrome/Safari wheel notch) zooms in discrete steps', async () => {
  renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  await screen.findByTestId('storyboard-canvas')
  const plane = screen.getByTestId('canvas-plane')

  act(() => {
    plane.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        deltaX: 0,
        deltaY: 120,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      }),
    )
  })

  expect(plane.style.transform).toMatch(/scale\(0\.81[0-9]*\)/)
})
