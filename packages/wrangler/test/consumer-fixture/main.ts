import {
  createFilmPlayer,
  parseFilmManifest,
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
const clips = new Map([
  ['lobby-clip', '/media/intro.webm'],
  ['hallway-clip', '/media/hall.webm'],
])

const simulateFailure = document.querySelector<HTMLInputElement>('#simulate-media-failure')!
simulateFailure.checked = new URLSearchParams(location.search).get('failMediaOnce') === '1'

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
const playerPanel = document.querySelector<HTMLElement>('.player')!
const playbackControls = document.querySelector<HTMLElement>('.playback-controls')!
const media = document.getElementById('media')!
const screenMessage = document.getElementById('screen-message')!
const screenHint = document.getElementById('screen-hint')!
const play = document.getElementById('play')!
const retry = document.getElementById('retry')!
const diagnostic = document.getElementById('diagnostic')!
const selection = document.getElementById('selection')!
const options = document.getElementById('story-options')!
const togglePlayback = document.querySelector<HTMLButtonElement>('#toggle-playback')!
const currentTime = document.getElementById('current-time')!
const duration = document.getElementById('duration')!
const ending = document.getElementById('ending')!
const trail = document.getElementById('trail')!
const startNode = document.querySelector<HTMLSelectElement>('#start-node')!
const startNodes = manifest.flows.flatMap((flow) => flow.nodes.map((node) => ({
  label: `${flow.name} / ${node.name}`,
  ref: { flowId: flow.id, nodeId: node.id },
})))

for (const { label } of startNodes) startNode.add(new Option(label))

type VideoTicket = MediaTicket & { mediaRef: string }
type VideoVisit = {
  ticket: VideoTicket
  status: VideoVisitStatus
  paused: boolean
  binding?: VideoVisitBinding
}

let player: FilmPlayer | undefined
let activeVideo: VideoVisit | undefined
let hideControlsTimer: ReturnType<typeof setTimeout> | undefined

function setControlsVisible(visible: boolean) {
  window.clearTimeout(hideControlsTimer)
  if (visible) {
    playbackControls.hidden = false
    playerPanel.removeAttribute('data-controls-idle')
    return
  }
  playbackControls.hidden = true
  playerPanel.dataset.controlsIdle = ''
}

function scheduleControlsHide() {
  setControlsVisible(true)
  window.clearTimeout(hideControlsTimer)
  if (!activeVideo || activeVideo.paused) return
  hideControlsTimer = setTimeout(() => setControlsVisible(false), 2200)
}

function togglePlaybackPaused() {
  const video = media.querySelector('video')
  if (!video) return
  if (video.paused) void activeVideo?.binding?.play()
  else video.pause()
  scheduleControlsHide()
}

playerPanel.addEventListener('pointermove', scheduleControlsHide)
playerPanel.addEventListener('pointerdown', scheduleControlsHide)
playerPanel.addEventListener('focusin', scheduleControlsHide)
playerPanel.addEventListener('pointerleave', () => {
  if (activeVideo && !activeVideo.paused) setControlsVisible(false)
})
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
  video.width = 640
  video.height = 360
  video.dataset.testid = 'visit-video'
  media.append(video)

  const visit: VideoVisit = { ticket, status: 'resolving', paused: false }
  activeVideo = visit
  currentTime.textContent = '0:00'
  duration.textContent = '0:00'
  video.addEventListener('loadedmetadata', () => {
    if (activeVideo === visit) render(run)
  })
  video.addEventListener('pause', () => {
    if (activeVideo !== visit) return
    visit.paused = true
    render(run)
    setControlsVisible(true)
  })
  video.addEventListener('play', () => {
    if (activeVideo !== visit) return
    visit.paused = false
    render(run)
  })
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
  currentNode.textContent = snapshot.current?.nodeId ?? '—'
  hasKey.textContent = String(snapshot.globalValues.hasKey)
  screenMessage.hidden = Boolean(activeVideo)
  screenHint.hidden = snapshot.ending !== undefined
  screenHint.textContent = snapshot.current ? '当前节点没有视频' : '等待起播'
  ending.textContent = snapshot.ending ?? ''
  ending.hidden = snapshot.ending === undefined
  selection.textContent = snapshot.pendingChoice ? `已选择 · ${snapshot.pendingChoice.label}` : ''
  selection.hidden = !snapshot.pendingChoice
  play.hidden = status !== 'blocked'
  retry.hidden = status !== 'failed'
  const video = media.querySelector('video')
  const playbackAvailable = Boolean(activeVideo && video && status && !['resolving', 'ready', 'failed', 'ended'].includes(status))
  togglePlayback.disabled = !playbackAvailable
  togglePlayback.textContent = activeVideo?.paused ? '继续播放' : '暂停'
  duration.textContent = video ? formatTime(video.duration * 1000) : '0:00'
  if (video) currentTime.textContent = formatTime(video.currentTime * 1000)
  const message = snapshot.diagnostic?.code ?? (status === 'failed' ? '视频加载失败' : '')
  diagnostic.textContent = message
  diagnostic.hidden = message === ''
  options.hidden = snapshot.options.length === 0
  options.replaceChildren(...snapshot.options.map((edge) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = edge.label
    button.addEventListener('click', () => {
      if (run !== player) return
      if (pendingMedia) activeVideo?.binding?.choose(edge.id)
      else if (visitToken && run.choose(edge.id, visitToken)) render(run)
    })
    return button
  }))
  trail.replaceChildren(...snapshot.trail.map(({ ref }) => {
    const entry = document.createElement('li')
    entry.textContent = `${ref.flowId}:${ref.nodeId}`
    return entry
  }))
}

function start(startAt?: NodeRef) {
  player = createFilmPlayer(manifest, startAt ? { startAt } : undefined)
  render(player)
}

document.getElementById('start')!.addEventListener('click', () => start())
document.getElementById('start-at-node')!.addEventListener('click', () => {
  const selected = startNodes[startNode.selectedIndex]
  if (selected) start(selected.ref)
})
play.addEventListener('click', () => {
  void activeVideo?.binding?.play()
})
retry.addEventListener('click', () => {
  if (player && activeVideo?.status === 'failed') {
    mountVideo(player, activeVideo.ticket)
  }
})
togglePlayback.addEventListener('click', () => {
  togglePlaybackPaused()
})
