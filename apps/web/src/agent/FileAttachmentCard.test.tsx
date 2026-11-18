import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import { FileAttachmentCard, formatFileSize } from './FileAttachmentCard.js'

afterEach(cleanup)

describe('FileAttachmentCard', () => {
  test('shows a PDF file as a linked icon, name, type and size', () => {
    render(
      <FileAttachmentCard
        name="Breaking_Bad_1x01.pdf"
        mediaType="application/pdf"
        sizeBytes={203632}
        href="http://localhost/api/attachment"
      />,
    )

    const link = screen.getByRole('link', { name: /Breaking_Bad_1x01\.pdf/ })
    expect(link).toHaveAttribute('href', 'http://localhost/api/attachment')
    expect(link).toHaveTextContent('PDF')
    expect(link).toHaveTextContent('198.86KB')
    expect(link.querySelector('svg')).not.toBeNull()
  })

  test('formats byte sizes without a space before the unit', () => {
    expect(formatFileSize(5)).toBe('5B')
    expect(formatFileSize(1536)).toBe('1.5KB')
    expect(formatFileSize(203632)).toBe('198.86KB')
  })
})
