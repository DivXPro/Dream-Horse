import { describe, expect, test } from 'vitest'
import { PASTED_TEXT_ATTACHMENT_MIN_LENGTH, pastedTextData, shouldConvertPastedText } from './pasted-text.js'

describe('pasted text attachments', () => {
  test('only converts text at or above the length threshold', () => {
    expect(shouldConvertPastedText('a'.repeat(PASTED_TEXT_ATTACHMENT_MIN_LENGTH - 1))).toBe(false)
    expect(shouldConvertPastedText('a'.repeat(PASTED_TEXT_ATTACHMENT_MIN_LENGTH))).toBe(true)
    expect(shouldConvertPastedText('')).toBe(false)
  })

  test('creates local text data and avoids reusing a draft filename', () => {
    const pasted = pastedTextData('一段很长的文本', [])
    expect(pasted).toEqual({ name: 'pasted-text.txt', text: '一段很长的文本' })
    expect(pasted).not.toBeInstanceOf(File)

    const second = pastedTextData('第二段', [pasted.name, 'pasted-text-2.txt'])
    expect(second.name).toBe('pasted-text-3.txt')
  })
})
