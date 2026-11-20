import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createMemoryEntityDictionary } from '@dreamloom/script-core'
import type { Shot } from '@dreamloom/script-core'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { CanvasShotCard } from './CanvasShotCard.js'

const shot: Shot = {
  id: 'shot_1' as Shot['id'],
  episodeId: 'episode_1' as Shot['episodeId'],
  sceneId: 'scene_1' as Shot['sceneId'],
  order: 0,
  description: '镜头描述',
  createdAt: 0,
}

function renderCard(onDelete = vi.fn()) {
  const runtime = {
    entityStore: createMemoryEntityDictionary(),
    assetStore: { url: () => null },
  } as unknown as AppRuntime
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <CanvasShotCard
        shot={shot}
        number="01"
        imageUrl={null}
        onUpdate={vi.fn()}
        onDelete={onDelete}
        onUpload={vi.fn()}
        onDragHandleDown={vi.fn()}
      />
    </AppRuntimeContext.Provider>,
  )
  return onDelete
}

test('上传图片与生成并排，删除收在顶部设置旁的图标按钮中', () => {
  renderCard()

  const actions = screen.getByTestId('shot-actions')
  const upload = within(actions).getByRole('button', { name: '上传图片' })
  const generate = within(actions).getByRole('button', { name: '生成' })
  expect(upload.parentElement).toBe(generate.parentElement)
  expect(upload).toHaveClass('flex-1')
  expect(generate).toHaveClass('flex-1')

  const handle = screen.getByTestId('canvas-card-handle')
  const remove = within(handle).getByRole('button', { name: '删除卡片' })
  expect(remove).toHaveTextContent('')
  expect(remove.querySelector('svg')).not.toBeNull()
  expect(screen.queryByRole('button', { name: '更多' })).not.toBeInTheDocument()
})

test('顶部删除图标仍会先打开删除确认', () => {
  const onDelete = renderCard()
  fireEvent.click(within(screen.getByTestId('canvas-card-handle')).getByRole('button', { name: '删除卡片' }))
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
  expect(onDelete).toHaveBeenCalledTimes(1)
})
