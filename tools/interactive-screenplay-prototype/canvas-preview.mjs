import { createPlay, draft, findNode, location, operators } from './canvas-story.mjs'
import { mountZoomControl, zoomLimits } from './canvas-zoom.tsx'

const project = structuredClone(draft)
const canvas = project.canvases[0]
const get = (id) => document.getElementById(id)
const viewport = get('viewport')
const boardGraph = get('board-graph')
const mediaStage = get('play-media')
const inspector = get('inspector-body')
const scriptDialog = get('script-dialog')
const scriptDialogBody = get('script-dialog-body')
const nodeWidth = 162
const nodeHeight = 84
const graphWidth = 940
const graphHeight = 530
const find = (nodeId) => findNode(project, { canvasId: canvas.id, nodeId })
const outgoing = (nodeId) => canvas.edges.filter((edge) => edge.from.nodeId === nodeId)
const incoming = (nodeId) => canvas.edges.filter((edge) => edge.to.nodeId === nodeId)
const variableList = (scope) => scope === 'canvas' ? canvas.variables : project.variables
const variableById = (id) => project.variables.find((variable) => variable.id === id)
  ?? canvas.variables.find((variable) => variable.id === id)
const choiceStyles = [
  { id: 'list', name: '列表', hint: '逐条按钮，信息最清楚' },
  { id: 'subtitle', name: '字幕', hint: '贴在画面上的文字' },
  { id: 'cards', name: '卡片', hint: '突出每个选项的标题' },
]
let selection = { kind: 'node', id: 'search' }
let play
let mediaPlayback
let zoom = 1
let autoFit = true
let drag
let suppressClick = false
let nodeSequence = Math.max(0, ...canvas.nodes.map(({ number }) => Number(number.match(/\d+/)?.[0] ?? 0))) + 1

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => entities[character])
const displayValue = (value) => typeof value === 'boolean' ? (value ? '是' : '否') : String(value)
const selectOptions = (items, value) => items.map(([id, label]) =>
  `<option value="${escape(id)}"${String(id) === String(value) ? ' selected' : ''}>${escape(label)}</option>`).join('')

function variableOptions(value) {
  return [
    ['剧本全局', project.variables],
    [`当前流程 · ${canvas.name}`, canvas.variables],
  ].filter(([, variables]) => variables.length).map(([label, variables]) =>
    `<optgroup label="${escape(label)}">${selectOptions(variables.map(({ id, name }) => [id, name]), value)}</optgroup>`).join('')
}

function geometry(edge) {
  const from = findNode(project, edge.from)
  const to = findNode(project, edge.to)
  const fromMiddle = from.y + nodeHeight / 2
  const toMiddle = to.y + nodeHeight / 2
  if (from === to) {
    const left = from.x
    const right = from.x + nodeWidth
    return {
      path: `M ${right} ${fromMiddle} C ${right + 70} ${fromMiddle} ${right + 68} ${from.y - 55} ${right - 12} ${from.y - 32} S ${left - 12} ${from.y - 35} ${left + 22} ${from.y - 3}`,
      labelX: left + nodeWidth / 2, labelY: from.y - 34,
    }
  }
  if (edge.arc) {
    const fromX = from.x + (edge.arc === 1 ? 120 : 143)
    const toX = to.x + (edge.arc === 1 ? 35 : 120)
    const routeY = Math.max(14, Math.min(from.y, to.y) - (edge.arc === 1 ? 32 : 24))
    return {
      path: `M ${fromX} ${from.y} L ${fromX} ${routeY + 12} Q ${fromX} ${routeY} ${fromX - 12} ${routeY} H ${toX + 12} Q ${toX} ${routeY} ${toX} ${routeY + 12} V ${to.y - 4}`,
      labelX: (fromX + toX) / 2, labelY: routeY,
    }
  }
  const pointsRight = to.x + nodeWidth / 2 >= from.x + nodeWidth / 2
  const fromX = from.x + (pointsRight ? nodeWidth : 0)
  const toX = to.x + (pointsRight ? -4 : nodeWidth + 4)
  const direction = pointsRight ? 1 : -1
  const startY = fromMiddle + (edge.kind === 'choice' ? Math.sign(toMiddle - fromMiddle) * 20 : 0)
  const control = Math.max(32, Math.abs(toX - fromX) * 0.55)
  return {
    path: `M ${fromX} ${startY} C ${fromX + control * direction} ${startY}, ${toX - control * direction} ${toMiddle}, ${toX} ${toMiddle}`,
    labelX: (fromX + toX) / 2,
    labelY: edge.kind === 'choice' ? (startY + toMiddle) / 2 : Math.min(from.y, to.y) - 8,
  }
}

