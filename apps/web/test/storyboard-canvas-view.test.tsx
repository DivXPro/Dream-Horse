import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createId, updateBlockText } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { StoryboardCanvasView } from '../src/views/StoryboardCanvasView.js'
import { AppRuntimeContext } from '../src/runtime.js'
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
  // Toolbar heading: scene order + set + timeOfDay from the projection.
  expect(screen.getByText(/1\./)).toBeInTheDocument()
})

test.each([
  {
    language: 'zh-CN' as const,
    references: [
      '布景「旧货码头」堪景图',
      '布景「旧货码头」多视角图(空间结构与机位关系参考)',
      '角色「林萧」形象图',
    ],
    note: '布景多视角图仅作空间参考',
  },
  {
    language: 'en' as const,
    references: [
      'Set scouting image for "旧货码头"',
      'Multi-view image of "旧货码头" (spatial layout and camera positions)',
      'Character portrait of "林萧"',
    ],
    note: 'Use the set multi-view image only as a spatial reference',
  },
])('分镜参考图按上限截断，并随剧本语言 $language 提交说明', async ({ language, references, note }) => {
  const runtime = createTestRuntime()
  const screenplayLanguage = vi.spyOn(runtime.session, 'getContentLanguage').mockReturnValue(language)
  let finishSync!: () => void
  const sync = new Promise<void>((resolve) => { finishSync = resolve })
  runtime.persistence.flush = () => sync
  const set = runtime.entityStore.getSet('set_001')!
  runtime.entityStore.upsertSet({
    ...set,
    imageAssetId: 'asset_loc',
    multiViewAssetId: 'asset_multi',
  })
  const character = runtime.entityStore.getCharacter('character_001')!
  runtime.entityStore.upsertCharacter({
    ...character,
    avatarAssetId: 'asset_avatar',
    look: { id: 'look_1', name: '默认造型', isDefault: true, assets: [{ assetId: 'asset_styling', role: 'reference', sortOrder: 0 }] },
  })
  const posted: Record<string, unknown>[] = []
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/image-gen/providers')) {
      return new Response(JSON.stringify({
        providers: [{
          id: 'fake',
          capabilities: {
            modes: ['text_to_image', 'image_to_image'],
            sizeHandling: 'arbitrary',
            maxReferences: 3,
            supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
            execution: 'sync',
          },
        }],
        defaultProvider: 'fake',
      }), {
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.includes('/image-gen/agent-jobs') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      posted.push(body)
      return new Response(JSON.stringify({
        job: {
          id: 'job_storyboard', dramaId: 'dreamloom', provider: 'mock', model: null,
          status: 'running', request: body, assetIds: null, error: null,
          createdAt: 1, updatedAt: 1,
        },
      }), { headers: { 'content-type': 'application/json' } })
    }
    if (url.includes('/image-gen/jobs')) {
      return new Response(JSON.stringify({ jobs: [] }), {
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  render(
    <AppRuntimeContext.Provider value={{ ...runtime, imageGen: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn, contentLanguage: () => runtime.session.getContentLanguage() } }}>
      <StoryboardCanvasView
        episodeId={'episode_001' as never}
        sceneId={'scene_001' as never}
        focusShotId={null}
        onSceneChange={() => {}}
      />
    </AppRuntimeContext.Provider>,
  )
  seedShot(runtime, {
    sceneId: 'scene_001' as SceneId,
    order: 0,
    description: '林萧提灯穿过码头',
    mentions: [{ characterId: 'character_001' as never, index: 0 }],
  })

  // 直出模式:点击卡片「生成」直接出图,不弹提示词编辑弹窗。
  fireEvent.click(screen.getByRole('button', { name: '素描风格' }))
  fireEvent.click(await screen.findByTestId('shot-image-gen'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByTestId('shot-image-gen')).toBeDisabled()
  expect(within(screen.getByTestId('image-area')).getByTestId('media-busy')).toHaveAttribute('data-busy', 'true')
  expect(posted).toHaveLength(0)
  // The submitted language must still match the references composed before the flush.
  screenplayLanguage.mockReturnValue('ja')
  finishSync()
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toMatchObject({
    contentLanguage: language,
    referenceAssetIds: ['asset_loc', 'asset_multi', 'asset_avatar'],
    brief: {
      references,
      note: expect.stringContaining(note),
    },
  })
})

test('dragging from the shot image moves the card and persists canvas coordinates', async () => {
  const { runtime } = renderWithRuntime(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, assetId: 'asset_original' })

  const image = await screen.findByRole('img', { name: 'SHOT 01' })
  act(() => {
    image.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 200, clientY: 200 }))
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

  const addShot = await screen.findByRole('button', { name: '新增镜头' })
  expect(addShot).toHaveTextContent('新增镜头')
  for (const name of ['素描风格', '本场剧本', '整理画布']) {
    const button = screen.getByRole('button', { name })
    expect(button.textContent).toBe('')
    expect(button.querySelector('svg')).toBeInTheDocument()
  }
  fireEvent.click(addShot)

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

test('connector endpoints use each shot surface midpoint and follow resize and drag', async () => {
  let resize: (() => void) | undefined
  const height = new Map<string, number>()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    disconnect() {}
  })
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(320)
  const top = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(36)
  const surfaceHeight = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return height.get(this.dataset.shotSurface ?? '') ?? 280
  })

  try {
    const { runtime } = renderWithRuntime(
      <StoryboardCanvasView episodeId="episode_001" sceneId="scene_001" focusShotId={null} onSceneChange={() => {}} />,
    )
    const first = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0 })
    const second = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 1 })
    expect(screen.getByTestId('canvas-connector')).toHaveAttribute('d', 'M 360 216 C 408 216, 352 216, 400 216')

    height.set(second.id, 320)
    act(() => resize?.())
    expect(screen.getByTestId('canvas-connector')).toHaveAttribute('d', 'M 360 216 C 408 216, 352 236, 400 236')

    const surface = within(screen.getByTestId(`canvas-card-${first.id}`)).getByTestId('image-area')
    fireEvent.pointerDown(surface, { button: 0, clientX: 200, clientY: 220 })
    fireEvent.pointerMove(window, { clientX: 200, clientY: 250 })
    expect(screen.getByTestId('canvas-connector')).toHaveAttribute('d', 'M 360 246 C 408 246, 352 236, 400 236')
    fireEvent.pointerUp(window, { clientX: 200, clientY: 250 })
  } finally {
    width.mockRestore()
    top.mockRestore()
    surfaceHeight.mockRestore()
    vi.unstubAllGlobals()
  }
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

