import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { RetargetAnimationDialog } from './RetargetAnimationDialog'

it('opens an accessible conversion dialog and requires both source and target', async () => {
  render(<RetargetAnimationDialog disabled={false} />)
  fireEvent.click(screen.getByRole('button', { name: /重定向动画|Retarget animation/ }))
  expect(await screen.findByRole('dialog')).toBeTruthy()
  expect(screen.getByLabelText(/源动作 GLB|Source animation GLB/)).toBeTruthy()
  expect(screen.getByLabelText(/目标模型 GLB|Target model GLB/)).toBeTruthy()
  expect(screen.getByRole('button', { name: /转换并下载|Convert and download/ })).toBeDisabled()
})
