import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { ImageGenDialog } from './ImageGenDialog.js'

test('失败时用 Alert 展示标题与服务端消息,弹窗保持打开', async () => {
  const onOpenChange = vi.fn()
  const onSubmit = vi
    .fn()
    .mockRejectedValue(new Error('minimax 200: invalid params, image_reference must be one'))
  render(
    <ImageGenDialog
      open
      onOpenChange={onOpenChange}
      title="生成道具设定图"
      defaultPrompt="黄铜怀表"
      onSubmit={onSubmit}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: '生成' }))

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('生成失败')
  expect(alert).toHaveTextContent('image_reference must be one')
  expect(onOpenChange).not.toHaveBeenCalledWith(false)
})
