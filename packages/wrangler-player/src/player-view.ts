import { createFilmPlayer } from '@dreamloom/wrangler'
import type {
  FilmDiagnostic, FilmInteractionIntent, FilmInteractionResult, FilmManifestV1, FilmPlayer,
  FilmPlayerSnapshot, MediaTicket, NodeRef, VisitToken,
} from '@dreamloom/wrangler'
import { bindVideoVisit } from '@dreamloom/wrangler/web'
import type { MediaResolver, VideoVisitBinding, VideoVisitStatus } from '@dreamloom/wrangler/web'
import type { WranglerRendererPlugin } from '@dreamloom/wrangler-plugin-sdk'
import { mountDefaultControls } from './controls.js'
import type { PluginCatalog } from './plugin-catalog.js'
import { createPluginHost, type PluginIssue } from './plugin-host.js'
import { createStage } from './stage.js'

export type FilmPlayerLabels = {
  start: string
  play: string
  pause: string
  retry: string
  controls: string
  choices: string
  postClipChoices?: string
  actions: string
  unnamedChoice: (index: number) => string
  selectedChoice: (label: string) => string
  mediaFailed: string
  autoplayBlocked: string
  emptyStage: string
  diagnostic: (code: FilmDiagnostic['code']) => string
}

export type FilmPlayerViewOptions = {
  container: HTMLElement
  manifest: FilmManifestV1
  resolveMedia: MediaResolver
  startAt?: NodeRef
  muted?: boolean
  fit?: 'contain' | 'cover'
  pluginCatalog?: PluginCatalog
  trustedPluginOrigins?: readonly string[]
  renderers?: Readonly<Record<string, WranglerRendererPlugin>>
  mountControls?: (context: FilmPlayerControlsContext) => () => void
  postClipChoices?: 'stage' | 'external'
  labels?: Partial<FilmPlayerLabels>
}

export type FilmPlayerViewState = {
  film: FilmPlayerSnapshot | undefined
  mediaStatus: VideoVisitStatus | 'idle'
  paused: boolean
  mediaTimeMs: number
  durationMs: number | undefined
  pluginIssue: PluginIssue | undefined
}

export type FilmPlayerView = {
  start(startAt?: NodeRef): void
  restart(): void
  play(): Promise<void>
  pause(): void
  retry(): void
  choose(edgeId: string, visit: VisitToken): boolean
  snapshot(): FilmPlayerViewState
  subscribe(listener: (state: FilmPlayerViewState) => void): () => void
  dispose(): void
}

export type FilmPlayerControlsContext = {
  container: HTMLElement
  player: Pick<FilmPlayerView, 'start' | 'restart' | 'play' | 'pause' | 'retry' | 'snapshot' | 'subscribe'>
}

type ActiveMedia = {
  ticket: MediaTicket & { mediaRef: string }
  video: HTMLVideoElement
  status: VideoVisitStatus
  listeners: AbortController
  binding?: VideoVisitBinding
}

const diagnosticText: Record<FilmDiagnostic['code'], string> = {
  missingEntry: 'Set a valid entry node.',
  missingTarget: 'The connection leads to a missing node.',
  noAvailableExit: 'This node has no available exits.',
  automaticStepLimit: 'The automatic step limit was reached.',
  missingMediaAsset: 'This node has no video attached.',
}

const defaultLabels: FilmPlayerLabels = {
  start: 'Start playing',
  play: 'Play video',
  pause: 'Pause',
  retry: 'Retry playback',
  controls: 'Video controls',
  choices: 'In-video choices',
  postClipChoices: 'Available choices',
  actions: 'In-video actions',
  unnamedChoice: (index) => `Option ${index}`,
  selectedChoice: (label) => label ? `Selected · ${label}` : 'Selected',
  mediaFailed: 'This video could not be played.',
  autoplayBlocked: 'Autoplay was blocked.',
  emptyStage: 'Ready to start',
  diagnostic: (code) => diagnosticText[code],
}

function sameVisit(left: VisitToken | undefined, right: VisitToken | undefined) {
  return left?.runId === right?.runId && left?.visit === right?.visit
}

