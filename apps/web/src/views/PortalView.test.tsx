import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { PortalView } from './PortalView.js'
import { deleteWorkspace, renameWorkspace } from '../workspaces/api.js'

vi.mock('../workspaces/api.js', () => ({
  deleteWorkspace: vi.fn(),
  renameWorkspace: vi.fn(),
}))
const workspaces = [{ id: 'w1', name: '暗河', createdAt: 1 }]

function renderPortal(
  onWorkspaceRenamed = vi.fn(),
  items = workspaces,
  onWorkspaceDeleted = vi.fn(),
) {
  const onOpenWorkspace = vi.fn()
  const onNewScript = vi.fn()
  render(<PortalView mode="scripts" workspaces={items} loading={false} error={null}
    onOpenWorkspace={onOpenWorkspace} onNewScript={onNewScript} onBackToScripts={vi.fn()}
    onRetry={vi.fn()} onWorkspaceRenamed={onWorkspaceRenamed}
    onWorkspaceDeleted={onWorkspaceDeleted} />)
  return { onOpenWorkspace, onNewScript, onWorkspaceRenamed, onWorkspaceDeleted }
}

test('renders the card grid without catalog headings or description', () => {
  renderPortal()
  expect(screen.queryByText('DREAMLOOM')).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '所有剧本' })).not.toBeInTheDocument()
  expect(screen.queryByText('每部剧本独立管理自己的剧集、人物、场地与制片资料。')).not.toBeInTheDocument()
  expect(screen.getByRole('list', { name: '剧本卡片列表' })).toBeInTheDocument()
})

test('removes search and creates a script from the empty card', () => {
  const { onNewScript } = renderPortal()
  expect(screen.queryByRole('textbox', { name: '搜索剧本' })).not.toBeInTheDocument()
  const createCard = screen.getByRole('button', { name: '新建剧本' })
  expect(createCard).toHaveClass('border-dashed', 'aspect-[3/4]')
  fireEvent.click(createCard)
  expect(onNewScript).toHaveBeenCalledTimes(1)
})

test('shows the create card when there are no scripts', () => {
  renderPortal(vi.fn(), [])
  expect(screen.getByRole('list', { name: '剧本卡片列表' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '新建剧本' })).toBeInTheDocument()
})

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

test('deletes a script only after typing its exact name', async () => {
  vi.mocked(deleteWorkspace).mockResolvedValue(undefined)
  const { onWorkspaceDeleted } = renderPortal()
  fireEvent.click(screen.getByRole('button', { name: '剧本 暗河 操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除剧本' }))

  const dialog = await screen.findByTestId('script-delete-dialog')
  // 标题只显示功能文字；对象名称不进入确认弹窗可见文案。
  expect(within(dialog).getByText('删除剧本')).toBeInTheDocument()
  expect(dialog).not.toHaveTextContent('暗河')
  const input = within(dialog).getByTestId('script-delete-input')
  const confirm = within(dialog).getByTestId('script-delete-confirm')
  expect(confirm).toBeDisabled()
  fireEvent.change(input, { target: { value: '暗河·下' } })
  expect(confirm).toBeDisabled()
  fireEvent.change(input, { target: { value: '暗河' } })
  expect(confirm).toBeEnabled()
  fireEvent.click(confirm)

  await waitFor(() => expect(deleteWorkspace).toHaveBeenCalledWith('w1'))
  expect(onWorkspaceDeleted).toHaveBeenCalledWith('w1')
})
