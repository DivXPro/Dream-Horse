import { describe, expect, it } from 'vitest'
import { helperBuildPlan } from '../scripts/build-native-helpers.mjs'

describe('native helper build plan', () => {
  it('always copies the Windows OCR script', () => {
    const plan = helperBuildPlan('win32', '/pkg')
    expect(plan.copy).toEqual([{ from: '/pkg/native-src/windows-ocr.ps1', to: '/pkg/native/windows-ocr.ps1' }])
    expect(plan.vision).toBeNull()
  })

  it('builds a universal Vision helper on darwin', () => {
    const plan = helperBuildPlan('darwin', '/pkg')
    expect(plan.vision).toMatchObject({ source: '/pkg/native-src/vision-ocr.swift', output: '/pkg/native/vision-ocr' })
    expect(plan.vision?.archs).toEqual(['arm64', 'x86_64'])
  })

  it('skips Vision on Linux', () => {
    expect(helperBuildPlan('linux', '/pkg').vision).toBeNull()
  })
})
