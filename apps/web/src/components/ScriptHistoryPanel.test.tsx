import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { ScriptHistoryPanel } from './ScriptHistoryPanel.js'
import type { HistoryBatchSummary } from '../agent/history/api.js'

const batches: HistoryBatchSummary[] = [
  {
    id: 'b1',
    episodeId: 'ep1',
    source: 'manual',
    instruction: null,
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
      onScaleChange={() => {}}
      selectedBucketStart={null}
      onSelectBucket={onSelectBucket}
      incomplete={false}
      loading={false}
    />,
  )
  expect(screen.getAllByTestId('dl-history-version')).toHaveLength(1)
  await userEvent.click(screen.getByTestId('dl-history-version'))
  expect(onSelectBucket).toHaveBeenCalledWith(0, 5 * 60_000)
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
