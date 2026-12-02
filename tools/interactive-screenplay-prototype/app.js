const ui = Object.fromEntries(
  ['launch', 'script-tab', 'play-tab', 'status', 'reader', 'map-scroll', 'map-fit', 'map-board', 'edges', 'edge-buttons', 'nodes', 'route']
    .map((id) => [id, document.getElementById(id)]),
)
const draft = structuredClone(story.draft)
const { scenes, flags } = draft
let preview = story.createStory(draft)
let playingStory = preview
let edges = preview.connections()
const layout = {
  gate: [22, 185],
  pier: [176, 185],
  clinic: [334, 62],
  bridge: [334, 185],
  ferry: [334, 326],
  warehouse: [494, 62],
  side: [654, 62],
  police: [654, 185],
  blocked: [654, 326],
}
const board = { width: 835, height: 434, cardWidth: 128, cardHeight: 70 }
const groups = new Map()
const nodeButtons = new Map()
let run = preview.start()
let started = false
let mode = 'script'
let selectedScene = draft.entrySceneId
let selectedGroupId = null
const collapsedOptions = new Set()

function element(tag, className, text) {
  const item = document.createElement(tag)
  if (className) item.className = className
  if (text) item.textContent = text
  return item
}

function button(text, action, className) {
  const item = element('button', className, text)
  item.type = 'button'
  item.addEventListener('click', action)
  return item
}

function position(item, left, top) {
  item.style.left = `${left}px`
  item.style.top = `${top}px`
}

function graphPath(group) {
  const [fromX, fromY] = layout[group.from]
  const [toX, toY] = layout[group.to]
  const centerX = fromX + board.cardWidth / 2
  const fromCenterY = fromY + board.cardHeight / 2
  const toCenterY = toY + board.cardHeight / 2
  if (group.from === group.to) {
    return [[fromX + 30, fromY], [fromX + 30, fromY - 24], [fromX + 98, fromY - 24], [fromX + 98, fromY]]
  }
  if (group.id === 'side/blocked') {
    const right = fromX + board.cardWidth
    return [[right, fromCenterY], [810, fromCenterY], [810, toCenterY], [right, toCenterY]]
  }
  if (fromX === toX) {
    return fromY < toY
      ? [[centerX, fromY + board.cardHeight], [centerX, toY]]
      : [[centerX, fromY], [centerX, toY + board.cardHeight]]
  }
  const startX = fromX < toX ? fromX + board.cardWidth : fromX
  const endX = fromX < toX ? toX : toX + board.cardWidth
  const center = (startX + endX) / 2
  if (fromY === toY) return [[startX, fromCenterY], [endX, toCenterY]]
  if (group.id === 'bridge/police') {
    return [[startX, fromCenterY + 13], [center, fromCenterY + 13], [center, toCenterY], [endX, toCenterY]]
  }
  return [[startX, fromCenterY], [center, fromCenterY], [center, toCenterY], [endX, toCenterY]]
}

function edgePoint(points) {
  const middle = Math.floor((points.length - 1) / 2)
  const [startX, startY] = points[middle]
  const [endX, endY] = points[middle + 1]
  return [(startX + endX) / 2, (startY + endY) / 2]
}

function renderMapConnections(usedEdges) {
  const context = ui.edges.getContext('2d')
  if (!context) return
  const ratio = window.devicePixelRatio || 1
  ui.edges.width = board.width * ratio
  ui.edges.height = board.height * ratio
  ui.edges.style.width = `${board.width}px`
  ui.edges.style.height = `${board.height}px`
  context.scale(ratio, ratio)
  context.lineJoin = 'round'
  const ordered = [...groups.values()].map((group) => ({
    group,
    visited: group.edges.some(({ id, from, to }) => usedEdges.has(`${from}/${to}/${id}`)),
  })).sort((left, right) => Number(left.visited) - Number(right.visited))
  for (const { group, visited } of ordered) {
    const points = graphPath(group)
    const [startX, startY] = points[0]
    const [endX, endY] = points.at(-1)
    const [previousX, previousY] = points.at(-2)
    const angle = Math.atan2(endY - previousY, endX - previousX)
    const ink = visited ? '#a7d9be' : '#718477'
    context.strokeStyle = ink
    context.fillStyle = ink
    context.lineWidth = visited ? 2.1 : 1.25
    context.setLineDash(group.edges.every(({ automatic }) => automatic) ? [4, 5] : [])
    context.beginPath()
    context.moveTo(startX, startY)
    for (const [left, top] of points.slice(1)) context.lineTo(left, top)
    context.stroke()
    context.beginPath()
    context.moveTo(endX, endY)
    context.lineTo(endX - 8 * Math.cos(angle - 0.45), endY - 8 * Math.sin(angle - 0.45))
    context.lineTo(endX - 8 * Math.cos(angle + 0.45), endY - 8 * Math.sin(angle + 0.45))
    context.closePath()
    context.fill()
  }
}