function renderEdges() {
  const visited = play?.view().trail.map(({ edgeId }) => edgeId) ?? []
  const focusNode = selection.kind === 'node' ? selection.id : undefined
  const svg = []
  const labels = []
  for (const edge of canvas.edges) {
    const selected = selection.kind === 'edge' && selection.id === edge.id
    const fromFocused = focusNode === edge.from.nodeId
    const toFocused = focusNode === edge.to.nodeId
    const visitedEdge = visited.includes(edge.id)
    const active = selected || visitedEdge
    const focus = fromFocused || selected
    const incomingFocus = toFocused && !fromFocused
    const classes = [edge.kind, active ? 'active' : '', focus ? 'focus' : '', incomingFocus ? 'incoming' : '', fromFocused ? 'from-focused' : '', selected ? 'selected' : ''].filter(Boolean).join(' ')
    const { path, labelX, labelY } = geometry(edge)
    const arrow = active || focus ? 'active' : edge.kind
    svg.push(`<path class="connection ${classes}" d="${path}" marker-end="url(#arrow-${arrow})"/><path class="connection hit" data-edge="${edge.id}" d="${path}"/>`)
    const count = edge.rule?.checks.length ?? 0
    const target = findNode(project, edge.to)
    const ruleSummary = count ? `${edge.rule.mode === 'any' ? '任一' : '全部'} · ${edge.rule.checks.map(describeCheck).join(' / ')}` : ''
    const description = `${edge.label}，去往${target.title}${ruleSummary ? `。条件：${ruleSummary}` : ''}`
    labels.push(`<button type="button" class="edge-label ${classes}" style="left:${labelX}px;top:${labelY}px" data-edge="${edge.id}" title="${escape(description)}" aria-label="${escape(description)}" ${selection.kind === 'edge' ? `aria-pressed="${selected}"` : ''}>
      <span>${escape(edge.label)}</span>${count ? `<small>${escape(ruleSummary)}</small>` : ''}
    </button>`)
  }
  get('connection-paths').innerHTML = svg.join('')
  get('edge-labels').innerHTML = labels.join('')
}

function renderGraph() {
  const view = play?.view()
  const visited = new Set(view?.trail.filter(({ ref }) => ref.canvasId === canvas.id).map(({ ref }) => ref.nodeId))
  const current = view?.current.canvasId === canvas.id ? view.current.nodeId : undefined
  const focusedEdges = selection.kind === 'node'
    ? { from: new Set(outgoing(selection.id).map(({ id }) => id)), to: new Set(incoming(selection.id).map(({ id }) => id)) }
    : { from: new Set(), to: new Set() }
  get('graph-nodes').innerHTML = canvas.nodes.map((node) => {
    const selected = selection.kind === 'node' && selection.id === node.id
    const destination = focusedEdges.from.size > 0 && canvas.edges.some((edge) => edge.from.nodeId === selection.id && edge.to.nodeId === node.id)
    const source = focusedEdges.to.size > 0 && canvas.edges.some((edge) => edge.to.nodeId === selection.id && edge.from.nodeId === node.id)
    const classes = `${selected ? ' selected' : ''}${visited.has(node.id) ? ' visited' : ''}${node.id === current ? ' current' : ''}`
    const status = node.id === current ? '当前' : node.ending ? '结局' : node.id === project.entry.nodeId ? '起点' : ''
    const relation = destination ? ' destination' : source ? ' source' : ''
    const route = destination ? '出向' : source ? '来向' : ''
    const updates = node.effects?.length ?? 0
    const updateDescription = updates ? `。到达时更新：${node.effects.map(describeEffect).join('；')}` : ''
    return `<button type="button" class="graph-node${classes}${relation}" style="left:${node.x}px;top:${node.y}px" data-node="${node.id}" aria-pressed="${selected}" aria-label="${escape(`${node.number} ${node.title}${route ? `，选中节点的${route}` : ''}${updateDescription}`)}">
      <span class="node-meta">
        <span class="node-meta-left"><span class="index">${node.number}</span>${updates ? `<span class="node-updates" title="${escape(node.effects.map(describeEffect).join('；'))}">${updates} 更新</span>` : ''}</span>
        ${status ? `<span>${status}</span>` : ''}
      </span>
      <span class="node-name">${escape(node.title)}</span>
      <span class="node-heading">${node.media?.kind === 'video' ? '视频' : escape(location(project, node))}</span>
      ${route ? `<span class="node-route">${route}</span>` : ''}
    </button>`
  }).join('')
  get('outline-nodes').innerHTML = canvas.nodes.map((node) => {
    const active = (selection.kind === 'node' && selection.id === node.id) || current === node.id
    return `<button type="button" class="outline-node${active ? ' active' : ''}" data-node="${node.id}" ${active ? 'aria-current="true"' : ''}><span class="index">${node.number}</span><span class="node-name">${escape(node.title)}</span></button>`
  }).join('')
  renderEdges()
}

function zoomTo(value) {
  zoom = value
  get('graph-space').style.width = `${graphWidth * value}px`
  get('graph-space').style.height = `${graphHeight * value}px`
  get('graph').style.transform = `scale(${value})`
  renderZoomControl(value)
}

function fit() {
  if (boardGraph.hidden) return
  autoFit = true
  const width = (viewport.clientWidth - 16) / graphWidth
  const height = (viewport.clientHeight - 20) / graphHeight
  zoomTo(Math.max(zoomLimits.minZoom, Math.min(1, width, height)))
}

function changeZoom(value) {
  autoFit = false
  zoomTo(Math.max(zoomLimits.minZoom, Math.min(zoomLimits.maxZoom, value)))
}

