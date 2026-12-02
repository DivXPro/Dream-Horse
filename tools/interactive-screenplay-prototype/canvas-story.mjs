const canvasId = 'warehouse'
const nodeRef = (nodeId) => ({ canvasId, nodeId })
const check = (variableId, operator, value) => ({ variableId, operator, value })
const action = (text) => ({ type: 'action', text })
const cue = (assetId) => ({ type: 'character-cue', assetId })
const dialogue = (text) => ({ type: 'dialogue', text })
const warehouse = { sceneId: 'old-warehouse', interior: '内', time: '夜' }
const deck = { sceneId: 'ferry-deck', interior: '外', time: '夜' }

export const draft = {
  entry: nodeRef('entrance'),
  variables: [
    { id: 'key', name: '有钥匙', type: 'boolean', initial: false },
    { id: 'code', name: '知道侧门密码', type: 'boolean', initial: false },
  ],
  assets: {
    scenes: { 'old-warehouse': '旧仓库', 'ferry-deck': '渡轮甲板' },
    characters: { 'lin-xiao': '林萧', 'deckhand': '船员' },
  },
  canvases: [{
    id: canvasId,
    name: '旧仓库',
    variables: [{ id: 'replays', name: '监控回看次数', type: 'integer', initial: 0 }],
    nodes: [
      {
        id: 'entrance', number: 'N06', title: '进入仓库', heading: warehouse, x: 29, y: 223,
        blocks: [action('卷帘门留了一道缝。值班室里有一张办公桌、六格监控和一扇上锁的侧门。')],
      },
      {
        id: 'search', number: 'N07', title: '仓库调查', heading: warehouse, x: 242, y: 223, prompt: '下一步查哪里？', choiceStyle: 'list',
        blocks: [action('林萧环顾值班室。监控画面亮着，侧门紧闭。'), cue('lin-xiao'), dialogue('得赶在渡轮开走前出去。')],
      },
      {
        id: 'key', number: 'N08', title: '找到钥匙', heading: warehouse, x: 517, y: 70,
        effects: [{ variableId: 'key', operation: 'set', value: true }],
        blocks: [action('林萧从桌角的茶杯底下摸到一把钥匙。')],
      },
      {
        id: 'camera', number: 'N09', title: '查看监控', heading: warehouse, x: 517, y: 223,
        effects: [{ variableId: 'replays', operation: 'add', value: 1 }],
        blocks: [action('录像里，船长在装船前走进了仓库。画面在他进门时停住。')],
        branches: [
          { condition: check('replays', 'eq', 1), blocks: [action('林萧盯着停住的画面，一时看不清船长在做什么。')] },
          {
            condition: check('replays', 'eq', 2),
            blocks: [action('林萧把画面停在船长身后，记下「船员通道」门边键盘上的四位数字。')],
            effects: [{ variableId: 'code', operation: 'set', value: true }],
          },
          { blocks: [action('林萧把同一段又看了一遍，画面里没有新的线索。')] },
        ],
      },
      {
        id: 'side-door', number: 'N10', title: '打开侧门', heading: warehouse, x: 517, y: 386,
        blocks: [action('林萧走到仓库侧门。')],
        branches: [
          { condition: check('key', 'eq', true), blocks: [action('钥匙转了半圈。')] },
          { blocks: [action('林萧按了录像里的四位数字。')] },
        ],
        continuation: [action('门锁弹开。门外就是渡轮的跳板，船员朝她伸出手。')],
      },
      {
        id: 'deck', number: 'N11', title: '登船', heading: deck, x: 749, y: 386, ending: '抵达对岸',
        blocks: [action('船员拉了她一把。跳板在林萧身后抬起。'), cue('deckhand'), dialogue('上来了就好。')],
      },
    ],
    edges: [
      { id: 'enter', from: nodeRef('entrance'), to: nodeRef('search'), label: '继续', kind: 'continue' },
      {
        id: 'search-desk', from: nodeRef('search'), to: nodeRef('key'), label: '搜办公桌', kind: 'choice',
        rule: { mode: 'all', checks: [check('key', 'eq', false)] },
      },
      {
        id: 'review', from: nodeRef('search'), to: nodeRef('camera'), label: '看监控', kind: 'choice',
      },
      {
        id: 'open-door', from: nodeRef('search'), to: nodeRef('side-door'), label: '走侧门', kind: 'choice',
        rule: { mode: 'any', checks: [check('key', 'eq', true), check('code', 'eq', true)] },
      },
      { id: 'key-return', from: nodeRef('key'), to: nodeRef('search'), label: '返回调查', kind: 'continue', arc: 1 },
      { id: 'camera-return', from: nodeRef('camera'), to: nodeRef('search'), label: '返回调查', kind: 'continue', arc: 2 },
      { id: 'board', from: nodeRef('side-door'), to: nodeRef('deck'), label: '继续', kind: 'continue' },
    ],
  }],
}