function fitMap() {
  const scale = Math.min(1, Math.max(0.8, ui['map-scroll'].clientWidth / board.width))
  ui['map-fit'].style.width = `${board.width * scale}px`
  ui['map-fit'].style.height = `${board.height * scale}px`
  ui['map-board'].style.transform = `scale(${scale})`
}

function buildMap() {
  ui['map-board'].style.width = `${board.width}px`
  ui['map-board'].style.height = `${board.height}px`
  for (const [id, [left, top]] of Object.entries(layout)) {
    const scene = scenes[id]
    const ending = scene.blocks.some(({ type }) => type === 'end')
    const node = button('', () => inspectScene(id), 'map-node')
    node.dataset.scene = id
    node.classList.toggle('is-ending', ending)
    node.style.width = `${board.cardWidth}px`
    node.style.height = `${board.cardHeight}px`
    position(node, left, top)
    node.append(element('small', 'map-node-note'), element('strong', '', scene.title))
    const indicator = element('span', 'node-indicator')
    indicator.setAttribute('aria-hidden', 'true')
    node.append(indicator)
    nodeButtons.set(id, node)
    ui.nodes.append(node)
  }
  buildMapEdges()
  fitMap()
  new ResizeObserver(fitMap).observe(ui['map-scroll'])
}

function buildMapEdges() {
  groups.clear()
  ui['edge-buttons'].replaceChildren()
  for (const edge of edges) {
    const id = `${edge.from}/${edge.to}`
    if (!groups.has(id)) groups.set(id, { id, from: edge.from, to: edge.to, edges: [] })
    groups.get(id).edges.push(edge)
  }
  for (const group of groups.values()) {
    const count = group.edges.length
    const label = `查看${scenes[group.from].title} → ${scenes[group.to].title}的连线`
    const dot = button(count > 1 ? String(count) : '·', () => inspectScene(group.from, group.id), 'edge-dot')
    dot.setAttribute('aria-label', label)
    dot.title = group.edges.map(({ label }) => label).join(' / ')
    const [left, top] = edgePoint(graphPath(group))
    position(dot, left, top)
    group.control = dot
    ui['edge-buttons'].append(dot)
  }
}

function renderMap() {
  const trail = started ? run.current.trail : []
  const visited = new Set(trail.map(({ sceneId }) => sceneId))
  const usedEdges = new Set(trail.map(({ edgeId, from, sceneId }) => `${from}/${sceneId}/${edgeId}`))
  for (const [id, node] of nodeButtons) {
    const count = scenes[id].blocks.filter(({ type }) => type === 'choiceGroup')
      .reduce((total, group) => total + group.options.filter(({ automatic }) => !automatic).length, 0)
    node.querySelector('.map-node-note').textContent = id === draft.entrySceneId
      ? '故事入口' : node.classList.contains('is-ending') ? '结局' : `${count} 个选择`
    node.classList.toggle('is-visited', visited.has(id))
    node.classList.toggle('is-selected', selectedScene === id)
    node.setAttribute('aria-pressed', String(selectedScene === id))
    node.querySelector('.node-indicator').textContent = started && run.current.sceneId === id
      ? '▶' : visited.has(id) ? '✓' : ''
  }
  for (const group of groups.values()) {
    group.control.classList.toggle('is-selected', selectedGroupId === group.id)
    group.control.setAttribute('aria-pressed', String(selectedGroupId === group.id))
  }
  renderMapConnections(usedEdges)
  ui.route.replaceChildren()
  if (!trail.length) {
    ui.route.append(element('p', '', '开始试玩后会在这里显示走过的场次。'))
    return
  }
  trail.forEach(({ sceneId, label }, index) => {
    if (index > 0) ui.route.append(element('span', 'route-arrow', '→'))
    const step = button(scenes[sceneId].title, () => inspectScene(sceneId), 'route-step')
    if (label) step.title = label
    if (index === trail.length - 1) step.setAttribute('aria-current', 'step')
    ui.route.append(step)
  })
}

