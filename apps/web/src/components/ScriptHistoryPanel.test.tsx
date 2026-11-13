import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { ScriptHistoryPanel } from './ScriptHistoryPanel.js'
import type { HistoryBatchSummary } from '../agent/history/api.js'

const batches: HistoryBatchSummary[] = [
  {
    id: 'b1',
    episodeId: 'ep1',
    source: 'manual',
    instruction: '把这段改得更有张力',
    agentMessageId: null,
    toolName: null,
    revertOf: null,
    baseVersion: 'v0',
    version: 'v1',
    complete: true,
    startedAt: 0,
    finishedAt: 10,
    blockCount: 2,
  },
]

test('lists versions at the selected scale and reports bucket selection', async () => {
  const onSelectBucket = vi.fn()
  render(
    <ScriptHistoryPanel
      batches={batches}
      scale="5m"
      title="地缘战略更新"
      onScaleChange={() => {}}
      selectedBucketStart={null}
      onSelectBucket={onSelectBucket}
      incomplete={false}
      loading={false}
    />,
  )
  expect(screen.getByTestId('dl-history-title')).toHaveTextContent('地缘战略更新')
  expect(screen.queryByTestId('dl-history-details')).not.toBeInTheDocument()
  expect(screen.getByTestId('dl-history-version')).not.toHaveTextContent('改动了 2 个文字块')
  expect(screen.getAllByTestId('dl-history-version')).toHaveLength(1)
  await userEvent.click(screen.getByTestId('dl-history-version'))
  expect(onSelectBucket).toHaveBeenCalledWith(0, 5 * 60_000)
})

test('changes the grouping scale from the filter menu', async () => {
  const onScaleChange = vi.fn()
  render(
    <ScriptHistoryPanel
      batches={batches}
      scale="5m"
      onScaleChange={onScaleChange}
      selectedBucketStart={null}
      onSelectBucket={() => {}}
      incomplete={false}
      loading={false}
    />,
  )
  fireEvent.click(screen.getByTestId('dl-history-scale'))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: '15 分钟' }))
  expect(onScaleChange).toHaveBeenCalledWith('15m')
})

test('toggles version details from the arrow without changing selection', async () => {
  const onSelectBucket = vi.fn()
  render(
    <ScriptHistoryPanel
      batches={batches}
      scale="5m"
      onScaleChange={() => {}}
      selectedBucketStart={0}
      onSelectBucket={onSelectBucket}
      incomplete={false}
      loading={false}
    />,
  )
  expect(screen.getByTestId('dl-history-version')).toHaveAttribute('aria-current', 'true')
  const toggle = screen.getByTestId('dl-history-version-toggle')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByTestId('dl-history-details')).not.toBeInTheDocument()

  await userEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByTestId('dl-history-details')).toHaveTextContent('改动了 2 个文字块')
  expect(screen.getByText('把这段改得更有张力')).toBeInTheDocument()
  expect(onSelectBucket).not.toHaveBeenCalled()

  await userEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByTestId('dl-history-details')).not.toBeInTheDocument()
})

test('lists each distinct modifier once per time card without change details', () => {
  render(
    <ScriptHistoryPanel
      batches={[
        batches[0]!,
        { ...batches[0]!, id: 'b2', startedAt: 1, instruction: '再改一次' },
        {
          ...batches[0]!,
          id: 'b3',
          startedAt: 2,
          source: 'agent',
          agentMessageId: 'm1',
        },
      ]}
      scale="5m"
      onScaleChange={() => {}}
      selectedBucketStart={null}
      onSelectBucket={() => {}}
      incomplete={false}
      loading={false}
    />,
  )
  expect(screen.getAllByTestId('dl-history-version')).toHaveLength(1)
  const card = screen.getByTestId('dl-history-version')
  expect(card).toHaveTextContent('手动')
  expect(card).toHaveTextContent('PI')
  expect(screen.getAllByTestId('dl-history-source')).toHaveLength(2)
  expect(card).not.toHaveTextContent('改动了')
  expect(screen.queryByTestId('dl-history-details')).not.toBeInTheDocument()
})

test('shows the incomplete banner when the chain is broken', () => {
  render(
    <ScriptHistoryPanel
      batches={batches}
      scale="5m"
      onScaleChange={() => {}}
      selectedBucketStart={null}
      onSelectBucket={() => {}}
      incomplete
      loading={false}
    />,
  )
  expect(screen.getByTestId('dl-history-incomplete')).toBeTruthy()
})
