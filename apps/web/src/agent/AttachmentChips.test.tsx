import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { AttachmentChips } from './AttachmentChips.js'
import type { DraftAttachment } from './attachment-api.js'
import type { AgentAttachmentDto } from './attachment-api.js'

afterEach(cleanup)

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

  test('renders pasted text locally with its UTF-8 size and a remove action', () => {
    const onRemove = vi.fn()
    const item: DraftAttachment = {
      key: 'pasted-1',
      pastedText: { name: '外. 城郊河滩 - 日 天', text: '中文' },
      status: 'ready',
    }
    render(<AttachmentChips items={[item]} onRemove={onRemove} onRetry={vi.fn()} />)
    expect(screen.getByTestId('pi-attachments')).toHaveTextContent('在文本框中显示')
    expect(screen.queryByText('上传中')).toBeNull()
    screen.getByRole('button', { name: '移除 外. 城郊河滩 - 日 天' }).click()
    expect(onRemove).toHaveBeenCalledWith(item)
  })
})
