import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { CanvasShotCard, type ShotVideoGen } from '../src/components/CanvasShotCard.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { createTestRuntime } from './helpers.js'
import type { Shot } from '@dreamloom/script-core'
import type { VideoGenProviderDto } from '../src/videogen/api.js'

const shot: Shot = {
  id: 'shot_1',
  episodeId: 'episode_001',
  sceneId: 'scene_001',
  order: 0,
  framing: '中近景 (MCU)',
  angle: '平视',
  movement: '固定',
  lens: '50mm',
  description: '旧描述',
  createdAt: 0,
}

type CardProps = Partial<Parameters<typeof CanvasShotCard>[0]>

const renderCard = (over: CardProps = {}) => {
  // CanvasShotCard reads entityStore via useAppRuntime(), so the card is
  // always rendered under a provider; rerender keeps the same wrapper.
  const runtime = createTestRuntime()
  const element = (props: CardProps) => (
    <AppRuntimeContext.Provider value={runtime}>
      <CanvasShotCard
        shot={shot}
        number="01"
        imageUrl={null}
        onUpdate={() => {}}
        onDelete={() => {}}
        onUpload={() => {}}
        onDragHandleDown={() => {}}
        {...props}
      />
    </AppRuntimeContext.Provider>
  )
  const result = render(element(over))
  return { ...result, rerender: (props: CardProps = {}) => result.rerender(element(props)) }
}

test('drag strip shows SHOT number instead of 分镜', () => {
  renderCard()
  const handle = screen.getByTestId('canvas-card-handle')
  expect(within(handle).getByText('SHOT 01')).toBeInTheDocument()
  expect(within(handle).queryByText('分镜')).not.toBeInTheDocument()
})

test('tags and description live inside the same bordered container', () => {
  renderCard()
  const container = screen.getByTestId('shot-body-container')
  expect(container).toBeInTheDocument()
  expect(within(container).getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(within(container).getByRole('textbox')).toBeInTheDocument()
})

test('drag strip holds the settings icon — no 镜头 text; 生成 stays disabled', () => {
  renderCard()
  const handle = screen.getByTestId('canvas-card-handle')
  expect(within(handle).getByRole('button', { name: '镜头设置' })).toBeInTheDocument()
  expect(within(handle).queryByText('镜头')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '生成' })).toBeDisabled()
})

test('the description editor shows the current description', () => {
  renderCard()
  expect(screen.getByRole('textbox')).toHaveTextContent('旧描述')
})

test('blur commits description and mentions through onUpdate', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  fireEvent.blur(screen.getByRole('textbox'))
  expect(onUpdate).toHaveBeenCalledWith({ ...shot, description: '旧描述', mentions: [] })
})

test('choosing a file uploads straight onto the card', () => {
  const onUpload = vi.fn()
  renderCard({ onUpload })
  const input = screen.getByTestId('shot-image-input')
  fireEvent.change(input, { target: { files: [new File(['x'], 'shot.png', { type: 'image/png' })] } })
  expect(onUpload).toHaveBeenCalledTimes(1)
})

test('the upload icon hides once an image is set (replace via the ⋯ menu)', () => {
  const { rerender } = renderCard()
  expect(screen.getByRole('button', { name: '上传图片' })).toBeInTheDocument()

  rerender({ shot: { ...shot, assetId: 'asset_1' }, imageUrl: '/api/assets/asset_1' })
  expect(screen.queryByRole('button', { name: '上传图片' })).not.toBeInTheDocument()
  // …but the preview button takes its place.
  expect(screen.getByRole('button', { name: '预览图片' })).toBeInTheDocument()
})

test('header strip drags the card, but the settings icon does not start a drag', () => {
  const onDragHandleDown = vi.fn()
  renderCard({ onDragHandleDown })
  fireEvent.pointerDown(screen.getByTestId('canvas-card-handle'), { button: 0 })
  expect(onDragHandleDown).toHaveBeenCalledTimes(1)
  onDragHandleDown.mockClear()
  fireEvent.pointerDown(screen.getByRole('button', { name: '镜头设置' }), { button: 0 })
  expect(onDragHandleDown).not.toHaveBeenCalled()
})

