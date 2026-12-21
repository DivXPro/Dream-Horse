import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { AttachmentChips } from './AttachmentChips.js'
import type { DraftAttachment } from './attachment-api.js'
import type { AgentAttachmentDto } from './attachment-api.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const dto: AgentAttachmentDto = {
  id: 'att-1',
  originalName: 'note.txt',
  mimeType: 'text/plain',
  sizeBytes: 5,
  createdAt: 1729999999,
  downloadUrl: 'http://localhost/content',
}

const readyItem: DraftAttachment = { key: 'k1', attachment: dto, status: 'ready' }
const errorItem: DraftAttachment = { key: 'k2', file: new File(['bad'], 'bad.txt'), status: 'error', error: '网络错误' }
const uploadingItem: DraftAttachment = { key: 'k3', file: new File(['up'], 'up.txt'), status: 'uploading' }

describe('AttachmentChips', () => {
  test('remove button reports the ready item', () => {
    const onRemove = vi.fn()
    render(<AttachmentChips items={[readyItem]} onRemove={onRemove} onRetry={vi.fn()} />)
    screen.getByRole('button', { name: '移除 note.txt' }).click()
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onRemove.mock.calls[0]![0].key).toBe('k1')
  })

  test('wraps file drafts in a border and reveals remove from the top-right on hover', () => {
    render(<AttachmentChips items={[readyItem]} onRemove={vi.fn()} onRetry={vi.fn()} />)
    expect(screen.getByTestId('pi-attachment-item')).toHaveClass(
      'rounded-xl',
      'border',
      'border-border/70',
      'bg-muted/15',
    )
    expect(screen.getByRole('button', { name: '移除 note.txt' })).toHaveClass(
      'absolute',
      'right-[5px]',
      'top-[5px]',
      '-translate-y-1/2',
      'translate-x-1/2',
      'opacity-0',
      'group-hover/attachment:opacity-100',
    )
  })

  test('retry button reports the error item', () => {
    const onRetry = vi.fn()
    render(<AttachmentChips items={[errorItem]} onRemove={vi.fn()} onRetry={onRetry} />)
    screen.getByRole('button', { name: '重试 bad.txt' }).click()
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onRetry.mock.calls[0]![0].key).toBe('k2')
  })

  test('uploading item shows 上传中 and hides the remove button', () => {
    render(<AttachmentChips items={[uploadingItem]} onRemove={vi.fn()} onRetry={vi.fn()} />)
    expect(screen.getByText('上传中')).toBeDefined()
    expect(screen.queryByRole('button', { name: '移除 up.txt' })).toBeNull()
    expect(screen.queryByRole('button', { name: '重试 up.txt' })).toBeNull()
  })

  test('shows a local image thumbnail while uploading and releases it after upload', () => {
    const file = new File(['image'], 'frame.png', { type: 'image/png' })
    const createObjectURL = vi.fn(() => 'blob:frame')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL
      static revokeObjectURL = revokeObjectURL
    })
    const imageAttachment = {
      ...dto,
      originalName: file.name,
      mimeType: file.type,
      downloadUrl: 'http://localhost/frame/content',
    }
    const props = { onRemove: vi.fn(), onRetry: vi.fn() }
    const { container, rerender } = render(
      <AttachmentChips {...props} items={[{ key: 'frame', file, status: 'uploading' }]} />,
    )
    expect(createObjectURL).toHaveBeenCalledWith(file)
    expect(container.querySelector('img')).toHaveAttribute('src', 'blob:frame')

    rerender(<AttachmentChips {...props} items={[{ key: 'frame', attachment: imageAttachment, status: 'ready' }]} />)
    expect(container.querySelector('img')).toHaveAttribute('src', imageAttachment.downloadUrl)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:frame')
  })

  test('renders file sizes and retained error text beside retry and remove controls', () => {
    render(<AttachmentChips items={[readyItem, errorItem]} onRemove={vi.fn()} onRetry={vi.fn()} />)
    expect(screen.getByTestId('pi-attachments')).toBeDefined()
    expect(screen.getByText('note.txt')).toBeDefined()
    expect(screen.getByText('bad.txt')).toBeDefined()
    expect(screen.getByText('5B')).toBeDefined()
    expect(screen.getByText('3B')).toBeDefined()
    expect(screen.getByText('网络错误')).toBeDefined()
    expect(screen.getByRole('button', { name: '重试 bad.txt' })).toBeDefined()
    expect(screen.getByRole('button', { name: '移除 bad.txt' })).toBeDefined()
  })

  test('keeps files and pasted text at the same width in one scrollable row', () => {
    const onRemove = vi.fn()
    const item: DraftAttachment = {
      key: 'pasted-1',
      pastedText: { name: '外. 城郊河滩 - 日 天', text: '中文' },
      status: 'ready',
    }
    render(<AttachmentChips items={[readyItem, item]} onRemove={onRemove} onRetry={vi.fn()} />)
    const row = screen.getByTestId('pi-attachments')
    expect(row).toHaveClass('flex-nowrap', 'overflow-x-auto', '[&>*]:shrink-0')
    const cards = screen.getAllByTestId('pi-attachment-item')
    expect(cards).toHaveLength(2)
    for (const card of cards) {
      expect(card.parentElement).toBe(row)
      expect(card).toHaveClass('w-[180px]')
    }
    expect(screen.getByTestId('pi-attachments')).toHaveTextContent('在文本框中显示')
    expect(screen.queryByText('上传中')).toBeNull()
    screen.getByRole('button', { name: '移除 外. 城郊河滩 - 日 天' }).click()
    expect(onRemove).toHaveBeenCalledWith(item)
  })
})