const renderZoomControl = mountZoomControl(get('zoom-controls'), changeZoom, fit)

function updateGraphCount() {
  get('graph-count').textContent = `${canvas.nodes.length} 个节点 · ${canvas.edges.length} 条连线`
}

function anchorNode() {
  if (selection.kind === 'node') return find(selection.id)
  if (selection.kind === 'edge') {
    const edge = canvas.edges.find(({ id }) => id === selection.id)
    return edge ? find(edge.from.nodeId) : undefined
  }
}

function nodePosition(anchor) {
  const candidates = []
  if (anchor) {
    candidates.push({ x: anchor.x + nodeWidth + 44, y: anchor.y })
    candidates.push({ x: anchor.x, y: anchor.y + nodeHeight + 44 })
    candidates.push({ x: anchor.x - nodeWidth - 44, y: anchor.y })
  }
  for (let y = 24; y <= graphHeight - nodeHeight - 24; y += nodeHeight + 38) {
    for (let x = 24; x <= graphWidth - nodeWidth - 24; x += nodeWidth + 38) {
      candidates.push({ x, y })
    }
  }
  const free = ({ x, y }) => !canvas.nodes.some((node) =>
    x < node.x + nodeWidth + 18 && x + nodeWidth + 18 > node.x
    && y < node.y + nodeHeight + 18 && y + nodeHeight + 18 > node.y)
  const position = candidates
    .map(({ x, y }) => ({
      x: Math.max(4, Math.min(graphWidth - nodeWidth - 4, x)),
      y: Math.max(4, Math.min(graphHeight - nodeHeight - 4, y)),
    }))
    .find(free)
  return position ?? { x: 24, y: 24 }
}

function addNode() {
  const anchor = anchorNode()
  const heading = anchor?.heading ?? canvas.nodes[0].heading
  const node = {
    id: `node-${crypto.randomUUID()}`,
    number: `N${String(nodeSequence++).padStart(2, '0')}`,
    title: '新场次',
    heading: { ...heading },
    ...nodePosition(anchor),
    blocks: [],
  }
  canvas.nodes.push(node)
  updateGraphCount()
  select('node', node.id)
  const field = inspector.querySelector('[data-field="node-title"]')
  field.focus()
  field.select()
}

function scriptBlock(block, source, editable, key) {
  const label = { action: '动作', dialogue: '对白', 'character-cue': '角色' }[block.type]
  if (block.type === 'character-cue') {
    const characters = source.assets.characters
    const content = editable
      ? `<select aria-label="角色资产" data-character="${key}">${selectOptions(Object.entries(characters), block.assetId)}</select>`
      : escape(characters[block.assetId])
    return `<div class="dl-block-flow"><p data-block-type="character-cue">${content}</p></div>`
  }
  const editor = editable ? ` contenteditable="plaintext-only" role="textbox" aria-multiline="true" aria-label="${label}" data-script="${key}"` : ''
  return `<div class="dl-block-flow"><p data-block-type="${block.type}"${editor}>${escape(block.text)}</p></div>`
}

function describeCheck({ variableId, operator, value }) {
  return `${describeVariable(variableId)} ${operators[operator].label} ${displayValue(value)}`
}

function describeEffect({ variableId, operation, value }) {
  return `${describeVariable(variableId)} ${operation === 'add' ? '增加' : '设为'} ${displayValue(value)}`
}

function describeVariable(id) {
  const variable = variableById(id)
  const isGlobal = project.variables.includes(variable)
  const otherScope = variableList(isGlobal ? 'canvas' : 'global')
  return otherScope.some(({ name }) => name === variable.name)
    ? `${isGlobal ? '全局' : canvas.name} · ${variable.name}`
    : variable.name
}

function scriptBranchHeading(branch, index) {
  return branch.condition ? `${index ? '否则，若' : '当'} ${describeCheck(branch.condition)}` : '否则'
}

function scriptEditor(node) {
  const blocks = (items, group) => (items ?? []).map((block, index) => scriptBlock(block, project, true, `${group}:${index}`)).join('')
  const main = node.blocks.length ? node.blocks : [{ type: 'action', text: '' }]
  const branches = (node.branches ?? []).map((branch, index) => {
    return `<div class="script-branch"><h4>${escape(scriptBranchHeading(branch, index))}</h4>${blocks(branch.blocks, index)}
      ${(branch.effects ?? []).map((effect) => `<p class="state-update">更新 · ${escape(describeEffect(effect))}</p>`).join('')}
    </div>`
  }).join('')
  const effects = (node.effects ?? []).map((effect) => `<p class="state-update">到达时更新 · ${escape(describeEffect(effect))}</p>`).join('')
  return `
    <article class="script-sheet dl-format-asian" aria-label="剧本正文">
      <div class="script-scene-heading" data-block-type="scene-heading" role="group" aria-label="场头">
        <select aria-label="内外景" data-field="interior">${selectOptions([['内', '内'], ['外', '外']], node.heading.interior)}</select>
        <span aria-hidden="true">.</span>
        <select aria-label="地点" data-field="sceneId">${selectOptions(Object.entries(project.assets.scenes), node.heading.sceneId)}</select>
        <span aria-hidden="true">-</span>
        <input aria-label="时间" data-field="time" value="${escape(node.heading.time)}" size="6" required>
      </div>
      ${effects}${blocks(main, 'main')}${branches}${blocks(node.continuation, 'continuation')}
    </article>
  `
}

