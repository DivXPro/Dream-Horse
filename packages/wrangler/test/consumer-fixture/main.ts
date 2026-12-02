import {
  createFilmPlayer,
  parseFilmManifest,
  type FilmEdge,
  type FilmPlayer,
  type MediaTicket,
  type NodeRef,
} from '@dreamloom/wrangler'
import {
  bindVideoVisit,
  type MediaResolver,
  type VideoVisitBinding,
  type VideoVisitStatus,
} from '@dreamloom/wrangler/web'
import manifestData from './manifest.json'

const manifest = parseFilmManifest(manifestData)
const params = new URLSearchParams(location.search)
const isCallSample = params.get('station') !== 'corridor'
const callRenderer = params.get('callRenderer') === 'html' ? 'html' : 'canvas'
const usesCanvasCall = isCallSample && callRenderer === 'canvas'
const entry = isCallSample ? manifest.entry : { flowId: 'lobby', nodeId: 'intro' }
const clips = new Map([
  ['call-clip', '/media/call.webm'],
  ['lobby-clip', '/media/intro.webm'],
  ['hallway-clip', '/media/hall.webm'],
])
const simulateFailure = document.querySelector<HTMLInputElement>('#simulate-media-failure')!
simulateFailure.checked = params.get('failMediaOnce') === '1'

const resolveMedia: MediaResolver = async (ref, { signal }) => {
  signal.throwIfAborted()
  if (simulateFailure.checked) {
    simulateFailure.checked = false
    throw new Error('Fixture resolver failed on its first call')
  }
  const url = clips.get(ref)
  if (!url) throw new Error(`Unknown media ref ${ref}`)
  return url
}

const currentNode = document.getElementById('current-node')!
const hasKey = document.getElementById('has-key')!
const callStatus = document.getElementById('call-status')!
const playerPanel = document.querySelector<HTMLElement>('.player')!
const screen = document.querySelector<HTMLElement>('.screen')!
const media = document.getElementById('media')!
const screenMessage = document.getElementById('screen-message')!
const screenHint = document.getElementById('screen-hint')!
const retry = document.getElementById('retry')!
const diagnostic = document.getElementById('diagnostic')!
const selection = document.getElementById('selection')!
const options = document.getElementById('story-options')!
const callTemplate = document.querySelector<HTMLTemplateElement>('#incoming-call-template')!
const togglePlayback = document.querySelector<HTMLButtonElement>('#toggle-playback')!
const currentTime = document.getElementById('current-time')!
const duration = document.getElementById('duration')!
const ending = document.getElementById('ending')!
const trail = document.getElementById('trail')!
const startNode = document.querySelector<HTMLSelectElement>('#start-node')!
const rendererSwitch = document.getElementById('renderer-switch')!
const startNodes = manifest.flows
  .filter(({ id }) => (id === 'call') === isCallSample)
  .flatMap((flow) => flow.nodes.map((node) => ({
    label: `${flow.name} / ${node.name}`,
    ref: { flowId: flow.id, nodeId: node.id },
  })))

for (const { label } of startNodes) startNode.add(new Option(label))

screen.dataset.presentation = isCallSample ? 'call' : 'corridor'
screen.dataset.callRenderer = callRenderer
hasKey.closest('div')!.hidden = isCallSample
callStatus.closest('div')!.hidden = !isCallSample
rendererSwitch.hidden = !isCallSample
if (isCallSample) {
  rendererSwitch.querySelector(`[data-renderer="${callRenderer}"]`)?.setAttribute('aria-current', 'page')
} else {
  document.querySelector('.film-tabs a[aria-current]')!.removeAttribute('aria-current')
  document.querySelector('.film-tabs a[href="?station=corridor"]')!.setAttribute('aria-current', 'page')
  document.getElementById('film-caption')!.textContent = '大厅在 0.5–3.5 秒开放选择，片尾结算。'
  document.title = 'Wrangler 播放试验台 · 走廊'
}

