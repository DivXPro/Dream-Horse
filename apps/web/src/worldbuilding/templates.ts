import { createId } from '@dreamloom/script-core'
import type { WorldbuildingSetting } from '@dreamloom/script-core'

/**
 * 官方模板定义。卡片展示用文案(name/description)与种入 DB 的字段内容
 * (fields)都只存 i18n key —— 展示侧经 t() 渲染;应用模板时按当前界面语言
 * t() 出具体字符串再入库(创建期内容跟随创建时语言,种子内容非存量翻译)。
 */
export type WorldbuildingTemplate = {
  id: 'short-drama' | 'feature-film'
  nameKey: string
  descriptionKey: string
  imageSrc: string
  fields: readonly { nameKey: string; contentKey: string }[]
}

export const WORLDBUILDING_TEMPLATES: readonly WorldbuildingTemplate[] = [
  {
    id: 'short-drama',
    nameKey: 'worldbuilding.templates.shortDrama.name',
    descriptionKey: 'worldbuilding.templates.shortDrama.description',
    imageSrc: '/worldbuilding/short-drama.webp',
    fields: [
      {
        nameKey: 'worldbuilding.templates.fields.shortDrama.coreConflict.name',
        contentKey: 'worldbuilding.templates.fields.shortDrama.coreConflict.content',
      },
      {
        nameKey: 'worldbuilding.templates.fields.shortDrama.storyRules.name',
        contentKey: 'worldbuilding.templates.fields.shortDrama.storyRules.content',
      },
      {
        nameKey: 'worldbuilding.templates.fields.shortDrama.relationOrder.name',
        contentKey: 'worldbuilding.templates.fields.shortDrama.relationOrder.content',
      },
      {
        nameKey: 'worldbuilding.templates.fields.shortDrama.eraConstraints.name',
        contentKey: 'worldbuilding.templates.fields.shortDrama.eraConstraints.content',
      },
    ],
  },
  {
    id: 'feature-film',
    nameKey: 'worldbuilding.templates.featureFilm.name',
    descriptionKey: 'worldbuilding.templates.featureFilm.description',
    imageSrc: '/worldbuilding/feature-film.webp',
    fields: [
      {
        nameKey: 'worldbuilding.templates.fields.featureFilm.era.name',
        contentKey: 'worldbuilding.templates.fields.featureFilm.era.content',
      },
      {
        nameKey: 'worldbuilding.templates.fields.featureFilm.geography.name',
        contentKey: 'worldbuilding.templates.fields.featureFilm.geography.content',
      },
      {
        nameKey: 'worldbuilding.templates.fields.featureFilm.socialSystem.name',
        contentKey: 'worldbuilding.templates.fields.featureFilm.socialSystem.content',
      },
      {
        nameKey: 'worldbuilding.templates.fields.featureFilm.historyCulture.name',
        contentKey: 'worldbuilding.templates.fields.featureFilm.historyCulture.content',
      },
      {
        nameKey: 'worldbuilding.templates.fields.featureFilm.powerSystem.name',
        contentKey: 'worldbuilding.templates.fields.featureFilm.powerSystem.content',
      },
      {
        nameKey: 'worldbuilding.templates.fields.featureFilm.factions.name',
        contentKey: 'worldbuilding.templates.fields.featureFilm.factions.content',
      },
    ],
  },
]

/**
 * 按当前界面语言(translate 一般为组件侧 t())把模板字段翻译成入库内容:
 * 种子设定属于创作内容,创建时语言决定其文案,后续切语言不回译。
 */
export function createSettingsFromTemplate(
  template: WorldbuildingTemplate,
  existing: readonly WorldbuildingSetting[],
  translate: (key: string) => string,
  now = Date.now(),
  makeId: () => string = () => createId('world'),
): WorldbuildingSetting[] {
  const firstOrder = existing.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1
  return template.fields.map((field, index) => ({
    id: makeId(),
    name: translate(field.nameKey),
    content: translate(field.contentKey),
    sortOrder: firstOrder + index,
    createdAt: now,
  }))
}
