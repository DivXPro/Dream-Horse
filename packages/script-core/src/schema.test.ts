import { describe, expect, it } from 'vitest'

import {
  CHARACTER_GENDER_OPTIONS,
  CHARACTER_GENDER_VALUES,
  characterGenderLabel,
  TRANSITION_KINDS,
} from './schema'

const CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/

describe('TRANSITION_KINDS', () => {
  it('provides a descKey (not inline text) for every transition kind', () => {
    for (const entry of TRANSITION_KINDS) {
      expect(typeof entry.descKey).toBe('string')
      expect(entry.descKey.length).toBeGreaterThan(0)
    }
  })

  it('keeps descKey free of Chinese characters', () => {
    for (const entry of TRANSITION_KINDS) {
      expect(CJK.test(entry.descKey)).toBe(false)
    }
  })

  it('uses transition.desc.<camelCase> key shape', () => {
    for (const entry of TRANSITION_KINDS) {
      expect(entry.descKey).toMatch(/^transition\.desc\.[a-z][a-zA-Z]*$/)
    }
  })

  it('keeps the English picker label inline (industry convention)', () => {
    for (const entry of TRANSITION_KINDS) {
      expect(typeof entry.en).toBe('string')
      expect(CJK.test(entry.en)).toBe(false)
    }
  })
})

describe('CHARACTER_GENDER_OPTIONS', () => {
  it('uses a labelKey from the closed gender key set', () => {
    const keys = ['gender.male', 'gender.female', 'gender.other'] as const
    for (const option of CHARACTER_GENDER_OPTIONS) {
      expect(keys).toContain(option.labelKey)
    }
  })

  it('has one option per gender value', () => {
    expect(CHARACTER_GENDER_OPTIONS.map((option) => option.value)).toEqual([
      'male',
      'female',
      'other',
    ])
  })
})

describe('CHARACTER_GENDER_VALUES', () => {
  it('lists every gender value for selector iteration', () => {
    expect(CHARACTER_GENDER_VALUES).toEqual(['male', 'female', 'other'])
  })
})

describe('characterGenderLabel', () => {
  it('still returns the Chinese label for each gender value (regression)', () => {
    expect(characterGenderLabel('male')).toBe('男')
    expect(characterGenderLabel('female')).toBe('女')
    expect(characterGenderLabel('other')).toBe('其他')
  })
})
