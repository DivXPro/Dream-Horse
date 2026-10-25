import { createId } from '@dreamloom/script-core'
import type { WorldSetting } from '@dreamloom/script-core'

export type WorldviewTemplate = {
  id: 'short-drama' | 'feature-film'
  name: string
  description: string
  fields: readonly { name: string; content: string }[]
}

export const WORLDVIEW_TEMPLATES: readonly WorldviewTemplate[] = [
  {
    id: 'short-drama',
    name: '短剧',
    description: '聚焦高概念、核心冲突和强关系秩序',
    fields: [
      { name: '核心冲突', content: '故事最集中的矛盾，以及主角无法回避它的原因。' },
      { name: '故事规则', content: '这个世界区别于现实的关键规则与边界。' },
      { name: '人物关系秩序', content: '身份、权力、家族或利益关系如何约束人物。' },
      { name: '时代与场景约束', content: '时代、地域和主要场景对剧情的限制。' },
    ],
  },
  {
    id: 'feature-film',
    name: '故事片',
    description: '梳理时代、社会、文化和势力格局',
    fields: [
      { name: '时代背景', content: '故事发生的年代、历史阶段和正在发生的变化。' },
      { name: '地理环境', content: '主要地域、城市与自然环境的特征。' },
      { name: '社会制度', content: '法律、阶层、经济与公共秩序。' },
      { name: '历史文化', content: '重要历史事件、传统、信仰与集体记忆。' },
      { name: '力量或技术体系', content: '超自然力量或关键技术的来源、规则、代价和限制。' },
      { name: '势力格局', content: '主要组织、阵营及其目标、资源和冲突关系。' },
    ],
  },
]

export function createSettingsFromTemplate(
  template: WorldviewTemplate,
  existing: readonly WorldSetting[],
  now = Date.now(),
  makeId: () => string = () => createId('world'),
): WorldSetting[] {
  const firstOrder = existing.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1
  return template.fields.map((field, index) => ({
    id: makeId(), name: field.name, content: field.content,
    sortOrder: firstOrder + index, createdAt: now,
  }))
}
