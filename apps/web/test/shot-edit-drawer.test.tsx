import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { ShotEditDrawer } from '../src/components/ShotEditDrawer.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { renderWithRuntime } from './helpers.js'
import type { Shot } from '@dreamloom/script-core'

const existing: Shot = {
  id: 'shot_1',
  episodeId: 'episode_001',
  sceneId: 'scene_001',
  order: 0,
  framing: '中近景 (MCU)',
  description: '旧描述',
  createdAt: 0,
}

test('new shot: fills fields, uploads image, saves via onSave', async () => {
  const onSave = vi.fn()
  const { runtime } = renderWithRuntime(
    <ShotEditDrawer
      open
      isNew
      defaultSceneId="scene_001"
      defaultEpisodeId="episode_001"
      defaultOrder={2}
      onOpenChange={() => {}}
      onSave={onSave}
      onDelete={() => {}}
    />,
  )
  fireEvent.change(screen.getByLabelText('景别'), { target: { value: '特写 (CU)' } })
  fireEvent.change(screen.getByLabelText('镜头描述'), { target: { value: '推近主角。' } })

  const file = new File(['png'], 'shot.png', { type: 'image/png' })
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  fireEvent.change(screen.getByTestId('shot-image-input'), { target: { files: [file] } })
  await waitFor(() => expect(uploadSpy).toHaveBeenCalledWith(file, 'storyboard_shot'))

  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(onSave).toHaveBeenCalled()
  const saved = onSave.mock.calls[0]![0] as Shot
  expect(saved.sceneId).toBe('scene_001')
  expect(saved.order).toBe(2)
  expect(saved.framing).toBe('特写 (CU)')
  expect(saved.description).toBe('推近主角。')
  expect(saved.assetId).toBe('asset_test')
})

test('edit shot: preloads values and saves updates', () => {
  const onSave = vi.fn()
  renderWithRuntime(
    <ShotEditDrawer
      open
      shot={existing}
      onOpenChange={() => {}}
      onSave={onSave}
      onDelete={() => {}}
    />,
  )
  expect(screen.getByLabelText('景别')).toHaveValue('中近景 (MCU)')
  expect(screen.getByLabelText('镜头描述')).toHaveValue('旧描述')
  fireEvent.change(screen.getByLabelText('镜头描述'), { target: { value: '新描述' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  const saved = onSave.mock.calls[0]![0] as Shot
  expect(saved.id).toBe('shot_1')
  expect(saved.description).toBe('新描述')
})

test('delete asks for confirmation then calls onDelete', async () => {
  const onDelete = vi.fn()
  renderWithRuntime(
    <ShotEditDrawer open shot={existing} onOpenChange={() => {}} onSave={() => {}} onDelete={onDelete} />,
  )
  fireEvent.click(screen.getByRole('button', { name: '删除' }))
  expect(await screen.findByText('确定删除该镜头吗？此操作不可撤销。')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
  expect(onDelete).toHaveBeenCalledWith('shot_1')
})

test('new mode regenerates id on each open when drawer stays mounted', () => {
  const onSave = vi.fn()
  const { rerender, runtime } = renderWithRuntime(
    <ShotEditDrawer open={false} isNew onOpenChange={() => {}} onSave={onSave} onDelete={() => {}} />,
  )
  const wrapper = (ui: ReactElement) => (
    <AppRuntimeContext.Provider value={runtime}>{ui}</AppRuntimeContext.Provider>
  )

  rerender(wrapper(<ShotEditDrawer open isNew onOpenChange={() => {}} onSave={onSave} onDelete={() => {}} />))
  fireEvent.change(screen.getByLabelText('镜头描述'), { target: { value: '第一镜' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  const firstId = (onSave.mock.calls[0]![0] as Shot).id

  rerender(wrapper(<ShotEditDrawer open={false} isNew onOpenChange={() => {}} onSave={onSave} onDelete={() => {}} />))
  rerender(wrapper(<ShotEditDrawer open isNew onOpenChange={() => {}} onSave={onSave} onDelete={() => {}} />))
  fireEvent.change(screen.getByLabelText('镜头描述'), { target: { value: '第二镜' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  const secondId = (onSave.mock.calls[1]![0] as Shot).id

  expect(secondId).not.toBe(firstId)
})

test('edit preserves canvas coordinates', async () => {
  const onSave = vi.fn()
  renderWithRuntime(
    <ShotEditDrawer
      open
      isNew={false}
      shot={{ ...existing, canvasX: 120, canvasY: 240 }}
      onOpenChange={() => {}}
      onSave={onSave}
      onDelete={() => {}}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(onSave).toHaveBeenCalled())
  expect(onSave.mock.calls[0]![0].canvasX).toBe(120)
  expect(onSave.mock.calls[0]![0].canvasY).toBe(240)
})
