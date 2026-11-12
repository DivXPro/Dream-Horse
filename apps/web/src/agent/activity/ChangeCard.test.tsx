import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { initI18n } from '../../i18n/index.js'
import type { HistoryBatchSummary } from '../history/api.js'
import { ChangeCard } from './ChangeCard.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const batch: HistoryBatchSummary = {
  id: 'b1',
  episodeId: 'ep1',
  source: 'agent',
  instruction: '精简',
  agentMessageId: 'm1',
  toolName: 'update_block',
  revertOf: null,
  baseVersion: 'v0',
  version: 'v1',
  complete: true,
  startedAt: Date.UTC(2026, 0, 1, 6, 5),
  finishedAt: Date.UTC(2026, 0, 1, 6, 6),
  blockCount: 3,
}

describe('ChangeCard', () => {
  test('renders a one-line summary without any diff body', () => {
    render(<ChangeCard batch={batch} onShowInScript={() => {}} onRevert={() => true} />)

    const card = screen.getByTestId('dl-change-card')
    // 摘要行 = 「N 个块 · 指令/来源 · 时间」,不留任何 diff 正文。
    expect(card.textContent).toContain('3')
    expect(card.textContent).toContain('精简')
    expect(card.textContent).toMatch(/\d{1,2}:\d{2}/)
    expect(screen.queryByTestId('dl-change-diff')).toBeNull()
  })

  test('falls back to the source label when the batch carries no instruction', () => {
    render(
      <ChangeCard
        batch={{ ...batch, source: 'quick-action', instruction: null }}
        onShowInScript={() => {}}
        onRevert={() => true}
      />,
    )
    expect(screen.getByTestId('dl-change-card').textContent).toContain('快捷动作')
  })

  test('invokes the show-in-script and revert actions', async () => {
    const onShowInScript = vi.fn()
    const onRevert = vi.fn(() => true)
    render(<ChangeCard batch={batch} onShowInScript={onShowInScript} onRevert={onRevert} />)

    await userEvent.click(screen.getByTestId('dl-change-show'))
    await userEvent.click(screen.getByTestId('dl-change-revert'))

    expect(onShowInScript).toHaveBeenCalledTimes(1)
    expect(onRevert).toHaveBeenCalledTimes(1)
  })

  test('a revert batch cannot be reverted again', async () => {
    const onRevert = vi.fn(() => true)
    render(
      <ChangeCard batch={{ ...batch, source: 'revert', revertOf: 'b0' }} onShowInScript={() => {}} onRevert={onRevert} />,
    )

    expect(screen.getByTestId('dl-change-revert')).toBeDisabled()
    await userEvent.click(screen.getByTestId('dl-change-revert'))
    expect(onRevert).not.toHaveBeenCalled()
  })

  test('a caller that cannot revert disables the button', async () => {
    const onRevert = vi.fn(() => true)
    render(
      <ChangeCard batch={batch} onShowInScript={() => {}} onRevert={onRevert} revertDisabled />,
    )

    expect(screen.getByTestId('dl-change-revert')).toBeDisabled()
    await userEvent.click(screen.getByTestId('dl-change-revert'))
    expect(onRevert).not.toHaveBeenCalled()
  })

  test('revert is locked while it runs and reads as reverted afterwards', async () => {
    const onRevert = vi.fn(() => true)
    const { rerender } = render(
      <ChangeCard batch={batch} onShowInScript={() => {}} onRevert={onRevert} />,
    )

    rerender(<ChangeCard batch={batch} onShowInScript={() => {}} onRevert={onRevert} reverting />)
    const revert = screen.getByTestId('dl-change-revert')
    expect(revert).toBeDisabled()
    expect(revert.textContent).toContain('回退中')

    rerender(<ChangeCard batch={batch} onShowInScript={() => {}} onRevert={onRevert} />)
    await userEvent.click(screen.getByTestId('dl-change-revert'))
    expect(screen.getByTestId('dl-change-revert')).toBeDisabled()
    expect(screen.getByTestId('dl-change-revert').textContent).toContain('已回退')
  })

  test('a failed revert leaves the card actionable', async () => {
    const onRevert = vi.fn(async () => false)
    render(<ChangeCard batch={batch} onShowInScript={() => {}} onRevert={onRevert} />)

    await userEvent.click(screen.getByTestId('dl-change-revert'))

    // 失败(Promise resolves false)不锁卡:文档其实没动,必须还能再点一次。
    expect(onRevert).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByTestId('dl-change-revert')).toBeEnabled())
    expect(screen.getByTestId('dl-change-revert').textContent).toContain('回退')
    expect(screen.getByTestId('dl-change-revert').textContent).not.toContain('已回退')
  })
})
