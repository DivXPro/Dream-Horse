import { describe, expect, test } from 'vitest'
import { PASTED_TEXT_ATTACHMENT_MIN_LENGTH, pastedTextData, shouldConvertPastedText } from './pasted-text.js'

describe('pasted text attachments', () => {
  test('only converts text at or above the length threshold', () => {
    expect(shouldConvertPastedText('a'.repeat(PASTED_TEXT_ATTACHMENT_MIN_LENGTH - 1))).toBe(false)
    expect(shouldConvertPastedText('a'.repeat(PASTED_TEXT_ATTACHMENT_MIN_LENGTH))).toBe(true)
    expect(shouldConvertPastedText('')).toBe(false)
  })

  test('creates a local text card named from its first line', () => {
    const pasted = pastedTextData('\n 外. 城郊河滩 - 日 天\n第二行')
    expect(pasted).toEqual({ name: '外. 城郊河滩 - 日 天', text: '\n 外. 城郊河滩 - 日 天\n第二行' })
    expect(pasted).not.toBeInstanceOf(File)

    expect(pastedTextData('x'.repeat(100)).name).toBe('x'.repeat(80))
  })
})