export function createFilmPlayerView({
  container, manifest, resolveMedia, startAt: initialStart, muted = false, fit = 'contain',
  pluginCatalog, trustedPluginOrigins, renderers, mountControls, postClipChoices = 'stage', labels: overrides,
}: FilmPlayerViewOptions): FilmPlayerView {
  const document = container.ownerDocument
  const browser = document.defaultView
  if (!browser) throw new Error('Wrangler requires a container in a browser document.')
  const window: Window = browser
  const labels = { ...defaultLabels, ...overrides }
  const root = document.createElement('div')
  const controls = document.createElement('div')
  const stage = createStage(document, labels, fit)
  root.className = 'wrangler-player'
  controls.className = 'wrangler-controls'
  controls.setAttribute('role', 'group')
  controls.setAttribute('aria-label', labels.controls)
  root.append(stage.root, controls)
  container.append(root)

  let run: FilmPlayer | undefined
  let film: FilmPlayerSnapshot | undefined
  let visit: VisitToken | undefined
  let active: ActiveMedia | undefined
  let currentStart = initialStart
  let disposed = false
  let animationFrame: number | undefined
  const subscribers = new Set<(state: FilmPlayerViewState) => void>()
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  const pluginHost = createPluginHost({
    window,
    ...(pluginCatalog && { catalog: pluginCatalog }),
    ...(trustedPluginOrigins && { trustedOrigins: trustedPluginOrigins }),
    ...(renderers && { renderers }),
    onChange: () => show(),
  })

  function currentNode() {
    const ref = film?.current
    return ref && manifest.flows.find(({ id }) => id === ref.flowId)?.nodes.find(({ id }) => id === ref.nodeId)
  }

  function snapshot(): FilmPlayerViewState {
    const duration = active?.video.duration
    return {
      film,
      mediaStatus: active?.status ?? 'idle',
      paused: active?.video.paused ?? true,
      mediaTimeMs: active ? active.video.currentTime * 1000 : film?.mediaTimeMs ?? 0,
      durationMs: duration !== undefined && Number.isFinite(duration) ? duration * 1000 : undefined,
      pluginIssue: pluginHost.issue(),
    }
  }

  function notify() {
    const state = snapshot()
    for (const listener of subscribers) listener(state)
  }

  function makeDispatch(token: VisitToken | undefined) {
    return (intent: FilmInteractionIntent): FilmInteractionResult => {
      if (disposed || !token || !sameVisit(film?.visitToken, token)) return { accepted: false, reason: 'stale-media' }
      if (film?.pendingMedia) return active?.binding?.dispatch(intent) ?? { accepted: false, reason: 'stale-media' }
      if (intent.type === 'trigger') return { accepted: false, reason: 'action-unavailable' }
      return choose(intent.edgeId, token) ? { accepted: true } : { accepted: false, reason: 'choice-unavailable' }
    }
  }

  function draw(state: FilmPlayerViewState, allowInteraction: boolean) {
    const visible = allowInteraction && Boolean(film?.options.length || film?.actions.length)
    const frame = stage.frame(state, active?.video, allowInteraction, motion?.matches ?? false)
    const hasPlugin = pluginHost.update(frame) && visible
    const animate = hasPlugin && !state.paused && !frame.reducedMotion && !document.hidden
    if (animate && animationFrame === undefined) {
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = undefined
        if (!disposed && !draw(snapshot(), true)) show()
      })
    } else if (!animate) stopDrawing()
    return hasPlugin
  }

  function stopDrawing() {
    if (animationFrame === undefined) return
    window.cancelAnimationFrame(animationFrame)
    animationFrame = undefined
  }

  function show(emit = true) {
    if (disposed) return
    const state = snapshot()
    const node = currentNode()
    const postClip = !film?.pendingMedia
    const interactiveMedia = !postClip && (state.mediaStatus === 'ready' || state.mediaStatus === 'playing')
    const hasPlugin = draw(state, interactiveMedia)
    stage.present(state, node, hasPlugin, interactiveMedia || (postClip && postClipChoices === 'stage'),
      postClip, makeDispatch(film?.visitToken), postClipChoices === 'external')
    if (emit || state.pluginIssue !== pluginHost.issue()) notify()
  }

  function disposeMedia() {
    const previous = active
    active = undefined
    stopDrawing()
    previous?.listeners.abort()
    previous?.binding?.dispose()
    previous?.video.removeAttribute('src')
    stage.media.replaceChildren()
  }

  function mountMedia(ticket: ActiveMedia['ticket']) {
    disposeMedia()
    const video = stage.createVideo(currentNode()?.name ?? 'Video', muted)
    const media: ActiveMedia = { ticket, video, status: 'resolving', listeners: new AbortController() }
    active = media
    const { signal } = media.listeners
    const onPlaybackState = () => { if (active === media) show() }
    for (const type of ['play', 'pause', 'durationchange']) video.addEventListener(type, onPlaybackState, { signal })
    media.binding = bindVideoVisit(video, {
      ticket,
      resolveMedia,
      onTime(eventTicket, time) {
        if (active !== media || !run) return
        if (run.updateMediaTime(eventTicket, time)) refresh()
        else {
          if (film) film = { ...film, mediaTimeMs: time }
          show()
        }
      },
      onChoose: (edgeId, eventTicket, time) => dispatchMedia({ type: 'choose', edgeId }, eventTicket, time),
      onAction: (actionId, eventTicket, time) => dispatchMedia({ type: 'trigger', actionId }, eventTicket, time),
      onEnded(eventTicket) {
        if (active === media && run?.completeMedia(eventTicket)) refresh()
      },
      onStatus(status) {
        if (active !== media) return
        media.status = status
        show()
      },
    })
  }

  function dispatchMedia(intent: FilmInteractionIntent, ticket: MediaTicket, time: number): FilmInteractionResult {
    const result = run?.dispatch(intent, ticket, time) ?? { accepted: false, reason: 'stale-media' }
    if (result.accepted) refresh()
    return result
  }

  function refresh() {
    film = run?.view()
    if (!sameVisit(visit, film?.visitToken)) {
      disposeMedia()
      visit = film?.visitToken
      const node = currentNode()
      pluginHost.prepare(film?.pendingMedia?.mediaRef ? node?.interactionPlugin : undefined, stage.plugin, makeDispatch(visit))
    }
    const ticket = film?.pendingMedia
    if (!active && ticket?.mediaRef) mountMedia({ ...ticket, mediaRef: ticket.mediaRef })
    show()
  }

  function choose(edgeId: string, token: VisitToken) {
    if (disposed || !run?.choose(edgeId, token)) return false
    refresh()
    return true
  }

  const api: FilmPlayerView = {
    start(startAt = initialStart) {
      if (disposed) return
      currentStart = startAt
      run = createFilmPlayer(manifest, startAt ? { startAt } : undefined)
      refresh()
    },
    restart() { api.start(currentStart) },
    async play() {
      if (disposed) return
      if (!run) api.start()
      else await active?.binding?.play()
    },
    pause() { active?.video.pause() },
    retry() { if (active?.status === 'failed') mountMedia(active.ticket) },
    choose,
    snapshot,
    subscribe(listener) {
      if (disposed) return () => {}
      subscribers.add(listener)
      listener(snapshot())
      return () => { subscribers.delete(listener) }
    },
    dispose() {
      if (disposed) return
      disposed = true
      observers.abort()
      motion?.removeEventListener('change', syncFrame)
      resize?.disconnect()
      disposeMedia()
      pluginHost.dispose()
      unmountControls()
      subscribers.clear()
      root.remove()
    },
  }

  function syncFrame() { show(false) }
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(syncFrame)
  resize?.observe(stage.root)
  const observers = new AbortController()
  motion?.addEventListener('change', syncFrame)
  document.addEventListener('visibilitychange', syncFrame, { signal: observers.signal })
  const context = { container: controls, player: api }
  const unmountControls = mountControls ? mountControls(context) : mountDefaultControls(context, labels)
  show()
  return api
}
