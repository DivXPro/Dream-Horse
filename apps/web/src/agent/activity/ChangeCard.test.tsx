import { cleanup, render, screen } from '@testing-library/react'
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
  const noop = () => {}

  test('renders the Notion-style title and actions without batch metadata', () => {
    render(
      <ChangeCard
        batch={batch}
        onShowInScript={noop}
        onHideInScript={noop}
        onRevert={() => true}
      />,
    )

    const card = screen.getByTestId('dl-change-card')
    expect(card).toHaveTextContent('AI 修改了这段文字')
    expect(card.textContent).not.toContain('3')
    expect(card.textContent).not.toContain('精简')
    expect(card.textContent).not.toMatch(/\d{1,2}:\d{2}/)
    expect(screen.queryByTestId('dl-change-summary')).toBeNull()
    expect(screen.getByTestId('dl-change-show')).toHaveTextContent('显示变更')
    expect(screen.queryByTestId('dl-change-diff')).toBeNull()
  })

  test('does not fall back to a source label when the batch carries no instruction', () => {
    render(
      <ChangeCard
        batch={{ ...batch, source: 'quick-action', instruction: null }}
        onShowInScript={noop}
        onHideInScript={noop}
        onRevert={() => true}
      />,
    )
    expect(screen.getByTestId('dl-change-card').textContent).not.toContain('快捷动作')
  })

  test('the text action switches between showing and hiding the diff', async () => {
    const onShowInScript = vi.fn()
    const onHideInScript = vi.fn()
    const onRevert = vi.fn(() => true)
    const { rerender } = render(
      <ChangeCard
        batch={batch}
        onShowInScript={onShowInScript}
        onHideInScript={onHideInScript}
        onRevert={onRevert}
      />,
    )

    const show = screen.getByTestId('dl-change-show')
    expect(show).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(show)
    expect(onShowInScript).toHaveBeenCalledTimes(1)

    rerender(
      <ChangeCard
        batch={batch}
        showing
        onShowInScript={onShowInScript}
        onHideInScript={onHideInScript}
        onRevert={onRevert}
      />,
    )
    const hide = screen.getByTestId('dl-change-show')
    expect(hide).toHaveTextContent('隐藏变更')
    expect(hide).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(hide)
    expect(onHideInScript).toHaveBeenCalledTimes(1)

    await userEvent.click(screen.getByTestId('dl-change-revert'))
    expect(onRevert).toHaveBeenCalledTimes(1)
  })

  test('a revert batch cannot be shown or reverted again', async () => {
    const onShow = vi.fn()
    const onRevert = vi.fn(() => true)
    render(
      <ChangeCard
        batch={{ ...batch, source: 'revert', revertOf: 'b0' }}
        showDisabled
        reverted
        onShowInScript={onShow}
        onHideInScript={noop}
        onRevert={onRevert}
      />,
    )

    expect(screen.getByTestId('dl-change-card')).toHaveTextContent('AI 回退了这次修改')
    expect(screen.getByTestId('dl-change-show')).toBeDisabled()
    expect(screen.getByTestId('dl-change-revert')).toBeDisabled()
    expect(screen.getByTestId('dl-change-revert')).toHaveAccessibleName('已回退')
    await userEvent.click(screen.getByTestId('dl-change-show'))
    await userEvent.click(screen.getByTestId('dl-change-revert'))
    expect(onShow).not.toHaveBeenCalled()
    expect(onRevert).not.toHaveBeenCalled()
  })

  test('a caller that cannot revert disables the button', async () => {
    const onRevert = vi.fn(() => true)
    render(
      <ChangeCard
        batch={batch}
        onShowInScript={noop}
        onHideInScript={noop}
        onRevert={onRevert}
        revertDisabled
      />,
    )

    expect(screen.getByTestId('dl-change-revert')).toBeDisabled()
    await userEvent.click(screen.getByTestId('dl-change-revert'))
    expect(onRevert).not.toHaveBeenCalled()
  })

  test('revert is locked while it runs', () => {
    const onRevert = vi.fn(() => true)
    const { rerender } = render(
      <ChangeCard
        batch={batch}
        onShowInScript={noop}
        onHideInScript={noop}
        onRevert={onRevert}
      />,
    )

    rerender(
      <ChangeCard
        batch={batch}
        onShowInScript={noop}
        onHideInScript={noop}
        onRevert={onRevert}
        reverting
      />,
    )
    const revert = screen.getByTestId('dl-change-revert')
    expect(revert).toBeDisabled()
    expect(revert).toHaveAccessibleName('回退中…')
  })

  test('a reverted change disables both actions', () => {
    render(
      <ChangeCard
        batch={batch}
        reverted
        showDisabled
        onShowInScript={noop}
        onHideInScript={noop}
        onRevert={() => true}
      />,
    )

    expect(screen.getByTestId('dl-change-show')).toBeDisabled()
    expect(screen.getByTestId('dl-change-revert')).toBeDisabled()
    expect(screen.getByTestId('dl-change-revert')).toHaveAccessibleName('已回退')
  })
})