function addSceneHeader(container, scene) {
  const heading = element('h2', '', scene.title)
  heading.tabIndex = -1
  const text = typeof scene.heading === 'string' ? scene.heading : story.formatHeading(scene.heading)
  container.append(element('p', 'scene-heading', text), heading)
  return heading
}

function readerSection(container, title) {
  const section = element('section', 'reader-section')
  if (title) section.append(element('h3', '', title))
  container.append(section)
  return section
}

function storyLink(label, target, action) {
  const link = button('', action, 'text-link')
  link.append(element('span', '', label), element('span', 'target', target))
  return link
}

function optionNotes(option) {
  return [
    option.automatic ? '没有可用选项时自动继续' : '',
    option.once ? '每次试玩可选一次' : '',
    option.set?.length ? `记录 · ${option.set.map((key) => flags[key]).join('、')}` : '',
  ].filter(Boolean).join(' · ')
}

const blockLabels = {
  action: '动作', characterCue: '人物', dialogue: '台词', parenthetical: '括注', transition: '转场', subtitle: '副标题',
}

function field(label, control) {
  const wrapper = element('label', 'script-field')
  wrapper.append(element('span', '', label), control)
  return wrapper
}

function updateDraft({ graph = false } = {}) {
  preview = story.createStory(draft)
  if (graph) {
    edges = preview.connections()
    buildMapEdges()
    renderMap()
  }
}

function editText(label, value, change, multiline = false) {
  const control = element(multiline ? 'textarea' : 'input', 'script-control')
  control.value = value
  if (multiline) control.rows = 2
  control.addEventListener('input', () => change(control.value))
  return field(label, control)
}

function editSelect(label, value, options, change) {
  const select = element('select', 'script-control')
  for (const [key, title] of options) select.add(new Option(title, key))
  select.value = value
  select.addEventListener('change', () => change(select.value))
  return field(label, select)
}

function renderJump(container, block) {
  const row = element('div', 'script-controls')
  const destinations = Object.values(scenes).map(({ id, title }) => [`scene/${id}`, title])
  const current = `${block.target.kind}/${block.target.id}`
  const groups = scenes[selectedScene].blocks.filter(({ type }) => type === 'choiceGroup')
  groups.forEach(({ id }, index) => {
    const label = groups.length > 1 ? `本场 · 观众选择 ${index + 1}` : '本场 · 观众选择'
    destinations.push([`block/${id}`, label])
  })
  if (!destinations.some(([value]) => value === current)) destinations.push([current, '指定剧本块'])
  row.append(editSelect('跳转至', current, destinations, (value) => {
    const [kind, id] = value.split('/')
    block.target = { kind, id }
    updateDraft({ graph: true })
  }))
  row.append(button('前往', () => {
    if (block.target.kind === 'scene') inspectScene(block.target.id)
    else inspectScene(selectedScene, null, block.target.id)
  }, 'script-button'))
  container.append(row)
}

function changeOptions(group, option, offset) {
  const index = group.options.indexOf(option)
  if (offset) {
    const next = index + offset
    group.options[index] = group.options[next]
    group.options[next] = option
  } else {
    group.options.splice(index, 1)
  }
  updateDraft({ graph: true })
  render({ scroll: 'keep' })
  const selected = group.options.find(({ id }) => id === option.id) ?? group.options[Math.min(index, group.options.length - 1)]
  const anchor = selected ? document.getElementById(`option-${selected.id}`)?.querySelector('summary') : document.getElementById(group.id)
  anchor?.focus({ preventScroll: true })
}

