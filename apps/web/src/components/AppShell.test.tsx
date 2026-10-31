import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Prop, PropId } from '@dreamloom/script-core'
import { AppShell } from './AppShell.js'
import { AppRuntimeContext } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { deleteWorkspace, listWorkspaces, renameWorkspace } from '../workspaces/api.js'

vi.mock('../workspaces/api.js', () => ({
  listWorkspaces: vi.fn(),
  renameWorkspace: vi.fn(),
  createWorkspace: vi.fn(),
  deleteWorkspace: vi.fn(),
}))
vi.mock('../agent/PiChat.js', () => ({ PiChat: () => null }))

const workspace = { id: 'workspace_dreamloom', name: '暗河', createdAt: 1 }
beforeEach(() => {
  location.hash = '#/scripts'
  vi.mocked(listWorkspaces).mockResolvedValue([workspace])
})

test('rename updates the catalog and the workspace selector from the same state', async () => {
  vi.mocked(renameWorkspace).mockResolvedValue({ ...workspace, name: '新暗河' })
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)
  fireEvent.click(await screen.findByRole('button', { name: '剧本 暗河 操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
  fireEvent.change(screen.getByLabelText('剧本名称'), { target: { value: '新暗河' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  fireEvent.click(await screen.findByRole('button', { name: '打开剧本 新暗河' }))
  expect(await screen.findByRole('button', { name: '新暗河' })).toBeInTheDocument()
})

const PROP_WATCH: Prop = { id: 'prop_watch' as PropId, name: '旧怀表', category: '随身物品', createdAt: 0 }
const PROP_TICKET: Prop = { id: 'prop_ticket' as PropId, name: '褪色戏票', createdAt: 0 }

test('⌘, opens the settings route', async () => {
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)
  fireEvent.keyDown(window, { key: ',', metaKey: true })
  await screen.findByRole('heading', { name: '设置' })
  expect(location.hash).toBe('#/settings')
})

test('道具导航展示实时数量并打开道具库', async () => {
  const runtime = createTestRuntime()
  act(() => {
    runtime.entityStore.deleteProp('prop_001' as PropId)
    runtime.entityStore.upsertProp(PROP_WATCH)
    runtime.entityStore.upsertProp(PROP_TICKET)
  })
  location.hash = '#/scripts/workspace_dreamloom'
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  const propsButton = await screen.findByRole('button', { name: '道具 2' })
  fireEvent.click(propsButton)
  expect(await screen.findByTestId('props-view')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '道具 2' })).toHaveAttribute('aria-current', 'page')

  // 新增/删除道具后数量实时更新，导航与视图不重挂。
  act(() => runtime.entityStore.upsertProp({ id: 'prop_lantern' as PropId, name: '纸灯笼', createdAt: 0 }))
  expect(screen.getByRole('button', { name: '道具 3' })).toBe(propsButton)
  act(() => runtime.entityStore.deleteProp('prop_watch' as PropId))
  expect(screen.getByRole('button', { name: '道具 2' })).toBe(propsButton)
  expect(screen.getByTestId('props-view')).toBeInTheDocument()
})

test('deletes a script from the catalog after typing its name', async () => {
  vi.mocked(deleteWorkspace).mockResolvedValue(undefined)
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  fireEvent.click(await screen.findByRole('button', { name: '剧本 暗河 操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除剧本' }))
  fireEvent.change(screen.getByTestId('script-delete-input'), { target: { value: '暗河' } })
  fireEvent.click(screen.getByTestId('script-delete-confirm'))

  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '打开剧本 暗河' })).not.toBeInTheDocument(),
  )
  expect(deleteWorkspace).toHaveBeenCalledWith('workspace_dreamloom')
})