function previewBlock(block) {
  const content = block.type === 'character-cue' ? project.assets.characters[block.assetId] : block.text
  return content?.trim() ? `<span data-block-type="${block.type}">${escape(content)}</span>` : ''
}

function scriptPreviewContent(node) {
  const branches = (node.branches ?? []).map((branch, index) =>
    `<span class="script-preview-branch">
      <span class="script-preview-condition">${escape(scriptBranchHeading(branch, index))}</span>
      ${(branch.blocks ?? []).map(previewBlock).join('')}
    </span>`).join('')
  const body = node.blocks.map(previewBlock).join('') + branches + (node.continuation ?? []).map(previewBlock).join('')
  return `<span data-block-type="scene-heading">${escape(location(project, node))}</span>
    ${body || '<span class="script-preview-empty">暂无正文，点击开始写作。</span>'}`
}

function scriptPreview(node) {
  return `<button type="button" id="script-preview" class="script-preview" aria-label="编辑 ${escape(node.title)} 的剧本正文" aria-haspopup="dialog" aria-controls="script-dialog" data-action="edit-script">
    <span class="script-preview-sheet dl-format-asian">${scriptPreviewContent(node)}</span>
    <span class="script-preview-edit" aria-hidden="true">编辑 ↗</span>
  </button>`
}

function updateScriptPreview(node) {
  const preview = inspector.querySelector('#script-preview')
  if (!preview || selection.kind !== 'node' || selection.id !== node.id) return
  preview.setAttribute('aria-label', `编辑 ${node.title} 的剧本正文`)
  preview.querySelector('.script-preview-sheet').innerHTML = scriptPreviewContent(node)
}

function openScriptEditor(node) {
  scriptDialog.dataset.nodeId = node.id
  get('script-dialog-number').textContent = node.number
  get('script-dialog-title').textContent = node.title
  scriptDialogBody.innerHTML = scriptEditor(node)
  scriptDialog.showModal()
  scriptDialogBody.scrollTop = 0
  scriptDialogBody.querySelector('[data-script]').focus({ preventScroll: true })
}

function nodePanel(node) {
  const hasChoices = outgoing(node.id).some(({ kind }) => kind === 'choice')
  const choiceStyle = choiceStyles.find(({ id }) => id === node.choiceStyle)?.id ?? 'list'
  const stylePreview = {
    list: '<i></i><i></i><i></i>',
    subtitle: '<i></i><i></i>',
    cards: '<i></i><i></i><i></i><i></i>',
  }
  return `
    <div class="inspector-section">
      <label class="field">节点名称 <input data-field="node-title" value="${escape(node.title)}" required></label>
      <label class="field">播放类型
        <select data-field="node-media-kind">
          ${selectOptions([['script', '剧本文字'], ['video', '视频']], node.media?.kind ?? 'script')}
        </select>
      </label>
      ${node.media?.kind === 'video' ? `
        <label class="field">视频文件 <input type="file" accept="video/*" data-field="node-video"></label>
        ${node.media.file ? `<p class="media-file-name" role="status">${escape(node.media.file.name)}</p>` : ''}
      ` : ''}
    </div>
    <section class="inspector-section" aria-labelledby="script-title">
      <h3 id="script-title">剧本正文</h3>
      ${scriptPreview(node)}
    </section>
    ${hasChoices ? `<section class="inspector-section" aria-labelledby="choice-style-title">
      <h3 id="choice-style-title">选择呈现</h3>
      <p class="subtle">玩家在这个节点做选择时使用的界面。</p>
      <div class="choice-style-picker" role="radiogroup" aria-label="选择呈现样式">
        ${choiceStyles.map((style) => `<label class="choice-style-option">
          <input type="radio" name="choice-style" value="${style.id}" data-field="choice-style" ${style.id === choiceStyle ? 'checked' : ''}>
          <span class="choice-style-preview" data-preview="${style.id}" aria-hidden="true">${stylePreview[style.id]}</span>
          <span class="choice-style-copy"><strong>${style.name}</strong><small>${style.hint}</small></span>
        </label>`).join('')}
      </div>
    </section>` : ''}
    <section class="inspector-section" aria-labelledby="node-effects-title">
      <h3 id="node-effects-title">进入节点时更新</h3>
      <p class="subtle">每次到达这个节点都会执行，不受之后选择哪条去向影响。</p>
      ${(node.effects ?? []).map((item, index) => ruleRow(item, index, 'effect', 'remove-node-effect')).join('')}
      <button class="field-button" data-action="add-node-effect">＋ 添加变量更新</button>
    </section>
  `
}

function valueField(variable, value, attributes) {
  return variable.type === 'boolean'
    ? `<select ${attributes}>${selectOptions([[true, '是'], [false, '否']], value)}</select>`
    : `<input type="number" step="1" required value="${escape(value)}" ${attributes}>`
}

