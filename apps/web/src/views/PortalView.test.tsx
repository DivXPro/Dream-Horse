import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { PortalView } from './PortalView.js'
import { deleteDrama, renameDrama } from '../dramas/api.js'
import type { DramaSummary } from '../dramas/api.js'

vi.mock('../dramas/api.js', () => ({
  deleteDrama: vi.fn(),
  renameDrama: vi.fn(),
}))
const dramas: DramaSummary[] = [{ id: 'w1', name: '暗河', createdAt: 1 }]

function renderPortal(
  onDramaRenamed = vi.fn(),
  items = dramas,
  onDramaDeleted = vi.fn(),
) {
  const onOpenDrama = vi.fn()
  const onNewDrama = vi.fn()
  render(<PortalView mode="dramas" dramas={items} loading={false} error={null}
    onOpenDrama={onOpenDrama} onNewDrama={onNewDrama}
    onRetry={vi.fn()} onDramaRenamed={onDramaRenamed}
    onEditDramaLanguage={vi.fn()}
    onDramaDeleted={onDramaDeleted} />)
  return { onOpenDrama, onNewDrama, onDramaRenamed, onDramaDeleted }
}

test('renders the card grid without catalog headings or description', () => {
  renderPortal()
  expect(screen.queryByText('DREAMLOOM')).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '所有剧目' })).not.toBeInTheDocument()
  expect(screen.queryByText('每部剧目独立管理自己的剧集、角色、布景与制片资料。')).not.toBeInTheDocument()
  expect(screen.getByRole('list', { name: '剧目卡片列表' })).toBeInTheDocument()
})

test('removes search and creates a script from the empty card', () => {
  const { onNewDrama } = renderPortal()
  expect(screen.queryByRole('textbox', { name: '搜索剧目' })).not.toBeInTheDocument()
  const createCard = screen.getByRole('button', { name: '新建剧目' })
  expect(createCard).toHaveClass('border-dashed', 'aspect-[3/4]')
  fireEvent.click(createCard)
  expect(onNewDrama).toHaveBeenCalledTimes(1)
})

test('shows the create card when there are no scripts', () => {
  renderPortal(vi.fn(), [])
  const grid = screen.getByRole('list', { name: '剧目卡片列表' })
  expect(grid).toHaveClass('catalog-card-grid')
  expect(within(grid).getAllByRole('listitem')).toHaveLength(1)
  expect(within(grid).getByRole('button', { name: '新建剧目' })).toBeInTheDocument()
})

test('labels each card with its medium and language at the top', () => {
  renderPortal(vi.fn(), [
    { id: 's1', name: '长夜', medium: 'series', primaryLanguage: 'zh-CN', createdAt: 1 },
    { id: 'f1', name: '雾中列车', medium: 'film', primaryLanguage: 'fr', createdAt: 2 },
  ])
  expect(screen.getByText('剧集')).toBeInTheDocument()
  expect(screen.getByText('电影')).toBeInTheDocument()
  expect(screen.getByText('简体中文')).toBeInTheDocument()
  expect(screen.getByText('Français')).toBeInTheDocument()
})

test('shows the default visual style on drama cards even for a retired preset', () => {
  renderPortal(vi.fn(), [
    { id: 'legacy', name: '泰坦尼克', artStyle: '赛璐珞动画', createdAt: 1 },
    { id: 'plain', name: '暗河', createdAt: 2 },
  ])
  expect(within(screen.getByRole('button', { name: '打开剧目 泰坦尼克' })).getByText('赛璐珞动画')).toBeInTheDocument()
  expect(within(screen.getByRole('button', { name: '打开剧目 暗河' })).getByText('无风格')).toBeInTheDocument()
})

test('keeps four card slots with only three cards', () => {
  renderPortal(vi.fn(), [
    ...dramas,
    { id: 'w2', name: '长夜', createdAt: 2 },
  ])
  const grid = screen.getByRole('list', { name: '剧目卡片列表' })
  expect(within(grid).getAllByRole('listitem')).toHaveLength(3)
  expect(grid).toHaveClass('catalog-card-grid')
})

test('opens a script only from the card body', async () => {
  const { onOpenDrama } = renderPortal()
  fireEvent.click(screen.getByRole('button', { name: '打开剧目 暗河' }))
  expect(onOpenDrama).toHaveBeenCalledWith('w1')
  fireEvent.click(screen.getByRole('button', { name: '剧目 暗河 操作' }))
  expect(await screen.findByRole('menuitem', { name: '重命名' })).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: '修改语言' })).toBeInTheDocument()
  expect(onOpenDrama).toHaveBeenCalledTimes(1)
})

test('renames through the card menu and reports the updated drama', async () => {
  const updated = { id: 'w1', name: '新暗河', createdAt: 1 }
  vi.mocked(renameDrama).mockResolvedValue(updated)
  const { onDramaRenamed } = renderPortal()
  fireEvent.click(screen.getByRole('button', { name: '剧目 暗河 操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
  expect(screen.getByLabelText('剧目名称')).toHaveValue('暗河')
  fireEvent.change(screen.getByLabelText('剧目名称'), { target: { value: '新暗河' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(onDramaRenamed).toHaveBeenCalledWith(updated))
})

test('deletes a script only after typing its exact name', async () => {
  vi.mocked(deleteDrama).mockResolvedValue(undefined)
  const { onDramaDeleted } = renderPortal()
  fireEvent.click(screen.getByRole('button', { name: '剧目 暗河 操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))

  const dialog = await screen.findByTestId('script-delete-dialog')
  // 标题只显示功能文字；对象名称不进入确认弹窗可见文案。
  expect(within(dialog).getByText('删除剧目')).toBeInTheDocument()
  expect(dialog).not.toHaveTextContent('暗河')
  const input = within(dialog).getByTestId('script-delete-input')
  const confirm = within(dialog).getByTestId('script-delete-confirm')
  expect(confirm).toBeDisabled()
  fireEvent.change(input, { target: { value: '暗河·下' } })
  expect(confirm).toBeDisabled()
  fireEvent.change(input, { target: { value: '暗河' } })
  expect(confirm).toBeEnabled()
  fireEvent.click(confirm)

  await waitFor(() => expect(deleteDrama).toHaveBeenCalledWith('w1'))
  expect(onDramaDeleted).toHaveBeenCalledWith('w1')
})
