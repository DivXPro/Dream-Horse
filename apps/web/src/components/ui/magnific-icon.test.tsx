import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MagnificIcon } from './magnific-icon'

describe('MagnificIcon', () => {
  it('renders a decorative sprite reference by default', () => {
    const { container } = render(<MagnificIcon name="plus" className="size-4" />)
    const svg = container.querySelector('svg')

    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('data-magnific-icon', 'plus')
    expect(svg).toHaveClass('size-4')
    expect(svg?.querySelector('use')).toHaveAttribute(
      'href',
      '/magnific-icons/sprite.svg#plus',
    )
  })

  it('uses a title as the accessible name', () => {
    render(<MagnificIcon name="magnific-logo" title="Magnific" />)

    expect(screen.getByRole('img', { name: 'Magnific' })).toBeInTheDocument()
  })

  it('accepts an aria-label without a title', () => {
    render(<MagnificIcon name="plus" aria-label="添加" />)

    expect(screen.getByRole('img', { name: '添加' })).toBeInTheDocument()
  })
})
