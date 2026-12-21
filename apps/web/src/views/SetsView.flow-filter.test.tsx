import '@testing-library/jest-dom/vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { createInteractiveFlowRuntime } from '../../test/interactive-flow-fixture.js'
import { AppRuntimeContext } from '../runtime.js'
import { SetsView } from './SetsView.js'

test('sets are filtered by story flow', async () => {
  const user = userEvent.setup()
  const runtime = createInteractiveFlowRuntime()
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <SetsView />
    </AppRuntimeContext.Provider>,
  )

  expect(screen.getByText('Dock')).toBeInTheDocument()
  expect(screen.getByText('Pavilion')).toBeInTheDocument()
  const filter = screen.getByRole('combobox', { name: '按流程筛选' })
  expect(filter).toHaveTextContent('全部流程')

  await user.click(filter)
  await user.click(await screen.findByRole('option', { name: 'Pavilion route' }))

  expect(screen.queryByText('Dock')).not.toBeInTheDocument()
  expect(screen.getByText('Pavilion')).toBeInTheDocument()
})

test('the 3D scene tab links, opens, changes and unlinks a set scene', async () => {
  const user = userEvent.setup()
  const runtime = createInteractiveFlowRuntime()
  const dock = runtime.entityStore.getSets().find((item) => item.name === 'Dock')!
  runtime.entityStore.upsertSet({ ...dock, multiViewAssetId: 'legacy-image' })
  const scenes = [{ id: 'stage_dock', name: 'Dock stage' }, { id: 'stage_night', name: 'Night stage' }]
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ scenes }))
  try {
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <SetsView />
      </AppRuntimeContext.Provider>,
    )
    const card = within(screen.getByTestId(`entity-card-${dock.id}`))
    const cardTabs = within(card.getByRole('tablist', { name: 'Dock卡片视图' }))
    const imageTabs = within(card.getByRole('tablist', { name: '布景「Dock」视图' }))
    expect(cardTabs.getByRole('tab', { name: '布景信息' })).toHaveAttribute('aria-selected', 'true')
    expect(imageTabs.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['堪景图', '俯视图'])
    await user.click(cardTabs.getByRole('tab', { name: '3D 场景' }))
    expect(card.queryByRole('tab', { name: '俯视图' })).not.toBeInTheDocument()
    await user.click(card.getByRole('button', { name: '绑定 3D 场景' }))
    await user.click(await screen.findByRole('button', { name: 'Dock stage' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/dramas/interactive/scenes3d', undefined)
    expect(card.getByRole('link', { name: '打开场景 Dock stage' }))
      .toHaveAttribute('href', '#/dramas/interactive/stage/stage_dock')

    await user.click(card.getByRole('button', { name: '更换场景' }))
    await user.click(await screen.findByRole('button', { name: 'Night stage' }))
    expect(card.getByRole('link', { name: '打开场景 Night stage' })).toBeInTheDocument()
    await user.click(card.getByRole('button', { name: '3D 场景' }))
    expect(await screen.findByRole('menuitem', { name: '引用到AI' })).toBeInTheDocument()
    await user.click(await screen.findByRole('menuitem', { name: '解除绑定' }))
    expect(card.queryByRole('link', { name: /^打开场景/ })).not.toBeInTheDocument()
    expect(runtime.entityStore.getSet(dock.id)).toEqual({ ...dock, multiViewAssetId: 'legacy-image' })
    await user.click(cardTabs.getByRole('tab', { name: '布景信息' }))
    expect(card.getByRole('tab', { name: '俯视图' })).toBeInTheDocument()
  } finally {
    fetchMock.mockRestore()
  }
})