type VideoTicket = MediaTicket & { mediaRef: string }
type VideoVisit = {
  ticket: VideoTicket
  video: HTMLVideoElement
  status: VideoVisitStatus
  binding?: VideoVisitBinding
}

let player: FilmPlayer | undefined
let activeVideo: VideoVisit | undefined
let canvasCallView: CanvasCallView | undefined
let canvasCallKey = ''

type CanvasCallView = {
  player: FilmPlayer
  root: HTMLElement
  canvas: HTMLCanvasElement
  resizeObserver: ResizeObserver
  frame: number
  startedAt: number
}

function togglePlaybackPaused() {
  if (togglePlayback.disabled || !activeVideo) return
  const { video, binding } = activeVideo
  if (video.paused) void binding?.play()
  else video.pause()
}

playerPanel.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || (event.target as HTMLElement).closest('button, select, input')) return
  event.preventDefault()
  togglePlaybackPaused()
})

function disposeVideo() {
  const previous = activeVideo
  activeVideo = undefined
  previous?.binding?.dispose()
  media.replaceChildren()
}

function mountVideo(run: FilmPlayer, ticket: VideoTicket) {
  disposeVideo()
  const video = document.createElement('video')
  video.playsInline = true
  video.defaultMuted = true
  video.muted = true
  video.controls = false
  video.tabIndex = -1
  if (ticket.mediaRef === 'call-clip') video.poster = '/call-still.jpg'
  video.width = 1280
  video.height = 720
  video.dataset.testid = 'visit-video'
  media.append(video)

  const visit: VideoVisit = { ticket, video, status: 'resolving' }
  activeVideo = visit
  const syncVisitControls = () => {
    if (activeVideo === visit) renderPlaybackControls()
  }
  video.addEventListener('loadedmetadata', syncVisitControls)
  video.addEventListener('pause', syncVisitControls)
  video.addEventListener('play', syncVisitControls)
  visit.binding = bindVideoVisit(video, {
    ticket,
    resolveMedia,
    onTime(eventTicket, timeMs) {
      currentTime.textContent = formatTime(timeMs)
      if (run.updateMediaTime(eventTicket, timeMs)) render(run)
    },
    onChoose(edgeId, eventTicket, timeMs) {
      const changed = run.chooseMedia(edgeId, eventTicket, timeMs)
      if (changed) render(run)
      return changed
    },
    onEnded(eventTicket) {
      if (run.completeMedia(eventTicket)) render(run)
    },
    onStatus(status) {
      if (activeVideo !== visit) return
      visit.status = status
      render(run)
    },
  })
}

