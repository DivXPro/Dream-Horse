import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { PortalView } from './PortalView.js'
import { renameWorkspace } from '../workspaces/api.js'

vi.mock('../workspaces/api.js', () => ({ renameWorkspace: vi.fn() }))
const workspaces = [{ id: 'w1', name: '暗河', createdAt: 1 }]

function renderPortal(onWorkspaceRenamed = vi.fn()) {
  const onOpenWorkspace = vi.fn()
  render(<PortalView mode="scripts" workspaces={workspaces} loading={false} error={null}
    onOpenWorkspace={onOpenWorkspace} onNewScript={vi.fn()} onBackToScripts={vi.fn()}
    onRetry={vi.fn()} onWorkspaceRenamed={onWorkspaceRenamed} />)
  return { onOpenWorkspace, onWorkspaceRenamed }
}

test('renders a book-card grid and opens a script only from the card body', async () => {
  const { onOpenWorkspace } = renderPortal()
  const grid = screen.getByRole('list', { name: '剧本卡片列表' })
  expect(grid).toHaveClass('grid', 'grid-cols-2')
  fireEvent.click(screen.getByRole('button', { name: '打开剧本 暗河' }))
  expect(onOpenWorkspace).toHaveBeenCalledWith('w1')
  fireEvent.click(screen.getByRole('button', { name: '剧本 暗河 操作' }))
  expect(await screen.findByRole('menuitem', { name: '重命名' })).toBeInTheDocument()
  expect(onOpenWorkspace).toHaveBeenCalledTimes(1)
})

test('renames through the card menu and reports the updated workspace', async () => {
  const updated = { id: 'w1', name: '新暗河', createdAt: 1 }
  vi.mocked(renameWorkspace).mockResolvedValue(updated)
  const { onWorkspaceRenamed } = renderPortal()
  fireEvent.click(screen.getByRole('button', { name: '剧本 暗河 操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
  expect(screen.getByLabelText('剧本名称')).toHaveValue('暗河')
  fireEvent.change(screen.getByLabelText('剧本名称'), { target: { value: '新暗河' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(onWorkspaceRenamed).toHaveBeenCalledWith(updated))
})
