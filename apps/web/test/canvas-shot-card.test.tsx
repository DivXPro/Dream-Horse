import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CanvasShotCard, type ShotVideoGen } from '../src/components/CanvasShotCard.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { createTestRuntime } from './helpers.js'
import type { Shot } from '@dreamloom/script-core'
import type { ImageGenJobDto } from '../src/imagegen/api.js'
import type { VideoGenProviderDto } from '../src/videogen/api.js'
import type { VideoBrief } from '../src/videogen/brief.js'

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
        onDragStart={() => {}}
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

test('the card footer exposes a labeled generation button and an icon-only menu', () => {
  renderCard()
  const handle = screen.getByTestId('canvas-card-handle')
  const footer = screen.getByRole('group', { name: '节点操作' })
  expect(screen.getByTestId('shot-body-container').compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  const generate = within(footer).getByRole('button', { name: '生图' })
  expect(generate).toHaveTextContent('生图')
  expect(generate).toBeDisabled()
  const more = within(footer).getByRole('button', { name: '更多' })
  expect(more).toHaveTextContent(/^$/)
  expect(more.querySelector('svg')).not.toBeNull()
  expect(within(handle).getByRole('button', { name: '镜头设置' })).toBeInTheDocument()
  expect(screen.queryByRole('toolbar', { name: '节点操作' })).not.toBeInTheDocument()
})

test('the image generation tooltip shows the short action name', async () => {
  const user = userEvent.setup()
  renderCard({
    imageGen: {
      state: { activeJob: null, assetId: null, succeededJobId: null, failedJob: null },
      generate: async () => {},
    },
  })
  await user.hover(screen.getByRole('button', { name: '生图' }))
  expect(await screen.findByRole('tooltip')).toHaveTextContent(/^生成图片$/)
})

test('the description editor shows the current description', () => {
  renderCard()
  expect(screen.getByRole('textbox')).toHaveTextContent('旧描述')
})

test('blur commits the edited description and mentions through onUpdate', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  const editor = screen.getByRole('textbox')
  editor.focus()
  window.getSelection()!.collapse(editor.querySelector('p')!.firstChild!, 1)
  document.dispatchEvent(new Event('selectionchange'))
  fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true })
  fireEvent.blur(editor)
  expect(onUpdate).toHaveBeenCalledExactlyOnceWith({ ...shot, description: '旧\n描述', mentions: [] })
})

test('choosing a file uploads straight onto the card', () => {
  const onUpload = vi.fn()
  renderCard({ onUpload })
  const input = screen.getByTestId('shot-image-input')
  fireEvent.change(input, { target: { files: [new File(['x'], 'shot.png', { type: 'image/png' })] } })
  expect(onUpload).toHaveBeenCalledTimes(1)
})

test('the empty image offers upload and an existing image keeps its preview button', () => {
  const { rerender } = renderCard()
  const imageArea = screen.getByTestId('image-area')
  expect(within(imageArea).getByRole('button', { name: '上传图片' })).toBeInTheDocument()

  rerender({ shot: { ...shot, assetId: 'asset_1' }, imageUrl: '/api/assets/asset_1' })
  expect(within(imageArea).queryByRole('button', { name: '上传图片' })).not.toBeInTheDocument()
  expect(within(imageArea).getByRole('button', { name: '预览图片' })).toBeInTheDocument()
})

test('the title and image surface can start a drag while interactive targets stay still', () => {
  const onDragStart = vi.fn()
  renderCard({ onDragStart, imageUrl: '/api/assets/asset_1' })
  fireEvent.pointerDown(screen.getByTestId('canvas-card-handle'), { button: 0 })
  fireEvent.pointerDown(screen.getByRole('img', { name: 'SHOT 01' }), { button: 0 })
  expect(onDragStart).toHaveBeenCalledTimes(2)
  onDragStart.mockClear()
  fireEvent.pointerDown(screen.getByRole('button', { name: '镜头设置' }), { button: 0 })
  fireEvent.pointerDown(screen.getByRole('button', { name: '更多' }), { button: 0 })
  fireEvent.pointerDown(screen.getByRole('button', { name: '预览图片' }), { button: 0 })
  fireEvent.pointerDown(screen.getByRole('textbox'), { button: 0 })
  expect(onDragStart).not.toHaveBeenCalled()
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
  for (const field of ['景别', '机位', '运动', '焦距']) {
    const select = within(popover).getByRole('combobox', { name: field })
    expect(select.parentElement).toHaveClass('flex-col')
    expect(select.previousElementSibling).toHaveTextContent(field)
    expect(select).toHaveClass('w-full')
  }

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

test('the footer menu picks a replacement file via the hidden input', async () => {
  renderCard({ shot: { ...shot, assetId: 'asset_1' }, imageUrl: '/api/assets/asset_1' })
  const input = screen.getByTestId('shot-image-input')
  const pick = vi.spyOn(input, 'click').mockImplementation(() => {})
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '上传图片' }))
  expect(pick).toHaveBeenCalledTimes(1)
})

