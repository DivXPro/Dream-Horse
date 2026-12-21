import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { DitherField } from '../src/components/DitherField.js'

afterEach(cleanup)

test('renders a canvas and survives a missing 2d context (jsdom)', () => {
  const { container } = render(<DitherField className="absolute inset-0" />)
  const canvas = container.querySelector('canvas')
  expect(canvas).not.toBeNull()
  expect(canvas!.className).toContain('absolute inset-0')
  expect(canvas!.getAttribute('aria-hidden')).toBe('true')
})