function formatTime(timeMs: number) {
  if (!Number.isFinite(timeMs)) return '0:00'
  const totalSeconds = Math.max(0, Math.floor(timeMs / 1000))
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`
}

function renderPlaybackControls() {
  const video = activeVideo?.video
  const status = activeVideo?.status
  togglePlayback.disabled = status !== 'ready' && status !== 'playing' && status !== 'blocked'
  togglePlayback.textContent = video?.paused ? '继续播放' : '暂停'
  currentTime.textContent = video ? formatTime(video.currentTime * 1000) : '0:00'
  duration.textContent = video ? formatTime(video.duration * 1000) : '0:00'
  retry.hidden = status !== 'failed'
}

function choiceButton(edge: FilmEdge, incomingCall: boolean, choose: (edgeId: string) => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.dataset.edgeId = edge.id
  if (incomingCall) {
    button.className = edge.id === 'answer-call' ? 'call-action answer' : 'call-action decline'
    const icon = document.createElement('span')
    icon.className = 'call-action-icon'
    icon.setAttribute('aria-hidden', 'true')
    icon.textContent = '☎︎'
    button.append(icon)
  }
  button.append(edge.label)
  button.addEventListener('click', () => choose(edge.id))
  return button
}

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2)
  context.beginPath()
  context.moveTo(x + r, y)
  context.arcTo(x + width, y, x + width, y + height, r)
  context.arcTo(x + width, y + height, x, y + height, r)
  context.arcTo(x, y + height, x, y, r)
  context.arcTo(x, y, x + width, y, r)
  context.closePath()
}

function drawPhoneIcon(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  declined: boolean,
) {
  context.save()
  context.translate(x, y)
  if (declined) context.rotate(Math.PI * 0.78)
  context.lineCap = 'round'
  context.lineWidth = 2.6
  context.beginPath()
  context.moveTo(-7, -6)
  context.bezierCurveTo(-9, -2, -4, 4, 0, 6)
  context.bezierCurveTo(4, 8, 8, 5, 8, 2)
  context.lineTo(5, 1)
  context.bezierCurveTo(3, 0, 2, -2, 2, -4)
  context.lineTo(5, -6)
  context.bezierCurveTo(4, -8, 1, -8, -1, -7)
  context.closePath()
  context.fillStyle = '#f2faf7'
  context.fill()
  context.restore()
}

function drawIncomingCallCanvas(
  canvas: HTMLCanvasElement,
  elapsedMs: number,
  reduceMotion: boolean,
) {
  const context = canvas.getContext('2d')
  if (!context) return

  const width = 368
  const height = 172
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)

  const pulse = reduceMotion ? 0 : (elapsedMs % 2200) / 2200
  const glow = reduceMotion ? 0.55 : 0.55 + Math.sin(elapsedMs / 520) * 0.08

  context.save()
  context.shadowColor = 'rgb(0 0 0 / .5)'
  context.shadowBlur = 26
  context.shadowOffsetY = 12
  const panel = context.createLinearGradient(0, 0, width, height)
  panel.addColorStop(0, 'rgb(17 40 41 / .94)')
  panel.addColorStop(0.55, 'rgb(10 27 29 / .92)')
  panel.addColorStop(1, 'rgb(8 21 24 / .94)')
  roundedRect(context, 1, 1, width - 2, height - 2, 25)
  context.fillStyle = panel
  context.fill()
  context.restore()

  roundedRect(context, 1, 1, width - 2, height - 2, 25)
  const border = context.createLinearGradient(0, 0, width, height)
  border.addColorStop(0, 'rgb(218 255 246 / .34)')
  border.addColorStop(0.52, 'rgb(139 211 197 / .15)')
  border.addColorStop(1, 'rgb(218 255 246 / .08)')
  context.strokeStyle = border
  context.lineWidth = 1
  context.stroke()

  const sheen = context.createRadialGradient(56, 4, 0, 56, 4, 220)
  sheen.addColorStop(0, 'rgb(174 255 238 / .11)')
  sheen.addColorStop(1, 'rgb(174 255 238 / 0)')
  roundedRect(context, 1, 1, width - 2, height - 2, 25)
  context.fillStyle = sheen
  context.fill()

  context.save()
  context.strokeStyle = `rgb(137 255 219 / ${(1 - pulse) * 0.2})`
  context.lineWidth = 1.2
  context.beginPath()
  context.arc(45, 45, 28 + pulse * 16, 0, Math.PI * 2)
  context.stroke()
  context.restore()

  const avatar = context.createLinearGradient(24, 22, 67, 69)
  avatar.addColorStop(0, 'rgb(62 117 108)')
  avatar.addColorStop(1, 'rgb(27 68 65)')
  context.beginPath()
  context.arc(45, 45, 24, 0, Math.PI * 2)
  context.fillStyle = avatar
  context.fill()
  context.strokeStyle = 'rgb(218 255 246 / .26)'
  context.lineWidth = 1
  context.stroke()
  context.fillStyle = '#e0fff6'
  context.font = '600 18px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText('遥', 45, 46)

  context.globalAlpha = glow
  context.fillStyle = '#8fe8cb'
  context.beginPath()
  context.arc(85, 30, 2.5, 0, Math.PI * 2)
  context.fill()
  context.globalAlpha = 1
  context.textAlign = 'left'
  context.textBaseline = 'middle'
  context.fillStyle = '#a9d9ca'
  context.font = '500 11px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  context.fillText('来 电', 94, 30)
  context.fillStyle = '#eefbf7'
  context.font = '600 24px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  context.fillText('林遥', 83, 56)

  function drawAction(
    context: CanvasRenderingContext2D,
    x: number,
    label: string,
    kind: 'answer' | 'decline',
  ) {
    const y = 106
    const actionWidth = 155
    const actionHeight = 48
    context.save()
    context.shadowColor = kind === 'answer' ? 'rgb(52 133 84 / .28)' : 'rgb(0 0 0 / .32)'
    context.shadowBlur = 18
    context.shadowOffsetY = 6
    roundedRect(context, x, y, actionWidth, actionHeight, 24)
    const fill = context.createLinearGradient(x, y, x, y + actionHeight)
    if (kind === 'answer') {
      fill.addColorStop(0, 'rgb(54 108 72 / .98)')
      fill.addColorStop(1, 'rgb(36 78 53 / .98)')
    } else {
      fill.addColorStop(0, 'rgb(103 58 66 / .98)')
      fill.addColorStop(1, 'rgb(78 40 48 / .98)')
    }
    context.fillStyle = fill
    context.fill()
    context.restore()

    roundedRect(context, x, y, actionWidth, actionHeight, 24)
    context.strokeStyle = kind === 'answer' ? 'rgb(121 183 134 / .67)' : 'rgb(176 105 114 / .6)'
    context.lineWidth = 1
    context.stroke()

    roundedRect(context, x + 1, y + 1, actionWidth - 2, 17, 15)
    context.fillStyle = 'rgb(255 255 255 / .045)'
    context.fill()

    drawPhoneIcon(context, x + 36, y + 24, kind === 'decline')
    context.fillStyle = '#f3fbf8'
    context.font = '600 14px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(label, x + 87, y + 24)
  }

  drawAction(context, 22, '拒接', 'decline')
  drawAction(context, 191, '接听', 'answer')
}

function disposeCanvasCallView() {
  const view = canvasCallView
  canvasCallView = undefined
  canvasCallKey = ''
  if (!view) return
  cancelAnimationFrame(view.frame)
  view.resizeObserver.disconnect()
  view.root.remove()
}

function mountCanvasCallView(run: FilmPlayer, buttons: HTMLButtonElement[]) {
  const root = document.createElement('div')
  root.className = 'canvas-call-card'
  root.dataset.testid = 'call-canvas-card'

  const canvas = document.createElement('canvas')
  canvas.className = 'call-canvas'
  canvas.dataset.testid = 'call-canvas'
  canvas.setAttribute('aria-hidden', 'true')

  const heading = document.createElement('h2')
  heading.className = 'sr-only'
  heading.textContent = '林遥'

  const actions = document.createElement('div')
  actions.className = 'canvas-call-actions'
  actions.append(...buttons)

  root.append(canvas, heading, actions)
  options.replaceChildren(root)

  const view = {
    player: run,
    root,
    canvas,
    resizeObserver: new ResizeObserver(() => resizeCanvas()),
    frame: 0,
    startedAt: performance.now(),
  }
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')

  function resizeCanvas() {
    const bounds = canvas.getBoundingClientRect()
    const scale = Math.min(window.devicePixelRatio || 1, 2.5)
    const nextWidth = Math.max(1, Math.round(bounds.width * scale))
    const nextHeight = Math.max(1, Math.round(bounds.height * scale))
    if (canvas.width !== nextWidth) canvas.width = nextWidth
    if (canvas.height !== nextHeight) canvas.height = nextHeight
    drawIncomingCallCanvas(canvas, performance.now() - view.startedAt, motionQuery.matches)
  }

  function paint(now: number) {
    if (canvasCallView !== view) return
    drawIncomingCallCanvas(canvas, now - view.startedAt, motionQuery.matches)
    if (!motionQuery.matches) view.frame = requestAnimationFrame(paint)
  }

  view.resizeObserver.observe(canvas)
  view.frame = requestAnimationFrame(paint)
  return view
}

function render(run: FilmPlayer) {
  if (run !== player) return
  const snapshot = run.view()
  const { pendingMedia, visitToken } = snapshot
  if (activeVideo && (
    activeVideo.ticket.runId !== visitToken?.runId || activeVideo.ticket.visit !== visitToken?.visit
  )) {
    disposeVideo()
  }
  if (!activeVideo && pendingMedia?.mediaRef) {
    mountVideo(run, { ...pendingMedia, mediaRef: pendingMedia.mediaRef })
  }

  const status = activeVideo?.status
  const incomingCall = snapshot.current?.flowId === 'call' && snapshot.current.nodeId === 'incoming'
  currentNode.textContent = snapshot.current?.nodeId ?? '—'
  hasKey.textContent = String(snapshot.globalValues.hasKey)
  callStatus.textContent = snapshot.pendingChoice ? '等待片尾'
    : snapshot.ending ? '已结束'
    : snapshot.options.length ? '来电中' : '—'
  screenMessage.hidden = Boolean(activeVideo)
  screenHint.hidden = snapshot.ending !== undefined
  screenHint.textContent = snapshot.current ? '当前节点没有视频' : '等待起播'
  ending.textContent = snapshot.ending ?? ''
  ending.hidden = snapshot.ending === undefined
  selection.textContent = snapshot.pendingChoice
    ? `${incomingCall ? '已选择' : '已选择 · '}${snapshot.pendingChoice.label}` : ''
  selection.hidden = !snapshot.pendingChoice
  renderPlaybackControls()
  const message = snapshot.diagnostic?.code ?? (status === 'failed' ? '视频加载失败' : '')
  diagnostic.textContent = message
  diagnostic.hidden = message === ''
  options.hidden = snapshot.options.length === 0 || status === 'failed'
  options.classList.toggle('incoming-call', incomingCall)
  options.setAttribute('aria-label', incomingCall ? '来电选项' : '剧情选项')
  const buttons = snapshot.options.map((edge) => choiceButton(edge, incomingCall, (edgeId) => {
    if (run !== player) return
    const current = run.view()
    if (current.pendingMedia) activeVideo?.binding?.choose(edgeId)
    else if (current.visitToken && run.choose(edgeId, current.visitToken)) render(run)
  }))
  const showCanvasCall = incomingCall && usesCanvasCall && buttons.length > 0 && status !== 'failed'
  options.classList.toggle('canvas-renderer', showCanvasCall)
  if (showCanvasCall) {
    const nextKey = `${snapshot.current?.flowId}:${snapshot.current?.nodeId}:${snapshot.options.map(({ id }) => id).join(',')}`
    if (!canvasCallView || canvasCallView.player !== run || canvasCallKey !== nextKey) {
      disposeCanvasCallView()
      canvasCallKey = nextKey
      canvasCallView = mountCanvasCallView(run, buttons.length === 2 ? [buttons[1], buttons[0]] : buttons)
    }
  } else if (incomingCall && buttons.length) {
    disposeCanvasCallView()
    const card = callTemplate.content.cloneNode(true) as DocumentFragment
    card.querySelector('.call-actions')!.append(...buttons)
    options.replaceChildren(card)
  } else {
    disposeCanvasCallView()
    options.replaceChildren(...buttons)
  }
  trail.replaceChildren(...snapshot.trail.map(({ ref }) => {
    const entry = document.createElement('li')
    entry.textContent = `${ref.flowId}:${ref.nodeId}`
    return entry
  }))
}

function start(startAt?: NodeRef) {
  disposeCanvasCallView()
  player = createFilmPlayer(manifest, startAt ? { startAt } : undefined)
  render(player)
}

document.getElementById('start')!.addEventListener('click', () => start(entry))
document.getElementById('start-at-node')!.addEventListener('click', () => {
  const selected = startNodes[startNode.selectedIndex]
  if (selected) start(selected.ref)
})
retry.addEventListener('click', () => {
  if (player && activeVideo?.status === 'failed') {
    mountVideo(player, activeVideo.ticket)
  }
})
togglePlayback.addEventListener('click', togglePlaybackPaused)
