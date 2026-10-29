import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { GenErrorAlert } from './GenErrorAlert.js'

test('renders a destructive alert with title, message and retry action', () => {
  const onRetry = vi.fn()
  render(<GenErrorAlert title="生图失败" message="minimax 200: invalid params" onRetry={onRetry} />)

  const alert = screen.getByRole('alert')
  expect(alert).toHaveAttribute('data-slot', 'alert')
  expect(alert).toHaveTextContent('生图失败')
  expect(alert).toHaveTextContent('minimax 200: invalid params')

  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(onRetry).toHaveBeenCalledTimes(1)
})