function renderOption(container, group, option, index) {
  const details = element('details', 'script-option')
  details.id = `option-${option.id}`
  details.open = !collapsedOptions.has(option.id)
  details.addEventListener('toggle', () => {
    if (details.open) collapsedOptions.delete(option.id)
    else collapsedOptions.add(option.id)
  })
  const selected = groups.get(selectedGroupId)?.edges.find(({ choiceId }) => choiceId === option.id)
  if (selected) {
    details.open = true
    details.classList.add('inspected')
  }
  const summary = element('summary', '', option.label || '未命名选项')
  if (selected) summary.tabIndex = 0
  details.append(summary)
  const editor = element('div', 'script-option-body')
  editor.append(editText('选项名称', option.label, (value) => {
    option.label = value
    summary.textContent = value || '未命名选项'
    updateDraft({ graph: true })
  }))
  const notes = optionNotes(option)
  if (notes) editor.append(element('p', 'option-note', notes))
  if (!option.automatic) {
    const condition = option.requires ? `true/${option.requires}` : option.forbids ? `false/${option.forbids}` : ''
    const conditions = [['', '总是显示'], ...Object.entries(flags)
      .flatMap(([id, label]) => [[`true/${id}`, `${label}为是`], [`false/${id}`, `${label}为否`]])]
    const controls = element('div', 'script-controls')
    controls.append(editSelect('出现条件', condition, conditions, (value) => {
      const [required, flag] = value.split('/')
      delete option.requires
      delete option.forbids
      if (required) option[required === 'true' ? 'requires' : 'forbids'] = flag
      updateDraft()
    }))
    const up = button('上移', () => changeOptions(group, option, -1), 'script-button')
    up.disabled = index === 0
    const down = button('下移', () => changeOptions(group, option, 1), 'script-button')
    down.disabled = !group.options[index + 1] || group.options[index + 1].automatic
    controls.append(up, down, button('删除选项', () => changeOptions(group, option, 0), 'script-button'))
    editor.append(controls)
  }
  renderScriptBlocks(editor, option.blocks)
  details.append(editor)
  container.append(details)
}

function renderScriptBlocks(container, blocks) {
  for (const block of blocks) {
    const item = element('div', 'script-block')
    item.id = block.id
    if (story.textTypes.includes(block.type)) {
      item.append(editText(blockLabels[block.type], block.text, (value) => {
        block.text = value
        updateDraft()
      }, block.type === 'action' || block.type === 'dialogue'))
    } else if (block.type === 'choiceGroup') {
      item.classList.add('script-group')
      item.tabIndex = -1
      item.append(element('h3', '', '观众选择'))
      block.options.forEach((option, index) => renderOption(item, block, option, index))
      const join = element('p', 'script-marker', '汇合 · 继续下方正文')
      join.id = block.joinId
      if (blocks.indexOf(block) < blocks.length - 1) item.append(join)
    } else if (block.type === 'jump') {
      renderJump(item, block)
    } else if (block.type === 'when') {
      item.classList.add('script-group')
      item.append(element('h3', '', `如果${block.requires.map((id) => flags[id]).join('、')}`))
      renderScriptBlocks(item, block.blocks)
    } else if (block.type === 'sequence') {
      item.classList.add('script-group')
      item.append(element('h3', '', '依次呈现 · 最后一条重复'))
      renderScriptBlocks(item, block.variants)
    } else if (block.type === 'end') {
      item.append(editText('结局', block.label, (value) => {
        block.label = value
        updateDraft()
      }))
    }
    container.append(item)
  }
}

function renderScript() {
  const scene = scenes[selectedScene]
  const heading = addSceneHeader(ui.reader, scene)
  renderScriptBlocks(ui.reader, scene.blocks)
  const incoming = [...groups.values()].filter(({ to, from }) => to === selectedScene && from !== to)
  if (incoming.length) {
    const section = readerSection(ui.reader, '从这里进入')
    const list = element('div', 'option-list')
    for (const group of incoming) {
      const labels = group.edges.map(({ label }) => label).join(' / ')
      list.append(storyLink(`${scenes[group.from].title} · ${labels}`, '↗', () => inspectScene(group.from, group.id)))
    }
    section.append(list)
  }
  return heading
}

