import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { setScriptLanguage } from '@dreamloom/script-react'
import { initI18n } from '../i18n/index.js'
import { SelectionCard } from './SelectionCard.js'
import type { SelectionContext } from './selection-context.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
  setScriptLanguage('zh-CN')
})

const selection: SelectionContext = {
  episodeId: 'episode_001',
  blockType: 'dialogue',
  preview: '她轻轻推开窗。',
  anchors: [{ blockId: 'block_002', from: 0, to: 7 }],
}

describe('SelectionCard', () => {
  test('shows the block type and character count next to the quote', () => {
    render(<SelectionCard selection={selection} variant="pending" />)
    const card = screen.getByTestId('dl-selection-card')
    expect(card).toHaveAttribute('data-variant', 'pending')
    expect(card).toHaveTextContent('剧本选区')
    expect(card).toHaveTextContent('台词')
    expect(card).toHaveTextContent('7 字')
    expect(card).toHaveTextContent('她轻轻推开窗。')
  })

  test('a sent card without a block type still renders the quote', () => {
    const sent: SelectionContext = {
      episodeId: selection.episodeId,
      preview: selection.preview,
      anchors: selection.anchors,
    }
    render(<SelectionCard selection={sent} variant="sent" />)
    const card = screen.getByTestId('dl-selection-card')
    expect(card).toHaveAttribute('data-variant', 'sent')
    expect(card).not.toHaveTextContent('台词')
    expect(card).toHaveTextContent('她轻轻推开窗。')
  })

  test('long quotes clamp to four lines and the toggle reveals the rest', () => {
    const long = '她轻轻推开窗。'.repeat(20)
    render(<SelectionCard selection={{ ...selection, preview: long }} variant="sent" />)
    const quote = screen.getByText(long)
    expect(quote).toHaveClass('line-clamp-4')

    fireEvent.click(screen.getByRole('button', { name: '展开' }))
    expect(quote).not.toHaveClass('line-clamp-4')
    expect(screen.getByRole('button', { name: '收起' })).toHaveAttribute('aria-expanded', 'true')
  })

  test('the remove button exists on the pending variant only and fires its callback', () => {
    const onRemove = vi.fn()
    const { rerender } = render(
      <SelectionCard selection={selection} variant="pending" onRemove={onRemove} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '移除选区' }))
    expect(onRemove).toHaveBeenCalledTimes(1)

    rerender(<SelectionCard selection={selection} variant="sent" onRemove={onRemove} />)
    expect(screen.queryByRole('button', { name: '移除选区' })).toBeNull()
  })

  test('the card body fires onSelect on click and on Enter', () => {
    const onSelect = vi.fn()
    render(<SelectionCard selection={selection} variant="sent" onSelect={onSelect} />)
    const body = screen.getByRole('button', { name: '在剧本中选中' })

    fireEvent.click(body)
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith({
      episodeId: 'episode_001',
      anchors: selection.anchors,
    })

    fireEvent.keyDown(body, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledTimes(2)
  })
})