function ruleRow(item, index, kind, removeAction = `remove-${kind}`) {
  const variable = variableById(item.variableId)
  const isCondition = kind === 'condition'
  const allowed = variable.type === 'boolean' ? ['eq', 'ne'] : Object.keys(operators)
  const choices = isCondition
    ? allowed.map((id) => [id, operators[id].label])
    : [['set', '设为'], ...(variable.type === 'integer' ? [['add', '增加']] : [])]
  const rowLabel = `${isCondition ? '条件' : '更新'} ${index + 1}`
  return `<div class="form-row">
    <select aria-label="${rowLabel}变量" data-field="${kind}-variableId" data-index="${index}">${variableOptions(item.variableId)}</select>
    <select aria-label="${rowLabel}运算" data-field="${kind}-${isCondition ? 'operator' : 'operation'}" data-index="${index}">${selectOptions(choices, isCondition ? item.operator : item.operation)}</select>
    ${valueField(variable, item.value, `aria-label="${rowLabel}的值" data-field="${kind}-value" data-index="${index}"`)}
    <button class="remove-row" data-action="${removeAction}" data-index="${index}" aria-label="删除${rowLabel}">×</button>
  </div>`
}

function edgePanel(edge) {
  const from = findNode(project, edge.from)
  const to = findNode(project, edge.to)
  const checks = edge.rule?.checks ?? []
  return `
    <section class="inspector-section" aria-label="连线去向">
      <p class="route-summary">${escape(`${from.number} ${from.title} → ${to.number} ${to.title}`)}</p>
      <label class="field">连线名称 <input data-field="edge-label" value="${escape(edge.label)}" required></label>
      <label class="field">目标节点 <select data-field="edge-target">${selectOptions(canvas.nodes.map((node) => [node.id, `${node.number} ${node.title}`]), to.id)}</select></label>
    </section>
    <section class="inspector-section" aria-labelledby="condition-title">
      <h3 id="condition-title">${edge.kind === 'choice' ? '出现条件' : '通过条件'}</h3>
      ${checks.length ? `<div class="rule-group">
        <select aria-label="条件组合方式" data-field="rule-mode">${selectOptions([['all', '全部满足'], ['any', '任一满足']], edge.rule.mode)}</select>
        ${checks.map((item, index) => ruleRow(item, index, 'condition')).join('')}
      </div>` : `<p class="subtle">${edge.kind === 'choice' ? '始终显示' : '无需条件'}</p>`}
      <button class="field-button" data-action="add-condition">＋ 添加条件</button>
    </section>
    <section class="inspector-section" aria-labelledby="effect-title">
      <h3 id="effect-title">通过后更新</h3>
      ${(edge.effects ?? []).map((item, index) => ruleRow(item, index, 'effect')).join('')}
      <button class="field-button" data-action="add-effect">＋ 添加变量更新</button>
    </section>
  `
}

function variableSection(scope, title, description) {
  return `<section class="inspector-section" aria-labelledby="variables-${scope}">
    <h3 id="variables-${scope}">${escape(title)}</h3>
    <p class="subtle">${description}</p>
    ${variableList(scope).map((variable, index) => `<div class="variables-row">
      <label class="field">变量名称 <input data-field="variable-name" data-scope="${scope}" data-index="${index}" value="${escape(variable.name)}" required></label>
      <span class="variable-type">${variable.type === 'boolean' ? '布尔' : '整数'}</span>
      <label class="field">初值 ${valueField(variable, variable.initial, `data-field="variable-initial" data-scope="${scope}" data-index="${index}"`)}</label>
    </div>`).join('')}
    <div class="inspector-actions">
      <button class="field-button" data-action="add-variable" data-scope="${scope}" data-type="boolean">＋ 布尔变量</button>
      <button class="field-button" data-action="add-variable" data-scope="${scope}" data-type="integer">＋ 整数变量</button>
    </div>
  </section>`
}

function variablesPanel() {
  return variableSection('global', '剧本全局', '所有流程共用，跨流程跳转时保留。')
    + variableSection('canvas', `当前流程 · ${canvas.name}`, '仅在本流程中可用，返回时保留。')
}

function playVariables(label, variables, values) {
  if (!variables?.length) return ''
  return `<h3 class="play-state-title">${escape(label)}</h3>
    <ul class="play-state" aria-label="${escape(label)}">${variables.map(({ id, name }) => `<li>${escape(name)} · ${escape(displayValue(values[id]))}</li>`).join('')}</ul>`
}

