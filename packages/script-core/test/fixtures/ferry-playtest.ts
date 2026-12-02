import type { BlockId, ChoiceRules, EpisodeSnapshot, SceneId, ScriptNode } from '../../src/index.js'

function heading(blockId: BlockId, sceneId: SceneId, text: string): ScriptNode {
  return { type: 'sceneHeading', blockId, sceneId, text, intExt: 'EXT', timeOfDay: '夜', setId: null, omitted: false }
}

function action(blockId: BlockId, text: string): ScriptNode {
  return { type: 'action', blockId, text }
}

function option(blockId: BlockId, groupId: BlockId, text: string, rules: Partial<ChoiceRules> = {}): ScriptNode {
  return { type: 'choiceOption', blockId, groupId, text, once: false, fallback: false, conditions: {}, effects: {}, ...rules }
}

function join(blockId: BlockId, groupId: BlockId): ScriptNode {
  return { type: 'choiceJoin', blockId, groupId, text: '' }
}

export const ferryEpisodes: EpisodeSnapshot[] = [
  {
    episodeId: 'gate',
    title: '闸门',
    order: 0,
    blocks: [
      heading('gate-heading', 'gate-scene', '码头入口'),
      action('gate-light', '闸灯闪了两下。'),
      { type: 'choiceGroup', blockId: 'gate-choice', text: '怎么通过闸门？' },
      option('greet', 'gate-choice', '跟保安打招呼', { once: true, effects: { witness: true } }),
      action('guard-extinguishes', '保安把烟按进烟灰缸。'),
      { type: 'choiceGroup', blockId: 'guard-choice', parentOptionId: 'greet', text: '问保安什么？' },
      option('ask', 'guard-choice', '问失踪的渡轮'),
      action('guard-answer', '他抽出一张旧航线图。'),
      option('say-nothing', 'guard-choice', '什么也不问'),
      action('guard-silence', '他把窗推开一条缝。'),
      join('guard-join', 'guard-choice'),
      option('pass', 'gate-choice', '径直走过'),
      action('guard-window', '保安看了她一眼，把窗推上。'),
      join('gate-join', 'gate-choice'),
      action('common-gate', '林萧穿过闸门。'),
      { type: 'jump', blockId: 'jump-warehouse', target: { kind: 'scene', id: 'warehouse-scene' }, text: '' },
      action('unused-gate', '她听见闸门落锁。'),
    ],
  },
  {
    episodeId: 'docks',
    title: '渡轮',
    order: 1,
    blocks: [
      heading('warehouse-heading', 'warehouse-scene', '仓库'),
      action('warehouse-door', '仓库的门留着一道缝。'),
      { type: 'choiceGroup', blockId: 'warehouse-choice', text: '在仓库做什么？' },
      option('watch', 'warehouse-choice', '看监控录像', { once: true, effects: { evidence: true } }),
      action('footage', '录像拍到了船长。'),
      { type: 'jump', blockId: 'watch-loop', target: { kind: 'block', id: 'warehouse-choice' }, text: '' },
      option('wait', 'warehouse-choice', '和保安再等一会儿', { conditions: { witness: true } }),
      action('waiting', '雨水顺着门框淌下来。'),
      { type: 'jump', blockId: 'wait-loop', target: { kind: 'block', id: 'warehouse-choice' }, text: '' },
      option('board', 'warehouse-choice', '拿着录像找船长', { conditions: { evidence: true, witness: true } }),
      { type: 'jump', blockId: 'jump-pier', target: { kind: 'scene', id: 'pier-scene' }, text: '' },
      option('miss', 'warehouse-choice', '末班船离岸', { fallback: true, conditions: { witness: false } }),
      { type: 'interactiveEnd', blockId: 'missed-ferry', text: '错过渡轮' },
      join('warehouse-join', 'warehouse-choice'),
      heading('pier-heading', 'pier-scene', '渡轮码头'),
      action('captain', '船长把缆绳递给林萧。'),
      { type: 'interactiveEnd', blockId: 'crossed-river', text: '抵达对岸' },
    ],
  },
]
