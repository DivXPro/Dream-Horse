import { describe, expect, test } from 'vitest'
import { SUPPORTED_LOCALES } from '../index.js'
import { zhCN } from './zh-CN.js'
import { en } from './en.js'
import { es } from './es.js'
import { fr } from './fr.js'
import { ja } from './ja.js'
import { ko } from './ko.js'
import { pt } from './pt.js'
import { ru } from './ru.js'

const BUNDLES = {
  'zh-CN': zhCN,
  en,
  ja,
  ru,
  fr,
  es,
  pt,
  ko,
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
  test.each(['ru', 'fr', 'es', 'pt', 'ko'] as const)('%s 语言包无残留中文或日文', (locale) => {
    const leaks = [...flatten(BUNDLES[locale])].filter(([, leaf]) =>
      typeof leaf === 'string' ? CJK.test(leaf) : leaf.some((item) => CJK.test(item)),
    )
    expect(leaks).toEqual([])
  })

  test('日语同形词和模板保持共享写法', () => {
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
      'common.save',
      'dialogs.dramaArtStyle.saving',
      'dialogs.renameDrama.saving',
      'entity.cardGrid.generate',
      'entity.cardGrid.generateAction',
      'entity.cardGrid.generating',
      'entity.listTable.actions',
      'media.resources.status.processing',
      'media.resources.subject',
      'media.videoGen.promptSeparator',
      'outline.film.minutePlaceholder',
      'production.editor.background',
      'production.editor.blend.hue',
      'production.editor.hue',
      'production.editor.italic',
      'production.editor.lineHeight',
      'production.editor.opacity',
      'production.editor.saving',
      'production.editor.shapes.triangle',
      'production.nodes.generating',
      'production.nodes.generatingBadge',
      'production.nodes.reference',
      'production.prereq.assetCheck',
      'production.prereq.nameJoiner',
      'production.roll.customName',
      'production.shootSettings.styles.semirealistic.film',
      'production.toolbar.generate',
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
      'storyboard.card.generating',
      'storyboard.intExt.ext',
      'storyboard.intExt.extInt',
      'storyboard.intExt.int',
      'storyboard.intExt.intExt',
      'worldbuilding.templates.fields.featureFilm.socialSystem.name',
    ])
  })
})