test('the footer menu removes the shot image and hides the action on empty shots', async () => {
  const onUpdate = vi.fn()
  const withImage = { ...shot, assetId: 'asset_1' }
  const { rerender } = renderCard({ shot: withImage, imageUrl: '/api/assets/asset_1', onUpdate })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '移除图片' }))
  expect(onUpdate).toHaveBeenCalledExactlyOnceWith(shot)

  rerender({ onUpdate })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  const menu = await screen.findByRole('menu')
  expect(within(menu).queryByRole('menuitem', { name: '移除图片' })).not.toBeInTheDocument()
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

const emptyBrief: VideoBrief = { shotDescription: '', camera: {}, characters: [], set: null }

const videoGenFor = (over: Partial<ShotVideoGen> = {}): ShotVideoGen => ({
  providers: videoProviders,
  defaultProvider: 'seedance',
  state: { activeJob: null, videoAssetId: null, failedJob: null, latestComposedPrompt: null },
  brief: emptyBrief,
  generate: vi.fn(async () => {}),
  ...over,
})

const shotWithImage: Shot = { ...shot, assetId: 'asset_1' }

test('the footer menu offers image actions when video generation is unavailable', async () => {
  renderCard({ shot: shotWithImage, imageUrl: '/api/assets/asset_1' })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  const menu = await screen.findByRole('menu')
  expect(within(menu).getByRole('menuitem', { name: '移除图片' })).toBeInTheDocument()
  expect(within(menu).queryByRole('menuitem', { name: '生成视频' })).not.toBeInTheDocument()
})

test('生成视频 is never gated: opens the dialog even without an image (文生视频)', async () => {
  renderCard({ videoGen: videoGenFor() })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  const item = await screen.findByRole('menuitem', { name: '生成视频' })
  expect(item).not.toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(item)
  const dialog = await screen.findByTestId('video-gen-dialog')
  // No storyboard image → the dialog announces the text-to-video fallback.
  expect(within(dialog).getByText(/文生视频/)).toBeInTheDocument()
  expect(within(dialog).getByLabelText('提示词')).toHaveValue('固定镜头：旧描述')
})

test('3D 截图 opens from the more menu without a standalone trigger', async () => {
  const user = userEvent.setup()
  const onStageReferenceChange = vi.fn()
  renderCard({ onStageReferenceChange })
  const footer = screen.getByRole('group', { name: '节点操作' })
  expect(within(footer).queryByRole('button', { name: '3D 截图' })).not.toBeInTheDocument()
  await user.click(within(footer).getByRole('button', { name: '更多' }))
  await user.click(await screen.findByRole('menuitem', { name: '3D 截图' }))
  expect(await screen.findByRole('dialog', { name: '3D 截图' })).toBeInTheDocument()
})

test('生成视频 seeds mixed inline mention names and deleted-prop snapshots, never ids', async () => {
  const mentionedShot: Shot = {
    ...shot,
    description: '拿起,转身。',
    mentions: [
      { propId: 'prop_gone' as never, name: '旧怀表', index: 2 },
      { characterId: 'character_001' as never, index: 5 },
    ],
  }
  renderCard({ shot: mentionedShot, videoGen: videoGenFor() })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '生成视频' }))
  const prompt = within(await screen.findByTestId('video-gen-dialog')).getByLabelText('提示词')
  expect(prompt).toHaveValue('固定镜头：拿起旧怀表,转身林萧。')
  expect(prompt).not.toHaveValue(expect.stringContaining('prop_gone'))
  expect(prompt).not.toHaveValue(expect.stringContaining('character_001'))
})

test('生成视频 stays clickable while a job runs and with no providers configured', async () => {
  const running = videoGenFor({
    state: {
      activeJob: { id: 'vidjob_1' } as ShotVideoGen['state']['activeJob'],
      videoAssetId: null,
      failedJob: null,
      latestComposedPrompt: null,
    },
  })
  const { rerender } = renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: running,
  })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  expect(await screen.findByRole('menuitem', { name: '生成视频' })).not.toHaveAttribute(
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
  // Empty providers still opens the dialog; submission surfaces the
  // server's PROVIDER_NOT_CONFIGURED error inline.
  const item = await screen.findByRole('menuitem', { name: '生成视频' })
  fireEvent.click(item)
  expect(await screen.findByTestId('video-gen-dialog')).toBeInTheDocument()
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
        latestComposedPrompt: null,
      },
    }),
  })
  expect(screen.getByTestId('shot-video-progress')).toBeInTheDocument()
  const overlay = screen.getByTestId('media-busy')
  expect(overlay).toHaveAttribute('data-busy', 'true')
  expect(overlay.querySelector('canvas')).not.toBeNull()
})

