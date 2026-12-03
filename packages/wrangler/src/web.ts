import type { FilmInteractionIntent, FilmInteractionResult, MediaTicket } from './runtime.js'

export type {
  InteractionActionView,
  InteractionFrame,
  InteractionMountContext,
  InteractionOptionView,
  InteractionRect,
  InteractionRenderer,
  InteractionRendererHandle,
  InteractionViewport,
} from './interaction.js'

export type MediaResolver = (
  ref: string,
  context: { signal: AbortSignal },
) => string | Promise<string>

export type VideoVisitStatus = 'resolving' | 'ready' | 'playing' | 'blocked' | 'failed' | 'ended'

export type VideoVisitOptions = {
  ticket: MediaTicket & { mediaRef: string }
  resolveMedia: MediaResolver
  autoplay?: boolean
  onTime(ticket: MediaTicket, timeMs: number): void
  onChoose(edgeId: string, ticket: MediaTicket, timeMs: number): boolean | FilmInteractionResult
  onAction?(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  onEnded(ticket: MediaTicket): void
  onStatus(status: VideoVisitStatus): void
}

export type VideoVisitBinding = {
  play(): Promise<void>
  choose(edgeId: string): boolean
  triggerAction(actionId: string): FilmInteractionResult
  dispatch(intent: FilmInteractionIntent): FilmInteractionResult
  dispose(): void
}

function errorName(reason: unknown) {
  if (typeof reason !== 'object' || reason === null || !('name' in reason)) return undefined
  return typeof reason.name === 'string' ? reason.name : undefined
}

export function bindVideoVisit(video: HTMLVideoElement, options: VideoVisitOptions): VideoVisitBinding {
  const controller = new AbortController()
  let settled: 'failed' | 'ended' | undefined
  let disposed = false
  let sourceAttached = false
  let playAttempt = 0
  let playbackStarts = 0
  let ready = false
  let lastStatus: VideoVisitStatus | undefined

  const report = (status: VideoVisitStatus) => {
    if (disposed || status === lastStatus) return
    lastStatus = status
    options.onStatus(status)
  }

  const time = () => video.currentTime * 1000
  const reportTime = () => {
    if (!ready || settled || disposed) return
    options.onTime(options.ticket, time())
  }

  const metadata = () => {
    if (!sourceAttached || settled || disposed) return
    ready = true
    reportTime()
    if (!settled && lastStatus === 'resolving') report('ready')
  }
  const started = () => {
    if (!sourceAttached || settled || disposed) return
    playbackStarts += 1
    report('playing')
  }
  const failed = () => {
    if (settled || disposed) return
    settled = 'failed'
    report('failed')
  }
  const error = () => {
    if (sourceAttached) failed()
  }
  const ended = () => {
    if (!sourceAttached || settled || disposed) return
    settled = 'ended'
    report('ended')
    options.onEnded(options.ticket)
  }

  const listeners = {
    loadedmetadata: metadata,
    timeupdate: reportTime,
    seeking: reportTime,
    seeked: reportTime,
    playing: started,
    error,
    ended,
  }
  for (const [type, listener] of Object.entries(listeners)) video.addEventListener(type, listener)

  const play = async () => {
    if (!sourceAttached || settled || disposed) return
    const currentAttempt = ++playAttempt
    const startsBeforeAttempt = playbackStarts
    try {
      await video.play()
      if (currentAttempt === playAttempt) started()
    } catch (reason: unknown) {
      if (disposed || settled || playbackStarts !== startsBeforeAttempt || currentAttempt !== playAttempt) return
      const name = errorName(reason)
      if (name === 'AbortError') return
      if (name === 'NotAllowedError') report('blocked')
      else failed()
    }
  }

  async function loadSource() {
    let url: string
    try {
      url = await options.resolveMedia(options.ticket.mediaRef, { signal: controller.signal })
    } catch {
      failed()
      return
    }
    if (disposed) return
    if (typeof url !== 'string' || url.trim() === '') {
      failed()
      return
    }
    sourceAttached = true
    try {
      video.src = url
    } catch {
      sourceAttached = false
      failed()
      return
    }
    if (options.autoplay !== false) void play()
  }

  report('resolving')
  if (options.ticket.mediaRef) void loadSource()
  else failed()

  function dispatch(intent: FilmInteractionIntent): FilmInteractionResult {
    if (disposed || settled || lastStatus === 'blocked' || !ready || video.ended) {
      return { accepted: false, reason: 'stale-media' }
    }
    const timeMs = time()
    if (intent.type === 'trigger') {
      return options.onAction?.(intent.actionId, options.ticket, timeMs)
        ?? { accepted: false, reason: 'action-unavailable' }
    }
    const result = options.onChoose(intent.edgeId, options.ticket, timeMs)
    if (typeof result !== 'boolean') return result
    return result ? { accepted: true } : { accepted: false, reason: 'choice-unavailable' }
  }

  return {
    play,
    choose(edgeId) {
      return dispatch({ type: 'choose', edgeId }).accepted
    },
    triggerAction(actionId) {
      return dispatch({ type: 'trigger', actionId })
    },
    dispatch,
    dispose() {
      if (disposed) return
      disposed = true
      controller.abort()
      for (const [type, listener] of Object.entries(listeners)) video.removeEventListener(type, listener)
      video.pause()
    },
  }
}