function playPanel() {
  const { trail, globalValues, canvasValues, options, pendingMedia, autoAdvancePaused } = play.view()
  const current = trail.at(-1).node
  const activeCanvas = play.project.canvases.find(({ id }) => id === trail.at(-1).ref.canvasId)
  const liveNode = findNode(project, trail.at(-1).ref)
  const choiceStyle = choiceStyles.find(({ id }) => id === liveNode?.choiceStyle)?.id ?? 'list'
  return `
    ${playVariables('剧本全局', play.project.variables, globalValues)}
    ${playVariables(`当前流程 · ${activeCanvas.name}`, activeCanvas.variables, canvasValues)}
    <div class="play-log" aria-label="已访问场次">
      ${trail.map(({ node, blocks }, index) => {
        const name = escape(`${node.number} ${node.title}`)
        if (node.media) return `<p class="play-media-entry">${name} · ${pendingMedia?.visit === index + 1 ? '视频待播放结束' : '视频已结束'}</p>`
        return `<article class="script-sheet dl-format-asian"><p class="subtle">${name}</p><p data-block-type="scene-heading">${escape(location(play.project, node))}</p>${blocks.map((block) => scriptBlock(block, play.project, false)).join('')}</article>`
      }).join('')}
    </div>
    <div id="play-current">
      ${pendingMedia ? '' : current.ending ? `<p class="play-ending">结局 · ${escape(current.ending)}</p>` : `
        ${current.prompt ? `<p class="play-prompt">${escape(current.prompt)}</p>` : ''}
        <div class="play-choices ${choiceStyle}" data-choice-style="${choiceStyle}">${options.map((edge, index) => `<button class="field-button" data-play-edge="${edge.id}"><span class="choice-index" aria-hidden="true">${index + 1}</span><span class="choice-label">${escape(edge.label)}</span><span class="choice-arrow" aria-hidden="true">→</span></button>`).join('')}</div>
        ${options.length ? '' : autoAdvancePaused
          ? '<p class="form-error" role="status">自动继续已达步数上限，请检查流程中的回环。</p>'
          : '<p class="form-error">当前没有可用的选项。</p>'}
      `}
    </div>`
}

function refreshPlay() {
  renderGraph()
  renderInspector()
  if (play.view().pendingMedia) {
    mediaStage.scrollIntoView({ block: 'nearest' })
    return
  }
  const current = get('play-current')
  current.scrollIntoView({ block: 'nearest' })
  current.querySelector('button')?.focus({ preventScroll: true })
}

function mountVideoStage(node, visit) {
  const session = play
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  mediaStage.append(status)
  if (!node.media.file) {
    status.textContent = '这个节点还没有视频。请选择视频文件，再重新开始 Play。'
    return { session, visit }
  }

  const video = document.createElement('video')
  video.controls = true
  video.playsInline = true
  video.setAttribute('aria-label', node.title)
  video.addEventListener('ended', () => {
    if (play === session && selection.kind === 'play' && session.completeMedia(visit)) refreshPlay()
  })
  video.addEventListener('error', () => {
    status.hidden = false
    status.textContent = '无法播放这个文件。请更换视频，再重新开始 Play。'
  })
  status.hidden = true
  mediaStage.prepend(video)
  const url = URL.createObjectURL(node.media.file)
  video.src = url
  return { session, visit, video, url }
}

function renderMediaStage() {
  const state = play?.view()
  const node = state?.trail.at(-1).node
  const visit = state?.trail.length
  const showVideo = selection.kind === 'play' && node?.media?.kind === 'video'
  const wasHidden = mediaStage.hidden

  if (mediaPlayback && (mediaPlayback.session !== play || mediaPlayback.visit !== visit)) {
    mediaPlayback.video?.pause()
    mediaStage.replaceChildren()
    if (mediaPlayback.url) URL.revokeObjectURL(mediaPlayback.url)
    mediaPlayback = undefined
  }
  mediaStage.hidden = !showVideo
  boardGraph.hidden = Boolean(showVideo)
  if (!showVideo) {
    mediaPlayback?.video?.pause()
    return
  }

  const needsPlayer = !mediaPlayback
  if (needsPlayer) mediaPlayback = mountVideoStage(node, visit)
  if ((needsPlayer || wasHidden) && state.pendingMedia) {
    const video = mediaPlayback.video
    video?.play().catch((error) => {
      if (error.name === 'NotAllowedError' && video.isConnected && !mediaStage.hidden) {
        const status = mediaStage.querySelector('[role="status"]')
        status.hidden = false
        status.textContent = '点击播放器中的播放按钮开始。'
        video.addEventListener('playing', () => { status.hidden = true }, { once: true })
      }
    })
  }
}

function renderInspector() {
  const { kind, id } = selection
  let title
  let body
  let detail
  if (kind === 'node') {
    const node = find(id)
    title = escape(node.title)
    detail = node.number
    body = nodePanel(node)
  } else if (kind === 'edge') {
    const edge = canvas.edges.find((item) => item.id === id)
    title = escape(edge.label)
    detail = edge.kind === 'choice' ? '选项连线' : '继续连线'
    body = edgePanel(edge)
  } else if (kind === 'variables') {
    title = '变量设置'
    body = variablesPanel()
  } else {
    title = 'Play'
    detail = '<button class="field-button" data-action="restart-play">重新开始</button>'
    body = playPanel()
  }
  get('inspector-header').innerHTML = `<h2>${title}</h2>${detail ? `<span class="inspector-type">${detail}</span>` : ''}`
  inspector.innerHTML = body
  renderMediaStage()
  get('variables-button').setAttribute('aria-pressed', String(kind === 'variables'))
  get('play-button').setAttribute('aria-pressed', String(kind === 'play'))
}

