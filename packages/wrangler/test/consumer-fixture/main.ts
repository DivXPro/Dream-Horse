import {
  createFilmPlayer,
  parseFilmManifest,
  type FilmEdge,
  type FilmInteractionIntent,
  type FilmInteractionResult,
  type FilmPlayer,
  type FilmPlayerSnapshot,
  type MediaTicket,
  type NodeRef,
  type VisitToken,
} from '@dreamloom/wrangler'
import {
  bindVideoVisit,
  type InteractionFrame,
  type InteractionRendererHandle,
  type MediaResolver,
  type VideoVisitBinding,
  type VideoVisitStatus,
} from '@dreamloom/wrangler/web'
import { incomingCallCanvasRenderer, type IncomingCallConfig } from './incoming-call-renderer.js'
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
let canvasCallView: InteractionRendererHandle | undefined
let canvasCallVisit: VisitToken | undefined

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
    if (activeVideo !== visit) return
    renderPlaybackControls()
    updateCanvasCallFrame(run)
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
      else updateCanvasCallFrame(run)
    },
    onChoose(edgeId, eventTicket, timeMs) {
      const result = run.dispatch({ type: 'choose', edgeId }, eventTicket, timeMs)
      if (result.accepted) render(run)
      return result
    },
    onAction(actionId, eventTicket, timeMs) {
      const result = run.dispatch({ type: 'trigger', actionId }, eventTicket, timeMs)
      if (result.accepted) render(run)
      return result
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

function actionButton(actionId: string, label: string, trigger: (actionId: string) => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'story-action'
  button.dataset.actionId = actionId
  button.append(label)
  button.addEventListener('click', () => trigger(actionId))
  return button
}

function interactionFrame(snapshot: FilmPlayerSnapshot): InteractionFrame {
  const video = activeVideo?.video
  const bounds = screen.getBoundingClientRect()
  return {
    options: snapshot.options.map(({ id, label }) => ({ edgeId: id, label })),
    actions: snapshot.actions.map(({ id, label }) => ({ actionId: id, label })),
    mediaTimeMs: snapshot.mediaTimeMs,
    paused: video?.paused ?? true,
    viewport: {
      width: bounds.width,
      height: bounds.height,
      pixelRatio: window.devicePixelRatio || 1,
    },
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  }
}

function dispatchRendererIntent(run: FilmPlayer, visit: VisitToken | undefined, intent: FilmInteractionIntent): FilmInteractionResult {
  if (run !== player) return { accepted: false, reason: 'stale-media' }
  const current = run.view()
  if (!visit || current.visitToken?.runId !== visit.runId || current.visitToken.visit !== visit.visit) {
    return { accepted: false, reason: 'stale-media' }
  }
  if (current.pendingMedia || intent.type === 'trigger') {
    return activeVideo?.binding?.dispatch(intent) ?? { accepted: false, reason: 'stale-media' }
  }
  if (run.choose(intent.edgeId, visit)) {
    render(run)
    return { accepted: true }
  }
  return { accepted: false, reason: 'choice-unavailable' }
}

function disposeCanvasCallView() {
  canvasCallView?.dispose()
  canvasCallView = undefined
  canvasCallVisit = undefined
}

function mountCanvasCallView(run: FilmPlayer, visit: VisitToken) {
  const config: IncomingCallConfig = {
    callerName: '林遥',
    avatarText: '遥',
    leftEdgeId: 'decline-call',
    rightEdgeId: 'answer-call',
  }
  canvasCallVisit = visit
  canvasCallView = incomingCallCanvasRenderer.mount({
    container: options,
    config,
    dispatch: (intent) => dispatchRendererIntent(run, visit, intent),
  })
}

function updateCanvasCallFrame(run: FilmPlayer) {
  if (run === player && canvasCallView) canvasCallView.update(interactionFrame(run.view()))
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
    : snapshot.actions.length ? '可交互'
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
  options.hidden = (snapshot.options.length === 0 && snapshot.actions.length === 0) || status === 'failed'
  options.classList.toggle('incoming-call', incomingCall)
  options.setAttribute('aria-label', incomingCall ? '来电选项' : snapshot.actions.length ? '片中动作' : '剧情选项')
  const showCanvasCall = incomingCall && usesCanvasCall && snapshot.options.length > 0 && status !== 'failed'
  options.classList.toggle('canvas-renderer', showCanvasCall)
  if (showCanvasCall && visitToken) {
    if (!canvasCallView || canvasCallVisit?.runId !== visitToken.runId || canvasCallVisit.visit !== visitToken.visit) {
      disposeCanvasCallView()
      mountCanvasCallView(run, visitToken)
    }
    updateCanvasCallFrame(run)
  } else {
    disposeCanvasCallView()
    const dispatch = (intent: FilmInteractionIntent) => dispatchRendererIntent(run, visitToken, intent)
    const buttons = snapshot.options.map((edge) => choiceButton(edge, incomingCall, (edgeId) => dispatch({ type: 'choose', edgeId })))
    const actionButtons = snapshot.actions.map(({ id, label }) => actionButton(id, label, (actionId) => dispatch({ type: 'trigger', actionId })))
    if (incomingCall && buttons.length) {
      const card = callTemplate.content.cloneNode(true) as DocumentFragment
      card.querySelector('.call-actions')!.append(...buttons)
      options.replaceChildren(card)
    } else {
      options.replaceChildren(...buttons, ...actionButtons)
    }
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
