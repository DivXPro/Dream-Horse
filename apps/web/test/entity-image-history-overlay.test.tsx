import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLayoutEffect } from 'react'
import { expect, test, vi } from 'vitest'
import { EntityCard, type EntityCardImageHistory } from '../src/components/EntityCardGrid.js'

const versions = ['v6', 'v5', 'v4', 'v3', 'v2', 'v1'].map((assetId) => ({
  assetId,
  url: '/' + assetId + '.jpg',
}))

function card(history: EntityCardImageHistory) {
  return <EntityCard item={{
    id: 'one', name: '林晚', stats: [],
    ...(history.currentAssetId ? { imageUrl: '/' + history.currentAssetId + '.jpg' } : {}),
    imageHistory: { character_avatar: history },
  }} onEdit={() => {}} onUpload={() => {}} onDeleteImage={() => {}} />
}

test('历史按当前版本翻页，只在明确采用时保存；选择失败可重试', async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn().mockRejectedValueOnce(new Error('离线，请重试')).mockResolvedValue(undefined)
  render(card({ versions, currentAssetId: 'v1', onSelect }))
  const toggle = screen.getByRole('button', { name: '图片历史' })
  fireEvent.click(toggle)
  expect(screen.getByRole('button', { name: '预览 V1（当前使用）' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('button', { name: '设为当前' })).not.toBeInTheDocument()
  expect(screen.queryByText('林晚')).not.toBeInTheDocument()
  expect(screen.queryByTestId('delete-image-one')).not.toBeInTheDocument()
  expect(screen.queryByTestId('image-area')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '较新的版本' }))
  fireEvent.click(screen.getByRole('button', { name: '预览 V4' }))
  expect(screen.getByTestId('image-history-preview')).toHaveAttribute('src', '/v4.jpg')
  expect(onSelect).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '设为当前' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '设为当前' }).textContent).toBe('')
  fireEvent.error(screen.getByTestId('image-history-preview'))
  expect(screen.getByRole('alert')).toHaveTextContent('这张图片加载失败')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  fireEvent.load(screen.getByTestId('image-history-preview'))
  await user.click(screen.getByRole('button', { name: '设为当前' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('离线，请重试')
  await user.click(screen.getByRole('button', { name: '设为当前' }))
  await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'))
  expect(toggle).not.toHaveFocus()
  expect(screen.getByText('林晚')).toBeInTheDocument()
  expect(screen.getByTestId('delete-image-one')).toBeInTheDocument()
})

test('取消历史预览时按退出方式处理焦点', async () => {
  const user = userEvent.setup()
  render(card({ versions, currentAssetId: 'v6', onSelect: vi.fn() }))
  const toggle = screen.getByTestId('image-history-toggle')

  await user.click(toggle)
  await user.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).not.toHaveFocus()

  await user.click(toggle)
  await user.click(screen.getByTestId('image-history-version-v5'))
  await user.keyboard('{Escape}')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).toHaveFocus()
})

test('用键盘采用历史图片后回到历史入口', async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn().mockResolvedValue(undefined)
  render(card({ versions, currentAssetId: 'v6', onSelect }))
  const toggle = screen.getByTestId('image-history-toggle')
  await user.click(toggle)
  await user.click(screen.getByTestId('image-history-version-v5'))
  fireEvent.load(screen.getByTestId('image-history-preview'))
  const apply = screen.getByRole('button', { name: '设为当前' })
  act(() => apply.focus())
  await user.keyboard('{Enter}')
  await waitFor(() => expect(toggle).toHaveAttribute('aria-expanded', 'false'))
  expect(onSelect).toHaveBeenCalledWith('v5')
  expect(toggle).toHaveFocus()
})

test('按 Escape 或点击外部放弃预览，外部新版本取代预览', () => {
  const onSelect = vi.fn().mockResolvedValue(undefined)
  const { rerender } = render(card({ versions, currentAssetId: 'v6', onSelect }))
  const toggle = screen.getByTestId('image-history-toggle')
  for (const dismiss of ['cancel', 'escape', 'outside', 'newVersion']) {
    fireEvent.click(toggle)
    fireEvent.click(screen.getByTestId('image-history-version-v5'))
    if (dismiss === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消' }))
    if (dismiss === 'escape') fireEvent.keyDown(document, { key: 'Escape' })
    if (dismiss === 'outside') fireEvent.click(document.body)
    if (dismiss === 'newVersion') {
      rerender(card({ versions: [{ assetId: 'v7', url: '/v7.jpg' }, ...versions], currentAssetId: 'v7', onSelect }))
    }
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByAltText('林晚')).toHaveAttribute('src', dismiss === 'newVersion' ? '/v7.jpg' : '/v6.jpg')
    expect(onSelect).not.toHaveBeenCalled()
  }
})

test('当前图是唯一版本时收起入口，清除后仍可从历史恢复', () => {
  const onSelect = vi.fn().mockResolvedValue(undefined)
  const only = versions.slice(0, 1)
  const { rerender } = render(card({ versions: only, currentAssetId: 'v6', onSelect }))
  expect(screen.queryByTestId('image-history-toggle')).not.toBeInTheDocument()
  rerender(card({ versions: only, currentAssetId: undefined, onSelect }))
  fireEvent.click(screen.getByTestId('image-history-toggle'))
  fireEvent.load(screen.getByTestId('image-history-preview'))
  expect(screen.getByRole('button', { name: '设为当前' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: '较早的版本' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '较新的版本' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '预览 V1' })).toHaveAttribute('aria-current', 'false')
})

test('历史数据到达后立即点开的预览保持打开', () => {
  const onSelect = vi.fn()
  function CardWithHistory({ loaded }: { loaded: boolean }) {
    // Click on the first commit that displays the toggle, before its passive effects.
    useLayoutEffect(() => {
      if (loaded) screen.getByTestId('image-history-toggle').click()
    }, [loaded])
    return card({ versions: loaded ? versions : [], currentAssetId: 'v6', onSelect })
  }
  const { rerender } = render(<CardWithHistory loaded={false} />)
  rerender(<CardWithHistory loaded />)
  expect(screen.getByTestId('image-history-toggle')).toHaveAttribute('aria-expanded', 'true')
  expect(screen.queryByTestId('image-area')).not.toBeInTheDocument()
})
