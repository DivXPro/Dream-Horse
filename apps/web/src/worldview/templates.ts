import { createId } from '@dreamloom/script-core'
import type { WorldSetting } from '@dreamloom/script-core'

/**
 * 官方模板定义。卡片展示用文案(name/description)与种入 DB 的字段内容
 * (fields)都只存 i18n key —— 展示侧经 t() 渲染;应用模板时按当前界面语言
 * t() 出具体字符串再入库(创建期内容跟随创建时语言,种子内容非存量翻译)。
 */
export type WorldviewTemplate = {
  id: 'short-drama' | 'feature-film'
  nameKey: string
  descriptionKey: string
  imageSrc: string
  fields: readonly { nameKey: string; contentKey: string }[]
}

export const WORLDVIEW_TEMPLATES: readonly WorldviewTemplate[] = [
  {
    id: 'short-drama',
    nameKey: 'worldview.templates.shortDrama.name',
    descriptionKey: 'worldview.templates.shortDrama.description',
    imageSrc: '/worldview/short-drama.webp',
    fields: [
      {
        nameKey: 'worldview.templates.fields.shortDrama.coreConflict.name',
        contentKey: 'worldview.templates.fields.shortDrama.coreConflict.content',
      },
      {
        nameKey: 'worldview.templates.fields.shortDrama.storyRules.name',
        contentKey: 'worldview.templates.fields.shortDrama.storyRules.content',
      },
      {
        nameKey: 'worldview.templates.fields.shortDrama.relationOrder.name',
        contentKey: 'worldview.templates.fields.shortDrama.relationOrder.content',
      },
      {
        nameKey: 'worldview.templates.fields.shortDrama.eraConstraints.name',
        contentKey: 'worldview.templates.fields.shortDrama.eraConstraints.content',
      },
    ],
  },
  {
    id: 'feature-film',
    nameKey: 'worldview.templates.featureFilm.name',
    descriptionKey: 'worldview.templates.featureFilm.description',
    imageSrc: '/worldview/feature-film.webp',
    fields: [
      {
        nameKey: 'worldview.templates.fields.featureFilm.era.name',
        contentKey: 'worldview.templates.fields.featureFilm.era.content',
      },
      {
        nameKey: 'worldview.templates.fields.featureFilm.geography.name',
        contentKey: 'worldview.templates.fields.featureFilm.geography.content',
      },
      {
        nameKey: 'worldview.templates.fields.featureFilm.socialSystem.name',
        contentKey: 'worldview.templates.fields.featureFilm.socialSystem.content',
      },
      {
        nameKey: 'worldview.templates.fields.featureFilm.historyCulture.name',
        contentKey: 'worldview.templates.fields.featureFilm.historyCulture.content',
      },
      {
        nameKey: 'worldview.templates.fields.featureFilm.powerSystem.name',
        contentKey: 'worldview.templates.fields.featureFilm.powerSystem.content',
      },
      {
        nameKey: 'worldview.templates.fields.featureFilm.factions.name',
        contentKey: 'worldview.templates.fields.featureFilm.factions.content',
      },
    ],
  },
]

/**
 * 按当前界面语言(translate 一般为组件侧 t())把模板字段翻译成入库内容:
 * 种子设定属于创作内容,创建时语言决定其文案,后续切语言不回译。
 */
export function createSettingsFromTemplate(
  template: WorldviewTemplate,
  existing: readonly WorldSetting[],
  translate: (key: string) => string,
  now = Date.now(),
  makeId: () => string = () => createId('world'),
): WorldSetting[] {
  const firstOrder = existing.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1
  return template.fields.map((field, index) => ({
    id: makeId(),
    name: translate(field.nameKey),
    content: translate(field.contentKey),
    sortOrder: firstOrder + index,
    createdAt: now,
  }))
}