test('settings popover offers predefined options and commits on close', async () => {
  const onUpdate = vi.fn()
  renderCard({
    shot: { ...shot, framing: undefined, angle: undefined, movement: undefined, lens: undefined },
    onUpdate,
  })
  fireEvent.click(screen.getByRole('button', { name: '镜头设置' }))
  const popover = await screen.findByTestId('shot-settings-popover')
  // Options are dropdown selects, not free-text inputs.
  expect(within(popover).queryByRole('textbox')).not.toBeInTheDocument()

  fireEvent.click(within(popover).getByRole('combobox', { name: '景别' }))
  // Base UI 需要先 pointer 经过选项完成高亮,click 才会提交(jsdom 不合成该序列)。
  const framingOption = await screen.findByRole('option', { name: '近景 (CU)' })
  fireEvent.mouseMove(framingOption)
  fireEvent.click(framingOption)

  fireEvent.click(within(popover).getByRole('combobox', { name: '焦距' }))
  const lensOption = await screen.findByRole('option', { name: '85mm' })
  fireEvent.mouseMove(lensOption)
  fireEvent.click(lensOption)

  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => {
    expect(screen.queryByTestId('shot-settings-popover')).not.toBeInTheDocument()
  })
  expect(onUpdate).toHaveBeenCalledTimes(1)
  const next = onUpdate.mock.calls[0]![0] as Shot
  expect(next.framing).toBe('近景 (CU)')
  expect(next.lens).toBe('85mm')
  expect(next.angle).toBeUndefined()
  expect(next.movement).toBeUndefined()
})

test('selecting 未设置 clears a previously set value', async () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  fireEvent.click(screen.getByRole('button', { name: '镜头设置' }))
  const popover = await screen.findByTestId('shot-settings-popover')
  fireEvent.click(within(popover).getByRole('combobox', { name: '景别' }))
  const noneOption = await screen.findByRole('option', { name: '未设置' })
  fireEvent.mouseMove(noneOption)
  fireEvent.click(noneOption)
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => {
    expect(screen.queryByTestId('shot-settings-popover')).not.toBeInTheDocument()
  })
  expect(onUpdate).toHaveBeenCalledTimes(1)
  expect((onUpdate.mock.calls[0]![0] as Shot).framing).toBeUndefined()
})

test('更多 menu: 上传图片 picks a file via the hidden input', async () => {
  renderCard()
  const input = screen.getByTestId('shot-image-input')
  const pick = vi.spyOn(input, 'click').mockImplementation(() => {})
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '上传图片' }))
  expect(pick).toHaveBeenCalledTimes(1)
})

test('更多 menu: 移除图片 only shows when the shot has an image', async () => {
  const onUpdate = vi.fn()
  const withImage = { ...shot, assetId: 'asset_1' }
  const { rerender } = renderCard({ shot: withImage, imageUrl: '/api/assets/asset_1', onUpdate })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '移除图片' }))
  expect(onUpdate).toHaveBeenCalledTimes(1)
  expect((onUpdate.mock.calls[0]![0] as Shot).assetId).toBeUndefined()

  rerender({ onUpdate })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  // No image → the item is hidden entirely, not just disabled.
  expect(await screen.findByRole('menuitem', { name: '上传图片' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: '移除图片' })).not.toBeInTheDocument()
})

test('更多 menu: 删除卡片 asks for confirmation then deletes', async () => {
  const onDelete = vi.fn()
  renderCard({ onDelete })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除卡片' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  expect(onDelete).toHaveBeenCalledTimes(1)
})

// ── 生成视频 ────────────────────────────────────────────────────────────────

const videoProviders: VideoGenProviderDto[] = [
  {
    id: 'seedance',
    capabilities: {
      modes: ['text_to_video', 'image_to_video'],
      aspectRatios: ['16:9', '9:16'],
      durationRange: [4, 15],
      resolutions: ['480p', '720p', '1080p'],
      maxFrames: 2,
      frameInput: 'url',
      supports: {
        seed: true,
        negativePrompt: false,
        watermark: true,
        audio: true,
        cameraFixed: true,
        lastFrame: true,
      },
      execution: 'async',
    },
  },
]

const videoGenFor = (over: Partial<ShotVideoGen> = {}): ShotVideoGen => ({
  providers: videoProviders,
  defaultProvider: 'seedance',
  state: { activeJob: null, videoAssetId: null, failedJob: null },
  generate: vi.fn(async () => {}),
  ...over,
})

