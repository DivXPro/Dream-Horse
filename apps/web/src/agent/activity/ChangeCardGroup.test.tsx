import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { initI18n } from '../../i18n/index.js'
import type { HistoryBatchSummary } from '../history/api.js'
import { ChangeCardGroup } from './ChangeCardGroup.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const batch = (id: string, startedAt: number): HistoryBatchSummary => ({
  id,
  episodeId: 'ep1',
  source: 'agent',
  instruction: '导入剧本',
  agentMessageId: 'm1',
  toolName: 'append_blocks',
  revertOf: null,
  baseVersion: `before-${id}`,
  version: `after-${id}`,
  complete: true,
  startedAt,
  finishedAt: startedAt + 1,
  blockCount: 10,
})

describe('ChangeCardGroup', () => {
  test('collapses an assistant turn into one summary and expands the original cards', async () => {
    render(
      <ChangeCardGroup
        batches={[batch('b1', 1), batch('b2', 2)]}
        renderCard={(current) => (
          <div data-testid={`original-${current.id}`}>
            <button type="button">显示变更 {current.id}</button>
          </div>
        )}
      />,
    )
    const toggle = screen.getByRole('button', { name: 'AI 修改了这段文字 · 2 项变更' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('original-b1')).not.toBeInTheDocument()
    expect(screen.queryByTestId('original-b2')).not.toBeInTheDocument()

    await userEvent.click(toggle)
    const cards = screen.getByTestId('dl-change-group-cards')
    expect(within(cards).getByTestId('original-b1')).toBeInTheDocument()
    expect(within(cards).getByTestId('original-b2')).toBeInTheDocument()
  })

  test('keeps a user choice when more batches arrive in the same turn', async () => {
    const view = render(
      <ChangeCardGroup
        batches={[batch('b1', 1)]}
        renderCard={(current) => <span data-testid={`original-${current.id}`} />}
      />,
    )
    const toggle = screen.getByRole('button', { name: 'AI 修改了这段文字 · 1 项变更' })
    await userEvent.click(toggle)
    expect(screen.getByTestId('original-b1')).toBeInTheDocument()

    view.rerender(
      <ChangeCardGroup
        batches={[batch('b1', 1), batch('b2', 2)]}
        renderCard={(current) => <span data-testid={`original-${current.id}`} />}
      />,
    )
    expect(screen.getByRole('button', { name: 'AI 修改了这段文字 · 2 项变更' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('original-b2')).toBeInTheDocument()
  })
})
