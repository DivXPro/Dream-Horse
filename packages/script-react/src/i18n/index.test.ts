import { beforeEach, describe, expect, it } from 'vitest'
import type { ScriptDomainLabels } from './index.js'
import { registerScriptLabels, setScriptLanguage, tDomain, tEditor } from './index.js'

const zhLabels: ScriptDomainLabels = {
  gender: { male: '男', female: '女', other: '其他' },
  transitionDesc: {
    'cut-to': '直接切换镜头，最常规的转场',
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

const enLabels: ScriptDomainLabels = {
  gender: { male: 'Male', female: 'Female', other: 'Other' },
  transitionDesc: {
    'cut-to': 'Direct cut — the standard transition',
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

describe('script label registry', () => {
  it('falls back to the package zh tables when the host registers nothing', () => {
    expect(tDomain.gender('male')).toBe('男')
    expect(tDomain.gender('female')).toBe('女')
    expect(tDomain.gender('other')).toBe('其他')
    expect(tDomain.transitionDesc('cut-to')).toBe('直接切换镜头，最常规的转场')
    expect(tDomain.transitionDesc('smash-cut')).toBe('毫无铺垫地突切到反差强烈的镜头')
  })

  it('uses host-injected labels after registerScriptLabels + setScriptLanguage("en")', () => {
    registerScriptLabels({ 'zh-CN': zhLabels, en: enLabels, ja: enLabels, ru: enLabels })
    expect(tDomain.gender('male')).toBe('男')
    setScriptLanguage('en')
    expect(tDomain.gender('male')).toBe('Male')
    expect(tDomain.gender('other')).toBe('Other')
    expect(tDomain.transitionDesc('wipe')).toBe(
      'The new frame wipes across and replaces the old one',
    )
  })

  it('tEditor returns zh and en chrome strings for known keys', () => {
    expect(tEditor('mention.category.all')).toBe('全部')
    expect(tEditor('transition.placeholder')).toBe('转场')
    setScriptLanguage('en')
    expect(tEditor('mention.category.all')).toBe('All')
    expect(tEditor('transition.placeholder')).toBe('Transition')
  })

  it('switching back to zh-CN takes effect', () => {
    registerScriptLabels({ 'zh-CN': zhLabels, en: enLabels, ja: enLabels, ru: enLabels })
    setScriptLanguage('en')
    expect(tDomain.gender('male')).toBe('Male')
    setScriptLanguage('zh-CN')
    expect(tDomain.gender('male')).toBe('男')
    expect(tEditor('mention.category.all')).toBe('全部')
  })

  it('template labels interpolate their argument', () => {
    expect(tEditor('mention.createProp')('台灯')).toBe('新建道具「台灯」')
    setScriptLanguage('en')
    expect(tEditor('mention.createProp')('lamp')).toBe('Create prop "lamp"')
  })

  it('resolves scene-heading time and I/O values per language', () => {
    expect(tEditor('heading.timeOfDay.night')).toBe('夜')
    expect(tEditor('heading.intExt.intExt')).toBe('内外')
    setScriptLanguage('en')
    expect(tEditor('heading.timeOfDay.night')).toBe('NIGHT')
    expect(tEditor('heading.intExt.intExt')).toBe('INT/EXT')
    expect(tEditor('heading.intExt.extInt')).toBe('EXT/INT')
  })
})