test('本场剧本 opens a read-only editor with local format switching', async () => {
  const runtime = createTestRuntime()
  const { session } = runtime
  session.setFormatConfig({ ...session.getFormatConfig(), showSceneNumbers: true })
  const blocks = session.getEpisodeBlocks('episode_001')
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <StoryboardCanvasView episodeId="episode_001" sceneId="scene_003" focusShotId={null} onSceneChange={() => {}} />
    </AppRuntimeContext.Provider>,
  )

  const trigger = screen.getByRole('button', { name: '本场剧本' })
  fireEvent.click(trigger)
  const dialog = within(await screen.findByRole('dialog', { name: '本场剧本' }))
  const dialogue = await dialog.findByText('再会。', { selector: '[data-block-type="dialogue"]' })
  expect(dialogue.closest('.ProseMirror')).toHaveAttribute('contenteditable', 'false')
  expect(dialog.queryByText('我被跟踪了。')).not.toBeInTheDocument()
  const editor = dialog.getByTestId('dl-script-editor')
  const heading = editor.querySelector('.dl-scene-heading-formatted')
  expect(heading).toHaveTextContent(/3\.内\. 旧货码头 - 黄昏/)
  const reader = dialog.getByRole('region', { name: '本场剧本' })
  const hollywood = dialog.getByRole('button', { name: '好莱坞' })
  const asian = dialog.getByRole('button', { name: '亚洲' })
  expect(reader).not.toContainElement(hollywood)
  expect(hollywood).toHaveAttribute('aria-pressed', 'true')

  fireEvent.click(asian)
  expect(asian).toHaveAttribute('aria-pressed', 'true')
  expect(editor).toHaveClass('dl-format-asian')
  await waitFor(() => expect(heading).toHaveTextContent(/3\.旧货码头 黄昏 内/))
  expect(session.getPreferredFormat()).toBe('hollywood')
  expect(session.getEpisodeBlocks('episode_001')).toEqual(blocks)

  act(() => {
    expect(updateBlockText(session, { blockId: 'block_010', text: '回头见。' }).ok).toBe(true)
  })
  expect(await dialog.findByText('回头见。')).toBeInTheDocument()
  fireEvent.click(dialog.getByRole('button', { name: '关闭预览' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '本场剧本' })).not.toBeInTheDocument())
  expect(trigger).toHaveFocus()
})

test('a long shot description scrolls in a fixed field without zooming the canvas', async () => {
  const { runtime } = renderWithRuntime(
    <StoryboardCanvasView episodeId="episode_001" sceneId="scene_001" focusShotId={null} onSceneChange={() => {}} />,
  )
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '这是镜头描述。\n'.repeat(20) })
  const canvas = screen.getByTestId('canvas-plane')
  const editor = within(await screen.findByTestId(`canvas-card-${shot.id}`)).getByRole('textbox')
  const field = editor.closest('[data-shot-description-scroll]')
  expect(field).toHaveClass('h-28', 'overflow-y-auto')

  expect(fireEvent.wheel(editor, { deltaY: 120, cancelable: true })).toBe(true)
  expect(canvas.style.transform).toContain('scale(1)')
  fireEvent.wheel(editor, { deltaY: -120, ctrlKey: true, cancelable: true })
  expect(canvas.style.transform).not.toContain('scale(1)')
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
