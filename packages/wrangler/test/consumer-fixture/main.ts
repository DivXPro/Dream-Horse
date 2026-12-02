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

let failNextResolution = new URLSearchParams(location.search).get('failMediaOnce') === '1'
const resolveMedia: MediaResolver = async (ref, { signal }) => {
  signal.throwIfAborted()
  if (failNextResolution) {
    failNextResolution = false
    throw new Error('Fixture resolver failed on its first call')
  }
  const url = clips.get(ref)
  if (!url) throw new Error(`Unknown media ref ${ref}`)
  return url
}

const currentNode = document.getElementById('current-node')!
const media = document.getElementById('media')!
const play = document.getElementById('play')!
const retry = document.getElementById('retry')!
const diagnostic = document.getElementById('diagnostic')!
const selection = document.getElementById('selection')!
const options = document.getElementById('options')!
const ending = document.getElementById('ending')!
const trail = document.getElementById('trail')!

type VideoTicket = MediaTicket & { mediaRef: string }
type VideoVisit = {
  ticket: VideoTicket
  status: VideoVisitStatus
  binding?: VideoVisitBinding
}

let player: FilmPlayer | undefined
let activeVideo: VideoVisit | undefined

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
  video.controls = true
  video.width = 320
  video.height = 180
  video.dataset.testid = 'visit-video'
  media.append(video)

  const visit: VideoVisit = { ticket, status: 'resolving' }
  activeVideo = visit
  visit.binding = bindVideoVisit(video, {
    ticket,
    resolveMedia,
    onTime(eventTicket, timeMs) {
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
  currentNode.textContent = snapshot.current?.nodeId ?? ''
  ending.textContent = snapshot.ending ?? ''
  selection.textContent = snapshot.pendingChoice ? `已选择 · ${snapshot.pendingChoice.label}` : ''
  play.hidden = status !== 'blocked'
  retry.hidden = status !== 'failed'
  const message = snapshot.diagnostic?.code ?? (status === 'failed' ? '视频加载失败' : '')
  diagnostic.textContent = message
  diagnostic.hidden = message === ''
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
document.getElementById('start-at-hall')!.addEventListener('click', () => {
  start({ flowId: 'building', nodeId: 'hall' })
})
play.addEventListener('click', () => {
  void activeVideo?.binding?.play()
})
retry.addEventListener('click', () => {
  if (player && activeVideo?.status === 'failed') {
    mountVideo(player, activeVideo.ticket)
  }
})
