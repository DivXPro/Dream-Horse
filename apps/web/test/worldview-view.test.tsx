import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { WorldviewView } from '../src/views/WorldviewView.js'
import { renderWithRuntime } from './helpers.js'

function seed(id: string, name: string, sortOrder: number) {
  return { id, name, content: `${name}内容`, sortOrder, createdAt: sortOrder + 1 }
}

test('empty state, cancel create, save create and edit round-trip', async () => {
  const { runtime } = renderWithRuntime(<WorldviewView />)
  expect(screen.getByText('还没有世界观设定')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '新建设定' }))
  let sheet = await screen.findByTestId('world-setting-edit-sheet')
  fireEvent.click(within(sheet).getByRole('button', { name: '取消' }))
  expect(runtime.entityStore.getWorldSettings()).toHaveLength(0)

  fireEvent.click(screen.getByRole('button', { name: '新建设定' }))
  sheet = await screen.findByTestId('world-setting-edit-sheet')
  fireEvent.change(within(sheet).getByLabelText('设定名称'), { target: { value: '  核心规则  ' } })
  fireEvent.change(within(sheet).getByLabelText('设定内容'), { target: { value: '愿望必须等价交换' } })
  fireEvent.click(within(sheet).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSettings()).toHaveLength(1))
  expect(runtime.entityStore.getWorldSettings()[0]?.name).toBe('核心规则')

  const card = await screen.findByTestId(`world-setting-card-${runtime.entityStore.getWorldSettings()[0]!.id}`)
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  sheet = await screen.findByTestId('world-setting-edit-sheet')
  fireEvent.change(within(sheet).getByLabelText('设定内容'), { target: { value: '修改后的规则' } })
  fireEvent.click(within(sheet).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSettings()[0]?.content).toBe('修改后的规则'))
})

test('template appends, ordering persists and delete requires confirmation', async () => {
  const { runtime } = renderWithRuntime(<WorldviewView />)
  act(() => { runtime.entityStore.upsertWorldSetting(seed('world_a', '已有设定', 0)) })
  fireEvent.click(screen.getByRole('button', { name: '应用短剧模板' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSettings()).toHaveLength(5))
  expect(runtime.entityStore.getWorldSetting('world_a')?.content).toBe('已有设定内容')

  fireEvent.click(within(screen.getByTestId('world-setting-card-world_a')).getByRole('button', { name: '下移' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSetting('world_a')?.sortOrder).toBe(1))

  fireEvent.click(within(screen.getByTestId('world-setting-card-world_a')).getByRole('button', { name: '删除' }))
  expect(runtime.entityStore.getWorldSetting('world_a')).toBeDefined()
  fireEvent.click(await screen.findByRole('button', { name: '取消' }))
  expect(runtime.entityStore.getWorldSetting('world_a')).toBeDefined()
  fireEvent.click(within(screen.getByTestId('world-setting-card-world_a')).getByRole('button', { name: '删除' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSetting('world_a')).toBeUndefined())
})

test('blank name is rejected and first/last ordering controls are disabled', async () => {
  const { runtime } = renderWithRuntime(<WorldviewView />)
  act(() => { runtime.entityStore.upsertWorldSetting(seed('world_only', '唯一设定', 0)) })
  const card = await screen.findByTestId('world-setting-card-world_only')
  expect(within(card).getByRole('button', { name: '上移' })).toBeDisabled()
  expect(within(card).getByRole('button', { name: '下移' })).toBeDisabled()
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  const sheet = await screen.findByTestId('world-setting-edit-sheet')
  fireEvent.change(within(sheet).getByLabelText('设定名称'), { target: { value: '   ' } })
  expect(within(sheet).getByRole('button', { name: '保存' })).toBeDisabled()
})