function select(kind, id) {
  selection = { kind, id }
  renderGraph()
  renderInspector()
  inspector.scrollTop = 0
}

function startPlay() {
  play = createPlay(project)
  select('play')
}

function scriptBlockAt(node, path) {
  const [group, index] = path.split(':')
  const blocks = group === 'main' ? node.blocks : group === 'continuation' ? node.continuation : node.branches[Number(group)].blocks
  return blocks[Number(index)]
}

function readValue(input, variable, previous) {
  if (variable.type === 'boolean') return input.value === 'true'
  if (Number.isSafeInteger(input.valueAsNumber)) return input.valueAsNumber
  input.value = previous
  return previous
}

function nonEmpty(input, prior) {
  const value = input.value.trim() || prior
  input.value = value
  return value
}

scriptDialogBody.addEventListener('input', ({ target }) => {
  const { script } = target.dataset
  if (!script) return
  const node = find(scriptDialog.dataset.nodeId)
  if (!node.blocks.length && script === 'main:0') node.blocks.push({ type: 'action', text: '' })
  scriptBlockAt(node, script).text = target.innerText
  updateScriptPreview(node)
})

scriptDialogBody.addEventListener('change', ({ target }) => {
  const { field, character } = target.dataset
  const node = find(scriptDialog.dataset.nodeId)
  if (character) {
    scriptBlockAt(node, character).assetId = target.value
    updateScriptPreview(node)
  } else if (field) {
    node.heading = { ...node.heading, [field]: nonEmpty(target, node.heading[field]) }
    updateScriptPreview(node)
    renderGraph()
  }
})

inspector.addEventListener('change', ({ target }) => {
  const { field, index, scope } = target.dataset
  if (!field) return
  if (selection.kind === 'node') {
    const node = find(selection.id)
    if (field === 'node-media-kind' || field === 'node-video') {
      if (field === 'node-media-kind') {
        if (target.value === 'video') node.media = { kind: 'video' }
        else delete node.media
      } else {
        const file = target.files[0]
        if (!file || node.media?.kind !== 'video') return
        node.media.file = file
      }
      renderGraph()
      renderInspector()
      inspector.querySelector(`[data-field="${field}"]`).focus({ preventScroll: true })
      return
    }
    if (field.startsWith('effect-')) {
      const [, key] = field.split('-')
      const item = node.effects[Number(index)]
      if (key === 'variableId') {
        const variable = variableById(target.value)
        Object.assign(item, { variableId: variable.id, operation: 'set', value: variable.initial })
        renderGraph()
        renderInspector()
        inspector.querySelector(`[data-field="${field}"][data-index="${index}"]`).focus()
      } else {
        item[key] = key === 'value' ? readValue(target, variableById(item.variableId), item.value) : target.value
        renderGraph()
      }
      return
    }
    if (field === 'choice-style') {
      node.choiceStyle = target.value
      return
    }
    if (field === 'node-title') {
      node.title = nonEmpty(target, node.title)
      get('inspector-header').querySelector('h2').textContent = node.title
      updateScriptPreview(node)
      renderGraph()
    }
  } else if (selection.kind === 'variables') {
    const variables = variableList(scope)
    const variable = variables[Number(index)]
    if (field === 'variable-name') {
      const name = target.value.trim()
      if (!name || variables.some((item) => item !== variable && item.name === name)) {
        target.value = variable.name
        target.setCustomValidity('变量名称不能为空或重复。')
        target.reportValidity()
        target.setCustomValidity('')
      } else {
        variable.name = name
        target.value = name
      }
    } else {
      variable.initial = readValue(target, variable, variable.initial)
    }
    renderGraph()
  } else if (selection.kind === 'edge') {
    const edge = canvas.edges.find(({ id }) => id === selection.id)
    if (field === 'edge-label') {
      edge.label = nonEmpty(target, edge.label)
      get('inspector-header').querySelector('h2').textContent = edge.label
      renderEdges()
    } else if (field === 'edge-target') {
      edge.to = { canvasId: canvas.id, nodeId: target.value }
      edge.arc = undefined
      const to = findNode(project, edge.to)
      const from = findNode(project, edge.from)
      inspector.querySelector('.route-summary').textContent = `${from.number} ${from.title} → ${to.number} ${to.title}`
      renderEdges()
    } else if (field === 'rule-mode') {
      edge.rule.mode = target.value
      renderEdges()
    } else {
      const [kind, key] = field.split('-')
      const item = (kind === 'condition' ? edge.rule.checks : edge.effects)[Number(index)]
      if (key === 'variableId') {
        const variable = variableById(target.value)
        Object.assign(item, { variableId: variable.id, value: variable.initial }, kind === 'condition' ? { operator: 'eq' } : { operation: 'set' })
        renderInspector()
        inspector.querySelector(`[data-field="${field}"][data-index="${index}"]`).focus()
      } else {
        item[key] = key === 'value' ? readValue(target, variableById(item.variableId), item.value) : target.value
      }
      renderEdges()
    }
  }
})

