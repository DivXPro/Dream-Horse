import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { AppShell } from './AppShell.js'
import { AppRuntimeContext } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { listWorkspaces, renameWorkspace } from '../workspaces/api.js'

vi.mock('../workspaces/api.js', () => ({
  listWorkspaces: vi.fn(),
  renameWorkspace: vi.fn(),
  createWorkspace: vi.fn(),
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
