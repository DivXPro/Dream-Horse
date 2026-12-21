import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { createMemoryEntityDictionary } from '@dreamloom/script-core'
import type { Shot } from '@dreamloom/script-core'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { CanvasShotCard, type ShotVideoGen } from './CanvasShotCard.js'
import type { VideoGenCapabilitiesDto } from '../videogen/api.js'

const shot: Shot = {
  id: 'shot_1' as Shot['id'],
  episodeId: 'episode_1' as Shot['episodeId'],
  sceneId: 'scene_1' as Shot['sceneId'],
  order: 0,
  description: '镜头描述',
  createdAt: 0,
}

function renderCard(onDelete = vi.fn(), videoGen?: ShotVideoGen, cardShot = shot) {
  const runtime = {
    entityStore: createMemoryEntityDictionary(),
    assetStore: { url: () => null },
  } as unknown as AppRuntime
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <CanvasShotCard
        shot={cardShot}
        number="01"
        imageUrl={null}
        onUpdate={vi.fn()}
        onDelete={onDelete}
        onUpload={vi.fn()}
        onDragStart={vi.fn()}
        {...(videoGen ? { videoGen } : {})}
      />
    </AppRuntimeContext.Provider>,
  )
  return onDelete
}

test('底部更多菜单中的删除卡片先打开删除确认', async () => {
  const onDelete = renderCard()
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除卡片' }))
  expect(onDelete).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  expect(onDelete).toHaveBeenCalledTimes(1)
})

test('the canvas video dialog submits a grouped model with its own output limits', async () => {
  const capabilities: VideoGenCapabilitiesDto = {
    modes: ['text_to_video', 'image_to_video'],
    resolutions: ['720p'],
    aspectRatios: ['16:9'],
    durationRange: [4, 15],
    maxFrames: 1,
    frameInput: 'url',
    supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: false, keyframes: false },
    execution: 'async',
  }
  const generate = vi.fn(async () => {})
  renderCard(vi.fn(), {
    defaultProvider: 'legacy',
    providers: [
      { id: 'legacy', label: 'Legacy Video', capabilities, modelModes: [] },
      {
        id: 'alternate',
        label: 'Alternate Video',
        defaultModel: 'landscape',
        modelModes: [],
        capabilities,
        models: [
          { id: 'landscape', label: 'Landscape Video', capabilities },
          {
            id: 'portrait',
            label: 'Portrait Video',
            capabilities: { ...capabilities, resolutions: ['1080p'], aspectRatios: ['9:16'], durationRange: [8, 10] },
          },
        ],
      },
    ],
    state: { activeJob: null, latestComposedPrompt: null, videoAssetId: null, failedJob: null },
    brief: { shotDescription: '', camera: {}, characters: [], set: null },
    generate,
  }, { ...shot, assetId: 'shot-image' })

  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  const menu = within(await screen.findByRole('menu'))
  expect(menu.getAllByRole('menuitem').slice(-2)).toEqual([
    menu.getByRole('menuitem', { name: '移除图片' }),
    menu.getByRole('menuitem', { name: '删除卡片' }),
  ])
  expect(menu.queryAllByRole('separator')).toHaveLength(0)
  fireEvent.click(menu.getByRole('menuitem', { name: '生成视频' }))
  const dialog = await screen.findByRole('dialog')
  const user = userEvent.setup()
  await user.click(within(dialog).getByRole('combobox', { name: '选择模型' }))
  const portrait = await screen.findByRole('option', { name: 'Portrait Video' })
  expect(portrait.closest('[data-slot="select-group"]')).toHaveTextContent('Alternate Video')
  await user.click(portrait)
  expect(within(dialog).getByRole('spinbutton')).toHaveAttribute('min', '8')
  expect(within(dialog).getByRole('spinbutton')).toHaveAttribute('max', '10')
  fireEvent.click(within(dialog).getByRole('button', { name: '开始生成' }))
  await waitFor(() => expect(generate).toHaveBeenCalledWith({
    prompt: '镜头描述',
    provider: 'alternate',
    model: 'portrait',
    resolution: '1080p',
    aspectRatio: '9:16',
    durationSec: 8,
  }))
})