test('a succeeded job renders an inline video player via assetStore.url', () => {
  renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({
      state: { activeJob: null, videoAssetId: 'asset_v1', failedJob: null, latestComposedPrompt: null },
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
        latestComposedPrompt: null,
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

test('a running shot image job that fails opens an alert outside the card', async () => {
  const generate = vi.fn(async () => {})
  const activeJob = {
    id: 'image_job',
    status: 'running',
  } as ImageGenJobDto
  const failedJob: ImageGenJobDto = {
    ...activeJob,
    status: 'failed',
    error: { code: 'FAILED', message: 'image provider failed' },
  }
  const state = { activeJob, assetId: null, succeededJobId: null, failedJob: null }
  const { rerender } = renderCard({ imageGen: { state, generate } })

  rerender({ imageGen: { state: { ...state, activeJob: null, failedJob }, generate } })
  const dialog = await screen.findByRole('alertdialog', { name: '画面生成失败' })
  expect(dialog).toHaveTextContent('image provider failed')
  const card = screen.getByTestId('canvas-card-shot_1')
  expect(card).not.toContainElement(dialog)
  expect(card).not.toHaveTextContent('image provider failed')
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())

  fireEvent.click(within(card).getByRole('button', { name: '画面生成失败' }))
  const details = await screen.findByRole('alertdialog', { name: '画面生成失败' })
  fireEvent.click(within(details).getByRole('button', { name: '重试' }))
  expect(generate).toHaveBeenCalledOnce()
})

test('the dialog lists the brief materials: frame, set, characters, camera', async () => {
  renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({
      brief: {
        shotDescription: '旧描述',
        camera: { framing: '中近景 (MCU)', movement: '固定' },
        characters: [
          { name: '林晚', appearance: '短发', avatarAssetId: 'asset_avatar_1' },
          { name: '周正' },
        ],
        set: { name: '会议室' },
      },
    }),
  })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '生成视频' }))
  const dialog = await screen.findByTestId('video-gen-dialog')
  const materials = within(dialog).getByTestId('video-gen-materials')
  expect(within(materials).getByText('分镜图·首帧')).toBeInTheDocument()
  expect(within(materials).getByText('场景·会议室')).toBeInTheDocument()
  expect(within(materials).getByText('林晚')).toBeInTheDocument()
  expect(within(materials).getByText('周正')).toBeInTheDocument()
  // The character chip carries the avatar through assetStore.url.
  const avatar = within(materials).getByRole('img')
  expect(avatar).toHaveAttribute('src', '/api/assets/asset_avatar_1')
  expect(within(materials).getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(within(materials).getByText('固定')).toBeInTheDocument()
})

test('the dialog shows the empty-materials hint when the brief has nothing', async () => {
  // shot (no assetId) + emptyBrief: no frame, no set, no characters.
  // Camera chips still render from... nothing — the fixture shot's camera
  // terms are NOT part of an empty brief, so the hint must appear.
  renderCard({ videoGen: videoGenFor() })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '生成视频' }))
  const dialog = await screen.findByTestId('video-gen-dialog')
  const materials = within(dialog).getByTestId('video-gen-materials')
  expect(within(materials).getByText(/未关联角色、布景或镜头参数/)).toBeInTheDocument()
})

test('a succeeded job with a composed prompt shows the expandable 最终提示词', () => {
  renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({
      state: {
        activeJob: null,
        videoAssetId: 'asset_v1',
        failedJob: null,
        latestComposedPrompt: '场景:会议室\n角色:林晚\n内容:她摔下文件',
      },
    }),
  })
  const details = screen.getByTestId('shot-composed-prompt')
  expect(within(details).getByText('最终提示词')).toBeInTheDocument()
  expect(details).toHaveTextContent('场景:会议室')
  expect(details).toHaveTextContent('内容:她摔下文件')
})

test('no composed prompt (v1 job) → no 最终提示词 strip', () => {
  renderCard({
    shot: shotWithImage,
    imageUrl: '/api/assets/asset_1',
    videoGen: videoGenFor({
      state: { activeJob: null, videoAssetId: 'asset_v1', failedJob: null, latestComposedPrompt: null },
    }),
  })
  expect(screen.getByTestId('shot-video')).toBeInTheDocument()
  expect(screen.queryByTestId('shot-composed-prompt')).not.toBeInTheDocument()
})