export const operators = {
  eq: { label: '等于', compare: (left, right) => left === right },
  ne: { label: '不等于', compare: (left, right) => left !== right },
  gt: { label: '大于', compare: (left, right) => left > right },
  gte: { label: '大于等于', compare: (left, right) => left >= right },
  lt: { label: '小于', compare: (left, right) => left < right },
  lte: { label: '小于等于', compare: (left, right) => left <= right },
}

export function findNode(project, { canvasId, nodeId }) {
  return project.canvases.find(({ id }) => id === canvasId)?.nodes.find(({ id }) => id === nodeId)
}

export function location(project, node) {
  return `${node.heading.interior}. ${project.assets.scenes[node.heading.sceneId]} - ${node.heading.time}`
}

function variableState(scopes, variableId) {
  return scopes.find((values) => Object.hasOwn(values, variableId))
}

function matches({ variableId, operator, value }, scopes) {
  const values = variableState(scopes, variableId)
  return !!values && operators[operator].compare(values[variableId], value)
}

function applyEffects(effects, scopes) {
  for (const { variableId, operation, value } of effects ?? []) {
    const values = variableState(scopes, variableId)
    if (!values) continue
    values[variableId] = operation === 'add' ? values[variableId] + value : value
  }
}

export function createPlay(source) {
  const maxAutomaticSteps = 100
  const project = structuredClone(source)
  const initialValues = (variables = []) => Object.fromEntries(variables.map(({ id, initial }) => [id, initial]))
  const globalValues = initialValues(project.variables)
  const valuesByCanvas = new Map(project.canvases.map(({ id, variables }) => [id, initialValues(variables)]))
  const scopesFor = (canvasId) => [globalValues, valuesByCanvas.get(canvasId)]
  const trail = []
  let current
  let pendingMedia
  let autoAdvancePaused = false
  let choices = []

  function enter(ref, edgeId) {
    const node = findNode(project, ref)
    const scopes = scopesFor(ref.canvasId)
    applyEffects(node.effects, scopes)
    const branch = node.branches?.find(({ condition }) => !condition || matches(condition, scopes))
    applyEffects(branch?.effects, scopes)
    const blocks = [...node.blocks, ...(branch?.blocks ?? []), ...(node.continuation ?? [])]
    trail.push({ ref, node, blocks, edgeId })
    current = ref
    pendingMedia = node.media ? { kind: node.media.kind, visit: trail.length } : undefined
  }

  function availableEdges() {
    const scopes = scopesFor(current.canvasId)
    return project.canvases.find(({ id }) => id === current.canvasId).edges.filter(({ from, rule }) => {
      if (from.canvasId !== current.canvasId || from.nodeId !== current.nodeId) return false
      if (!rule?.checks.length) return true
      return rule.checks[rule.mode === 'any' ? 'some' : 'every']((condition) => matches(condition, scopes))
    })
  }

  function follow(edge) {
    if (!findNode(project, edge.to)) return false
    applyEffects(edge.effects, scopesFor(edge.from.canvasId))
    enter(edge.to, edge.id)
    return true
  }

  function advance() {
    choices = []
    for (let steps = 0; !pendingMedia && !trail.at(-1).node.ending; steps += 1) {
      const edges = availableEdges()
      choices = edges.filter(({ kind }) => kind === 'choice')
      if (choices.length) return

      const next = edges.find(({ kind }) => kind === 'continue')
      if (!next) return
      if (steps === maxAutomaticSteps) {
        autoAdvancePaused = true
        return
      }
      if (!follow(next)) return
    }
  }

  enter(project.entry)
  advance()
  return {
    project,
    view: () => ({
      current, trail, globalValues, canvasValues: valuesByCanvas.get(current.canvasId),
      options: choices, pendingMedia, autoAdvancePaused,
    }),
    choose(edgeId) {
      const edge = choices.find(({ id }) => id === edgeId)
      if (!edge || !follow(edge)) return false
      advance()
      return true
    },
    completeMedia(visit) {
      if (!pendingMedia || pendingMedia.visit !== visit) return false
      pendingMedia = undefined
      advance()
      return true
    },
  }
}
