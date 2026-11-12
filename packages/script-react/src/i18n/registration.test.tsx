import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import type { ScriptDomainLabels } from './index.js'
import {
  getScriptLanguage,
  getScriptLabelsRevision,
  registerScriptLabels,
  setScriptLanguage,
  tDomain,
  tEditor,
  useScriptLanguage,
} from './index.js'

/** Mounted consumer following the package pattern (subscribe, then resolve). */
function GenderLabel() {
  useScriptLanguage()
  return <output>{tDomain.gender('male')}</output>
}

function ChromeLabel() {
  useScriptLanguage()
  return <output>{tEditor('card.gender')}</output>
}

const zhV2: ScriptDomainLabels = {
  gender: { male: '男性', female: '女性', other: '其他' },
  transitionDesc: {
    'cut-to': '直接切换镜头',
    'dissolve-to': '前一画面渐隐，与后一画面渐显交叠',
    'fade-in': '画面从黑场中渐渐显现，多用于开场',
    'fade-out': '画面渐渐隐没至黑场，多用于结尾',
    'fade-to-black': '画面渐隐至全黑，再切入下一场',
    'jump-cut': '省略中间过程，同场景内时间跳跃',
    wipe: '新画面划过并取代旧画面',
    'match-cut': '以相似的形状或动作衔接镜头',
    'smash-cut': '毫无铺垫地突切到反差强烈的镜头',
  },
}

const enV2: ScriptDomainLabels = {
  gender: { male: 'Male', female: 'Female', other: 'Other' },
  transitionDesc: {
    'cut-to': 'Direct cut',
    'dissolve-to': 'The previous image fades out as the next fades in',
    'fade-in': 'The image fades in from black — often used for openings',
    'fade-out': 'The image fades out to black — often used for endings',
    'fade-to-black': 'Fades to black, then cuts to the next scene',
    'jump-cut': 'Skips intervening time within the same scene',
    wipe: 'The new frame wipes across and replaces the old one',
    'match-cut': 'Cuts between shots matched by shape or motion',
    'smash-cut': 'Abrupt cut to a strongly contrasting shot',
  },
}

beforeEach(() => {
  setScriptLanguage('zh-CN')
})

afterEach(() => {
  setScriptLanguage('zh-CN')
})

describe('label registry reactivity', () => {
  it('re-renders a mounted consumer when labels are re-registered without a language switch', () => {
    render(<GenderLabel />)
    // Pristine fallback table: no host registration has happened in this file yet.
    expect(screen.getByRole('status').textContent).toBe('男')
    act(() => {
      registerScriptLabels({ 'zh-CN': zhV2, en: enV2, ja: enV2, ru: enV2 })
    })
    // Language never changed — only the host's zh table was replaced, and the
    // mounted consumer must still pick the new label up.
    expect(getScriptLanguage()).toBe('zh-CN')
    expect(screen.getByRole('status').textContent).toBe('男性')
    act(() => {
      setScriptLanguage('en')
    })
    expect(screen.getByRole('status').textContent).toBe('Male')
  })

  it('bumps the revision on same-language re-registration', () => {
    const before = getScriptLabelsRevision()
    registerScriptLabels({ 'zh-CN': zhV2, en: enV2, ja: enV2, ru: enV2 })
    expect(getScriptLabelsRevision()).toBeGreaterThan(before)
    expect(getScriptLanguage()).toBe('zh-CN')
  })

  it('re-renders mounted chrome on language switches', () => {
    render(<ChromeLabel />)
    expect(screen.getByText('性别')).toBeInTheDocument()
    act(() => {
      setScriptLanguage('en')
    })
    expect(screen.getByText('Gender')).toBeInTheDocument()
  })
})
