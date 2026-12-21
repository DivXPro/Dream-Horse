import { beforeEach, describe, expect, test, vi } from 'vitest'
import {
  CHARACTER_GENDER_OPTIONS,
  TRANSITION_KINDS,
} from '@dreamloom/script-core'
import { getScriptLanguage, tDomain, tEditor } from '@dreamloom/script-react'
import { SUPPORTED_LOCALES, getI18n, initI18n } from './i18n/index.js'
import { registerHostScriptLabels } from './script-labels.js'

// Expected copy, kept in sync with the locale bundles (zh-CN is the typed
// source; zh strings must stay verbatim with the pre-Task-1 script-core copy).
const ZH_GENDER = { male: '男', female: '女', other: '其他' } as const
const EN_GENDER = { male: 'Male', female: 'Female', other: 'Other' } as const

const ZH_TRANSITION_DESC = {
  cutTo: '直接切换镜头，最常规的转场',
  dissolveTo: '前一画面渐隐，与后一画面渐显交叠',
  fadeIn: '画面从黑场中渐渐显现，多用于开场',
  fadeOut: '画面渐渐隐没至黑场，多用于结尾',
  fadeToBlack: '画面渐隐至全黑，再切入下一场',
  jumpCut: '省略中间过程，同场景内时间跳跃',
  wipe: '新画面划过并取代旧画面',
  matchCut: '以相似的形状或动作衔接镜头',
  smashCut: '毫无铺垫地突切到反差强烈的镜头',
} as const

const EN_TRANSITION_DESC = {
  cutTo: 'Cut straight to the next shot — the standard transition',
  dissolveTo: 'The previous shot fades out as the next one fades in, overlapping',
  fadeIn: 'The image gradually emerges from black, often used for openings',
  fadeOut: 'The image gradually fades away to black, often used for endings',
  fadeToBlack: 'Fades to full black, then cuts into the next scene',
  jumpCut: 'Skips the intervening time within the same scene',
  wipe: 'The new image sweeps across and replaces the old one',
  matchCut: 'Links shots through a matching shape or movement',
  smashCut: 'Abruptly cuts, with no setup, to a strongly contrasting shot',
} as const

describe('host script-label wiring', () => {
  beforeEach(async () => {
    localStorage.clear()
    vi.stubGlobal('navigator', { ...navigator, language: 'zh-CN' })
    await initI18n()
    registerHostScriptLabels()
  })

  test('zh-CN 默认语言下注册:gender/transition 文案来自宿主语言包', () => {
    expect(getI18n().language).toBe('zh-CN')
    expect(tDomain.gender('male')).toBe(ZH_GENDER.male)
    expect(tDomain.gender('female')).toBe(ZH_GENDER.female)
    expect(tDomain.gender('other')).toBe(ZH_GENDER.other)
    expect(tDomain.transitionDesc('cut-to')).toBe(ZH_TRANSITION_DESC.cutTo)
    expect(tDomain.transitionDesc('smash-cut')).toBe(ZH_TRANSITION_DESC.smashCut)
  })

  test('切到 en 后 tDomain 走英文文案(languageChanged 接线)', async () => {
    await getI18n().changeLanguage('en')

    expect(getScriptLanguage()).toBe('en')
    expect(tDomain.gender('male')).toBe(EN_GENDER.male)
    expect(tDomain.gender('female')).toBe(EN_GENDER.female)
    expect(tDomain.gender('other')).toBe(EN_GENDER.other)
    expect(tDomain.transitionDesc('cut-to')).toBe(EN_TRANSITION_DESC.cutTo)
    expect(tDomain.transitionDesc('smash-cut')).toBe(EN_TRANSITION_DESC.smashCut)
  })

  test('切回 zh-CN 后恢复中文文案', async () => {
    await getI18n().changeLanguage('en')
    await getI18n().changeLanguage('zh-CN')

    expect(getScriptLanguage()).toBe('zh-CN')
    expect(tDomain.gender('male')).toBe(ZH_GENDER.male)
  })

  test('切到 ja/ru 后枚举文案跟着切换(不是中文 fallback)', async () => {
    await getI18n().changeLanguage('ja')
    expect(getScriptLanguage()).toBe('ja')
    expect(tDomain.gender('male')).toBe('男性')
    expect(tDomain.transitionDesc('cut-to')).not.toBe(ZH_TRANSITION_DESC.cutTo)

    await getI18n().changeLanguage('ru')
    expect(getScriptLanguage()).toBe('ru')
    expect(tDomain.gender('male')).toBe('Мужской')
    expect(tDomain.transitionDesc('cut-to')).not.toBe(ZH_TRANSITION_DESC.cutTo)

    await getI18n().changeLanguage('zh-CN')
  })

  test('全部 enum labelKey/descKey 在所有支持语言下都解析出非空、非 key 本身的文案', async () => {
    for (const language of SUPPORTED_LOCALES) {
      await getI18n().changeLanguage(language)
      for (const option of CHARACTER_GENDER_OPTIONS) {
        const label = tDomain.gender(option.value)
        expect(label).not.toBe('')
        expect(label).not.toBe(option.labelKey)
      }
      for (const entry of TRANSITION_KINDS) {
        const desc = tDomain.transitionDesc(entry.kind)
        expect(desc).not.toBe('')
        expect(desc).not.toBe(entry.descKey)
      }
    }
  })

  test.each([
    ['fr', 'Tout', 'Masculin'],
    ['es', 'Todo', 'Masculino'],
    ['pt', 'Tudo', 'Masculino'],
    ['ko', '전체', '남성'],
  ])('切到 %s 后编辑器按钮和枚举采用对应语言', async (locale, all, male) => {
    await getI18n().changeLanguage(locale)

    expect(getScriptLanguage()).toBe(locale)
    expect(tEditor('mention.category.all')).toBe(all)
    expect(tDomain.gender('male')).toBe(male)
    expect(tDomain.transitionDesc('cut-to')).not.toBe(ZH_TRANSITION_DESC.cutTo)
  })

  test('宿主注册值与 web 语言包逐 key 一致', () => {
    // tDomain 读的是注册时从 locale bundles 解析的快照;这里直接对照
    // getFixedT 的实时解析,保证注册组合逻辑(OPTIONS×labelKey、
    // KINDS×descKey)没有错位。对照当前语言(前一个用例可能切过)。
    const i18n = getI18n()
    const tFixed = i18n.getFixedT(i18n.language)
    for (const option of CHARACTER_GENDER_OPTIONS) {
      expect(tDomain.gender(option.value)).toBe(tFixed(option.labelKey))
    }
    for (const entry of TRANSITION_KINDS) {
      expect(tDomain.transitionDesc(entry.kind)).toBe(tFixed(entry.descKey))
    }
  })
})