function renderPlay() {
  const { current } = run
  const result = playingStory.view(run)
  const tools = element('div', 'play-actions')
  const back = button('退回上一次选择', () => updateRun(playingStory.rewind(run)))
  back.disabled = run.history.length === 0
  tools.append(element('span', 'turn', `已选 ${run.history.length} 次`), back, button('重新开始', startPreview))
  ui.reader.append(tools)
  if (playingStory !== preview) {
    ui.reader.append(element('p', 'play-notice', '当前试玩保留原稿。重新开始可试玩修改后的剧本。'))
  }
  let heading
  for (const entry of result.transcript) {
    if (entry.kind === 'scene') {
      heading = addSceneHeader(ui.reader, entry)
    } else if (entry.kind === 'choice') {
      ui.reader.append(element('p', entry.automatic ? 'play-choice automatic' : 'play-choice', `→ ${entry.label}`))
    } else if (entry.kind === 'ending') {
      readerSection(ui.reader).append(element('p', 'ending', `结局 · ${entry.label}`))
    } else {
      ui.reader.append(element('p', `prose play-${entry.type}`, entry.text))
    }
  }
  if (result.error) {
    ui.reader.append(element('p', 'play-notice', result.error))
  } else if (result.groupId) {
    const section = readerSection(ui.reader, '观众选择')
    section.append(element('p', 'current-scene', `当前场次 · ${scenes[current.sceneId].title}`))
    const list = element('div', 'option-list')
    for (const choice of result.choices.filter(({ blocked }) => !blocked)) {
      list.append(button(`${choice.label}　→`, () => updateRun(playingStory.choose(run, choice.id)), 'option-button'))
    }
    if (!list.childElementCount) list.append(element('p', 'play-notice', '当前没有可用的选项。'))
    section.append(list)
    const blocked = result.choices.filter((choice) => choice.blocked)
    if (blocked.length) {
      const details = element('details', 'disabled-list')
      const reasons = element('ul')
      for (const choice of blocked) reasons.append(element('li', '', `${choice.label} · ${choice.blocked}`))
      details.append(element('summary', '', `未出现的选项（${blocked.length}）`), reasons)
      section.append(details)
    }
  }
  const state = readerSection(ui.reader, '本次试玩状态')
  const badges = element('div', 'badges')
  for (const [id, label] of Object.entries(flags)) {
    badges.append(element('span', current.flags[id] ? 'badge active' : 'badge', `${label} · ${current.flags[id] ? '是' : '否'}`))
  }
  if (current.visits[current.sceneId] > 1) badges.append(element('span', 'badge active', `本场第 ${current.visits[current.sceneId]} 次进入`))
  state.append(badges)
  return heading
}

function render({ focus = false, scroll = 'top', blockId = null } = {}) {
  const oldScroll = ui.reader.scrollTop
  ui['script-tab'].setAttribute('aria-pressed', String(mode === 'script'))
  ui['play-tab'].setAttribute('aria-pressed', String(mode === 'play'))
  ui.launch.firstChild.textContent = started ? '继续试玩 ' : '开始试玩 '
  renderMap()
  ui.reader.replaceChildren()
  const heading = mode === 'script' ? renderScript() : renderPlay()
  if (focus) {
    const target = (blockId && document.getElementById(blockId))
      || ui.reader.querySelector('.inspected > summary')
      || heading
    target?.focus({ preventScroll: true })
    if (target && target !== heading) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      return
    }
  }
  ui.reader.scrollTop = scroll === 'bottom' ? ui.reader.scrollHeight : scroll === 'keep' ? oldScroll : 0
}

function inspectScene(sceneId, groupId = null, blockId = null) {
  selectedScene = sceneId
  selectedGroupId = groupId
  mode = 'script'
  render({ focus: true, blockId })
}

function updateRun(next) {
  run = next
  started = true
  selectedScene = next.current.sceneId
  selectedGroupId = null
  mode = 'play'
  render({ focus: true, scroll: 'bottom' })
  ui.status.textContent = `试玩 · ${scenes[selectedScene].title}`
  nodeButtons.get(selectedScene).scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' })
}

function startPreview() {
  playingStory = preview
  updateRun(playingStory.start())
}

function openPlay() {
  if (started) updateRun(run)
  else startPreview()
}

ui.launch.addEventListener('click', openPlay)
ui['play-tab'].addEventListener('click', openPlay)
ui['script-tab'].addEventListener('click', () => inspectScene(selectedScene))
buildMap()
render()
