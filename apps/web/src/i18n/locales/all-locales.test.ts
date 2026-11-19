import { describe, expect, test } from 'vitest'
import { SUPPORTED_LOCALES } from '../index.js'
import { zhCN } from './zh-CN.js'
import { en } from './en.js'
import { ja } from './ja.js'
import { ru } from './ru.js'

const BUNDLES = {
  'zh-CN': zhCN,
  en,
  ja,
  ru,
} satisfies Record<(typeof SUPPORTED_LOCALES)[number], typeof zhCN>

const CJK = /[\u3040-\u30ff\u4e00-\u9fff]/

type Leaf = string | readonly string[]

function flatten(value: unknown, prefix = '', out = new Map<string, Leaf>()): Map<string, Leaf> {
  if (typeof value === 'string' || Array.isArray(value)) {
    out.set(prefix, value as Leaf)
    return out
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    flatten(child, prefix === '' ? key : `${prefix}.${key}`, out)
  }
  return out
}

const ZH = flatten(zhCN)

function interpolationVars(template: string): string[] {
  return [...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]!).sort()
}

/**
 * Locale bundles are `typeof zhCN`, so key *presence* is already checked at
 * compile time. What the type cannot see: array order/length (the shot-settings
 * option label arrays are index-pinned to the canonical stored values),
 * interpolation placeholders (a dropped `{{count}}` renders literally), and
 * leftovers — e.g. a Russian string that is still Chinese.
 */
describe.each(SUPPORTED_LOCALES.filter((locale) => locale !== 'zh-CN'))(
  '%s 语言包与 zh-CN 对齐',
  (locale) => {
    const bundle = BUNDLES[locale as keyof typeof BUNDLES]
    const leaves = flatten(bundle)

    test('key 集合完全一致', () => {
      expect([...leaves.keys()].sort()).toEqual([...ZH.keys()].sort())
    })

    test('插值变量集合与 zh 一致', () => {
      const mismatched = [...ZH].flatMap(([path, zhLeaf]) => {
        const leaf = leaves.get(path)
        if (typeof zhLeaf !== 'string' || typeof leaf !== 'string') return []
        const zhVars = interpolationVars(zhLeaf)
        return interpolationVars(leaf).join(',') === zhVars.join(',') ? [] : [path]
      })
      expect(mismatched).toEqual([])
    })

    test('数组型文案长度一致(选项标签与存储值按下标对齐)', () => {
      const mismatched = [...ZH].flatMap(([path, zhLeaf]) => {
        if (!Array.isArray(zhLeaf)) return []
        const leaf = leaves.get(path)
        return Array.isArray(leaf) && leaf.length === zhLeaf.length ? [] : [path]
      })
      expect(mismatched).toEqual([])
    })
  },
)

describe('语言包漏翻走查', () => {
  test('翻译里不应残留中文文案(品牌名与模板除外)', () => {
    // 俄语/英语完全没有汉字,任何 CJK 命中都是漏翻;日语的假名/汉字是正常
    // 书写,只对「与 zh 逐字相同」的值做人工白名单。
    const ruLeaks = [...flatten(ru)].filter(([, leaf]) =>
      typeof leaf === 'string' ? CJK.test(leaf) : leaf.some((item) => CJK.test(item)),
    )
    expect(ruLeaks).toEqual([])

    const jaUntranslated = [...flatten(ja)]
      .filter(([path, leaf]) => typeof leaf === 'string' && leaf === ZH.get(path))
      // 日语与中文同形的词/共享模板,不算漏翻。
      .map(([path]) => path)
      .sort()
    expect(jaUntranslated).toEqual([
      'agent.change.targetName',
      'agent.chat.stop',
      'agent.profile.saving',
      // `+N` 徽标与 `{{order}}. {{heading}}` 是纯模板,四语同形。
      'agent.resources.expandMoreShort',
      'agent.resources.sceneLabel',
      'agent.toolError.nameJoiner',
      'common.save',
      'dialogs.renameDrama.saving',
      'entity.cardGrid.generate',
      'entity.cardGrid.generating',
      'entity.listTable.actions',
      'media.resources.status.processing',
      'media.resources.subject',
      'media.videoGen.promptSeparator',
      'outline.film.minutePlaceholder',
      'production.nodes.emptyScriptShot',
      'production.nodes.generating',
      'production.nodes.generatingBadge',
      'production.nodes.reference',
      'production.prereq.nameJoiner',
      'production.roll.customName',
      'production.roll.durationBadge',
      // PI 是助手的产品名,各语言都不翻译。
      'script.history.source.agent',
      'script.infoPanel.numberingHollywood',
      'settings.save.saving',
      'stage.editor.primitives.box',
      'stage.editor.primitives.plane',
      'stage.editor.primitives.sphere',
      'stage.editor.saveStatus.saving',
      'stage.material.fields.metalness',
      'stage.material.fields.opacity',
      'storyboard.card.generate',
      'storyboard.card.generating',
      'storyboard.intExt.ext',
      'storyboard.intExt.extInt',
      'storyboard.intExt.int',
      'storyboard.intExt.intExt',
      'worldbuilding.templates.fields.featureFilm.socialSystem.name',
    ])
  })
})