function handleAction(button) {
  const { action, type, index, scope } = button.dataset
  if (action === 'edit-script') {
    openScriptEditor(find(selection.id))
    return
  }
  if (action === 'restart-play') {
    startPlay()
    get('inspector-header').querySelector('button').focus()
    return
  }
  if (action === 'add-variable') {
    const variables = variableList(scope)
    let suffix = variables.length + 1
    while (variables.some(({ name }) => name === `变量 ${suffix}`)) suffix += 1
    variables.push({ id: crypto.randomUUID(), name: `变量 ${suffix}`, type, initial: type === 'boolean' ? false : 0 })
    renderInspector()
    const field = inspector.querySelector(`[data-field="variable-name"][data-scope="${scope}"][data-index="${variables.length - 1}"]`)
    field.focus()
    field.select()
    return
  }
  if (action === 'add-node-effect' || action === 'remove-node-effect') {
    const node = find(selection.id)
    node.effects ??= []
    if (action === 'add-node-effect') {
      const variable = project.variables[0] ?? canvas.variables[0]
      node.effects.push({ variableId: variable.id, operation: 'set', value: variable.initial })
    } else {
      node.effects.splice(Number(index), 1)
    }
    renderGraph()
    renderInspector()
    const focusTarget = action === 'add-node-effect'
      ? inspector.querySelector(`[data-field="effect-variableId"][data-index="${node.effects.length - 1}"]`)
      : inspector.querySelector('[data-action="add-node-effect"]')
    focusTarget?.focus()
    return
  }
  const edge = canvas.edges.find(({ id }) => id === selection.id)
  const variable = project.variables[0] ?? canvas.variables[0]
  if (action === 'add-condition') {
    edge.rule ??= { mode: 'all', checks: [] }
    edge.rule.checks.push({ variableId: variable.id, operator: 'eq', value: variable.initial })
  } else if (action === 'remove-condition') {
    edge.rule.checks.splice(Number(index), 1)
  } else if (action === 'add-effect') {
    edge.effects ??= []
    edge.effects.push({ variableId: variable.id, operation: 'set', value: variable.initial })
  } else if (action === 'remove-effect') {
    edge.effects.splice(Number(index), 1)
  }
  renderEdges()
  renderInspector()
  inspector.querySelector(`[data-action="${action.replace('remove-', 'add-')}"]`)?.focus()
}

document.addEventListener('click', (event) => {
  const item = event.target.closest('[data-node], [data-edge], [data-play-edge], [data-action]')
  if (!item) return
  const { node, edge, playEdge, action } = item.dataset
  if (node) {
    if (!suppressClick) {
      const inOutline = item.classList.contains('outline-node')
      select('node', node)
      get(inOutline ? 'outline-nodes' : 'graph-nodes').querySelector(`[data-node="${node}"]`).focus({ preventScroll: true })
      if (inOutline) get('graph-nodes').querySelector(`[data-node="${node}"]`).scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    suppressClick = false
  } else if (edge) {
    select('edge', edge)
    get('edge-labels').querySelector(`[data-edge="${edge}"]`).focus({ preventScroll: true })
  } else if (playEdge && play.choose(playEdge)) {
    refreshPlay()
  } else if (action) {
    handleAction(item)
  }
})

viewport.addEventListener('pointerdown', (event) => {
  const element = event.target.closest('.graph-node')
  if (!element || event.button !== 0) return
  const node = find(element.dataset.node)
  drag = { element, node, pointerId: event.pointerId, left: node.x, top: node.y, x: event.clientX, y: event.clientY, moved: false }
})

viewport.addEventListener('pointermove', (event) => {
  if (!drag || drag.pointerId !== event.pointerId) return
  const dx = event.clientX - drag.x
  const dy = event.clientY - drag.y
  if (!drag.moved && Math.hypot(dx, dy) < 5) return
  if (!drag.moved) drag.element.setPointerCapture(event.pointerId)
  drag.moved = true
  drag.node.x = Math.max(4, Math.min(graphWidth - nodeWidth - 4, drag.left + dx / zoom))
  drag.node.y = Math.max(4, Math.min(graphHeight - nodeHeight - 4, drag.top + dy / zoom))
  drag.element.style.left = `${drag.node.x}px`
  drag.element.style.top = `${drag.node.y}px`
  renderEdges()
})

function endDrag(event) {
  if (drag?.pointerId !== event.pointerId) return
  suppressClick = drag.moved && event.type === 'pointerup'
  if (suppressClick) setTimeout(() => { suppressClick = false }, 0)
  drag = undefined
}

window.addEventListener('pointerup', endDrag)
window.addEventListener('pointercancel', endDrag)
document.addEventListener('keydown', (event) => {
  if (boardGraph.hidden || scriptDialog.open || event.target.closest('input, textarea, select, [contenteditable]')) return
  if (event.shiftKey && event.code === 'Digit1' && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault()
    fit()
  }
})
get('canvas-button').addEventListener('click', () => fit())
get('play-button').addEventListener('click', () => {
  if (!play) startPlay()
  else if (selection.kind !== 'play') select('play')
})
get('variables-button').addEventListener('click', () => select('variables'))
get('add-node-button').addEventListener('click', addNode)
updateGraphCount()
new ResizeObserver(() => { if (autoFit) fit() }).observe(viewport)
select('node', 'search')
fit()
