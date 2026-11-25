import { fireEvent, render, screen } from '@testing-library/react'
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
        onDragStart={vi.fn()}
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
