import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { RenameDramaDialog } from './RenameDramaDialog.js'
import { renameDrama } from '../dramas/api.js'

vi.mock('../dramas/api.js', () => ({ renameDrama: vi.fn() }))
const drama = { id: 'w1', name: '旧名称', createdAt: 1 }

test('prefills the name and saves a trimmed rename', async () => {
  vi.mocked(renameDrama).mockResolvedValue({ ...drama, name: '新名称' })
  const onRenamed = vi.fn()
  const onOpenChange = vi.fn()
  render(<RenameDramaDialog drama={drama} onRenamed={onRenamed} onOpenChange={onOpenChange} />)
  const input = screen.getByLabelText('剧目名称')
  expect(input).toHaveValue('旧名称')
  fireEvent.change(input, { target: { value: '  新名称  ' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(renameDrama).toHaveBeenCalledWith('w1', '新名称'))
  expect(onRenamed).toHaveBeenCalledWith({ ...drama, name: '新名称' })
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test('keeps the dialog and original input after a failed rename', async () => {
  vi.mocked(renameDrama).mockRejectedValue(new Error('保存失败'))
  const onRenamed = vi.fn()
  render(<RenameDramaDialog drama={drama} onRenamed={onRenamed} onOpenChange={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('剧目名称'), { target: { value: '未保存名称' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
  expect(screen.getByLabelText('剧目名称')).toHaveValue('未保存名称')
  expect(onRenamed).not.toHaveBeenCalled()
})