const shotWithImage: Shot = { ...shot, assetId: 'asset_1' }

test('生成视频 is hidden when the card gets no videoGen prop', async () => {
  renderCard()
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  expect(await screen.findByRole('menuitem', { name: '上传图片' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: '生成视频' })).not.toBeInTheDocument()
})

test('生成视频 is disabled with a hint until the shot has an image', async () => {
  renderCard({ videoGen: videoGenFor() })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  const item = await screen.findByRole('menuitem', { name: '生成视频' })
  expect(item).toHaveAttribute('aria-disabled', 'true')
  expect(item).toHaveAttribute('title', '需先有分镜图（上传图片）')
})

test('生成视频 is disabled while a job is running or no provider is configured', async () => {
  const running = videoGenFor({
    state: {
      activeJob: { id: 'vidjob_1' } as ShotVideoGen['state']['activeJob'],
      videoAssetId: null,
      failedJob: null,
    },
  })
  const { rerender } = renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: running,
  })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  expect(await screen.findByRole('menuitem', { name: '生成视频' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  fireEvent.keyDown(document, { key: 'Escape' })

  rerender({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({ providers: [], defaultProvider: null }),
  })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  const item = await screen.findByRole('menuitem', { name: '生成视频' })
  expect(item).toHaveAttribute('aria-disabled', 'true')
  expect(item).toHaveAttribute('title', '未配置视频生成服务')
})

test('生成视频 opens a prefilled dialog; submit delegates to generate', async () => {
  const generate = vi.fn(async () => {})
  renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({ generate }),
  })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '生成视频' }))

  const dialog = await screen.findByTestId('video-gen-dialog')
  // Prompt is seeded with the movement prefix + description.
  expect(within(dialog).getByLabelText('提示词')).toHaveValue('固定镜头：旧描述')
  // A single provider → no provider select.
  expect(within(dialog).queryByLabelText('生成服务')).not.toBeInTheDocument()

  fireEvent.click(within(dialog).getByRole('button', { name: '开始生成' }))
  await waitFor(() => expect(generate).toHaveBeenCalledTimes(1))
  expect(generate).toHaveBeenCalledWith({
    prompt: '固定镜头：旧描述',
    durationSec: 5,
    resolution: '720p',
    aspectRatio: '16:9',
    provider: 'seedance',
  })
  // Success closes the dialog.
  await waitFor(() => expect(screen.queryByTestId('video-gen-dialog')).not.toBeInTheDocument())
})

test('a failed generate keeps the dialog open with the error message', async () => {
  const generate = vi.fn(async () => {
    throw new Error('provider exploded')
  })
  renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({ generate }),
  })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '生成视频' }))
  const dialog = await screen.findByTestId('video-gen-dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: '开始生成' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('provider exploded')
  expect(screen.getByTestId('video-gen-dialog')).toBeInTheDocument()
})

test('a running job veils the image area', () => {
  renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({
      state: {
        activeJob: { id: 'vidjob_1' } as ShotVideoGen['state']['activeJob'],
        videoAssetId: null,
        failedJob: null,
      },
    }),
  })
  expect(screen.getByTestId('shot-video-progress')).toBeInTheDocument()
})

test('a succeeded job renders an inline video player via assetStore.url', () => {
  renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({
      state: { activeJob: null, videoAssetId: 'asset_v1', failedJob: null },
    }),
  })
  const video = screen.getByTestId('shot-video')
  // helpers.tsx assetStore.url(assetId) → `/api/assets/<id>`
  expect(video).toHaveAttribute('src', '/api/assets/asset_v1')
  expect(video).toHaveAttribute('controls')
  expect(video).toHaveAttribute('preload', 'metadata')
})

test('a failed job shows an error strip whose 重试 reopens the dialog', async () => {
  renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({
      state: {
        activeJob: null,
        videoAssetId: null,
        failedJob: {
          id: 'vidjob_1',
          error: { code: 'PROVIDER_ERROR', message: 'boom' },
        } as ShotVideoGen['state']['failedJob'],
      },
    }),
  })
  const strip = screen.getByTestId('shot-video-error')
  expect(strip).toHaveTextContent('boom')
  fireEvent.click(within(strip).getByRole('button', { name: '重试' }))
  expect(await screen.findByTestId('video-gen-dialog')).toBeInTheDocument()
})
