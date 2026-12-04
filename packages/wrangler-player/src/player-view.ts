import { createFilmPlayer, inferFilmInteractionTemplate } from '@dreamloom/wrangler'
import type {
  FilmDiagnostic, FilmInteractionIntent, FilmInteractionResult, FilmManifest, FilmPlayer,
  FilmPlayerCheckpoint, FilmPlayerSnapshot, MediaTicket, NodeRef, VisitToken,
} from '@dreamloom/wrangler'
import { bindVideoVisit } from '@dreamloom/wrangler/web'
import type {
  InteractionChoiceFrame, MediaResolver, VideoVisitBinding, VideoVisitStatus,
} from '@dreamloom/wrangler/web'
import type { WranglerRendererPlugin } from '@dreamloom/wrangler-plugin-sdk'
import { createChoiceAudio } from './choice-audio.js'
import { mountDefaultControls } from './controls.js'
import type { PluginCatalog } from './plugin-catalog.js'
import { createPluginHost, type PluginIssue } from './plugin-host.js'
import { createStage } from './stage.js'

export type ChallengeLabels = {
  challengeOpen: string
  challengeCode: string
  challengeSubmit: string
  challengeDraw: string
  challengeClose: string
  challengeAttempts: (count: number) => string
  challengeInvalid: string
  challengeUnlocked: string
  challengeIncorrect: string
  challengeLocked: string
}

export type FilmPlayerLabels = Partial<ChallengeLabels> & {
  start: string
  play: string
  pause: string
  retry: string
  controls: string
  choices: string
  postClipChoices?: string
  followUpChoices?: string
  actions: string
  unnamedChoice: (index: number) => string
  selectedChoice: (label: string) => string
  mediaFailed: string
  autoplayBlocked: string
  emptyStage: string
  playbackEnded?: string
  diagnostic(code: FilmDiagnostic['code']): string
}

export type FilmPlayerViewOptions = {
  container: HTMLElement
  manifest: FilmManifest
  resolveMedia: MediaResolver
  startAt?: NodeRef
  seed?: number
  muted?: boolean
  interactionAudioMuted?: boolean
  fit?: 'contain' | 'cover'
  pluginCatalog?: PluginCatalog
  waitForPluginBeforeMedia?: boolean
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
  settling?: boolean
  challengeHolding?: boolean
  followUp?: InteractionChoiceFrame['followUp']
  mediaTimeMs: number
  durationMs: number | undefined
  pluginIssue: PluginIssue | undefined
}

export type FilmPlayerView = {
  start(startAt?: NodeRef): void
  restart(): void
  checkpoint(): FilmPlayerCheckpoint | undefined
  restore(checkpoint: unknown, options?: { autoplay?: boolean }): void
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
  audio: ReturnType<typeof createChoiceAudio>
  binding?: VideoVisitBinding
}

type Settlement = {
  media: ActiveMedia
  intent: InteractionChoiceFrame['intent']
  startedAt?: number
  resume: boolean
  timeout?: number
  controller?: AbortController
  followUp: NonNullable<FilmPlayerSnapshot['pendingChoice']>['followUp']
  responseMode?: 'normal' | 'fallback'
}

type ChallengeHold = { media: ActiveMedia; resume: boolean; timeout: number }
type SettlementPhaseResult = 'complete' | 'failed' | 'timeout'

const settlementTimeoutMs = 800
const settlementPhaseTimeoutMs = 60_000
const pluginStartupTimeoutMs = 5_000

const diagnosticText: Record<FilmDiagnostic['code'], string> = {
  missingEntry: 'Set a valid entry node.',
  missingTarget: 'The connection leads to a missing node.',
  noAvailableExit: 'This node has no available exits.',
  automaticStepLimit: 'The automatic step limit was reached.',
  missingMediaAsset: 'This node has no video attached.',
  invalidEffect: 'A story variable update failed.',
}

const defaultLabels: FilmPlayerLabels & ChallengeLabels = {
  start: 'Start playing',
  play: 'Play video',
  pause: 'Pause',
  retry: 'Retry playback',
  controls: 'Video controls',
  choices: 'In-video choices',
  postClipChoices: 'Available choices',
  followUpChoices: 'Follow-up choices',
  actions: 'In-video actions',
  challengeOpen: 'Open interaction',
  challengeCode: 'Code',
  challengeSubmit: 'Submit',
  challengeDraw: 'Draw',
  challengeClose: 'Continue',
  challengeAttempts: (count) => `${count} ${count === 1 ? 'attempt' : 'attempts'} left`,
  challengeInvalid: 'Enter the required code.',
  challengeUnlocked: 'Unlocked',
  challengeIncorrect: 'Incorrect',
  challengeLocked: 'Locked',
  unnamedChoice: (index) => `Option ${index}`,
  selectedChoice: (label) => label ? `Selected · ${label}` : 'Selected',
  mediaFailed: 'This video could not be played.',
  autoplayBlocked: 'Autoplay was blocked.',
  emptyStage: 'Ready to start',
  playbackEnded: 'Playback ended',
  diagnostic: (code) => diagnosticText[code],
}

function sameVisit(left: VisitToken | undefined, right: VisitToken | undefined) {
  return left?.runId === right?.runId && left?.visit === right?.visit
}

function followUpResumeStage(checkpoint: FilmPlayerCheckpoint | undefined): 'intro' | 'response' | undefined {
  if (checkpoint?.pendingChoiceId && !checkpoint.selectedFollowUpId
    && !(checkpoint.schemaVersion === 2 && checkpoint.followUpSkipped)) {
    return checkpoint.followUpOpen ? 'response' : 'intro'
  }
}

export function createFilmPlayerView({
  container, manifest, resolveMedia, startAt: initialStart, seed, muted = false, fit = 'contain',
  interactionAudioMuted = muted,
  pluginCatalog, waitForPluginBeforeMedia = false, trustedPluginOrigins, renderers, mountControls,
  postClipChoices = 'stage', labels: overrides,
}: FilmPlayerViewOptions): FilmPlayerView {
  const document = container.ownerDocument
  const browser = document.defaultView
  if (!browser) throw new Error('Wrangler requires a container in a browser document.')
  const window: Window = browser
  const labels = {
    ...defaultLabels,
    ...overrides,
    diagnostic: (code: FilmDiagnostic['code']) => overrides?.diagnostic?.(code) ?? defaultLabels.diagnostic(code),
  }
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
  let pluginPreparation: Promise<void> | undefined
  let active: ActiveMedia | undefined
  let settlement: Settlement | undefined
  let challengeHold: ChallengeHold | undefined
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
    prepareAudio: (ref) => { void active?.audio.prepare(ref) },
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
      ...(settlement && { settling: true }),
      ...(challengeHold && { challengeHolding: true }),
      ...(settlement?.responseMode && settlement.followUp && {
        followUp: {
          prompt: settlement.followUp.prompt,
          options: settlement.followUp.options.map(({ id, label }) => ({ id, label })),
        },
      }),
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
      if (intent.type === 'respond') return respond(intent.optionId)
      if (settlement) return { accepted: false, reason: intent.type === 'choose' ? 'choice-locked' : 'action-unavailable' }
      if (film?.pendingMedia) return active?.binding?.dispatch(intent) ?? { accepted: false, reason: 'stale-media' }
      if ('challengeId' in intent) return { accepted: false, reason: 'challenge-unavailable' }
      if (intent.type === 'trigger') return { accepted: false, reason: 'action-unavailable' }
      return choose(intent.edgeId, token) ? { accepted: true } : { accepted: false, reason: 'choice-unavailable' }
    }
  }

  function draw(state: FilmPlayerViewState, allowInteraction: boolean) {
    const visible = allowInteraction && Boolean(film?.options.length || film?.actions.length || film?.challenge)
    const frame = stage.frame(state, active?.video, allowInteraction, motion?.matches ?? false)
    const hasPlugin = pluginHost.update(frame) && visible
    const animate = hasPlugin && (!state.paused || state.challengeHolding) && !frame.reducedMotion && !document.hidden
    if (animate) requestDraw()
    else stopDrawing()
    return hasPlugin
  }

  function requestDraw() {
    if (animationFrame !== undefined) return
    animationFrame = window.requestAnimationFrame(() => {
      animationFrame = undefined
      if (disposed) return
      const visible = settlement ? drawSettlement() : draw(snapshot(), true)
      if (!visible) show()
    })
  }

  function stopDrawing() {
    if (animationFrame === undefined) return
    window.cancelAnimationFrame(animationFrame)
    animationFrame = undefined
  }

  function beginSettlement(
    media: ActiveMedia,
    intent: Settlement['intent'],
    followUp: Settlement['followUp'],
    { resume = !media.video.paused, skipIntro = false } = {},
  ) {
    const transition: Settlement = { media, intent, resume, followUp }
    settlement = transition
    stopDrawing()
    if (resume) media.video.pause()
    function completeChoice(result: SettlementPhaseResult) {
      if (followUp && result !== 'complete') pluginHost.finishSettlement(true)
      if (settlement !== transition) return
      if (followUp) {
        const introRef = skipIntro || result === 'timeout' ? undefined : followUp.introAudioRef
        playConfiguredAudio(transition, introRef, (introResult) => {
          if (!run?.openFollowUp(media.ticket)) {
            startExit(transition)
          } else {
            transition.responseMode = introResult === 'complete' ? 'normal' : 'fallback'
            transition.timeout = window.setTimeout(() => {
              if (settlement === transition) respond(followUp.defaultOptionId, true)
            }, followUp.timeoutMs)
          }
          show()
        })
      } else {
        startExit(transition)
        show()
      }
    }
    if (pluginHost.supportsAfterChoice()) {
      const frame = stage.frame(snapshot(), media.video, false, motion?.matches ?? false)
      let audioPlaying = false
      runSettlementPhase(transition, (signal) => pluginHost.afterChoice({
        ...frame, intent, signal, hasFollowUp: Boolean(followUp),
        playAudio: async (ref) => {
          if (audioPlaying) throw new Error('Interaction audio is already playing.')
          audioPlaying = true
          try { await media.audio.play(ref, signal) } finally { audioPlaying = false }
        },
      }), completeChoice)
    } else {
      completeChoice('complete')
    }
  }

  function runSettlementPhase(
    transition: Settlement,
    task: (signal: AbortSignal) => void | Promise<void>,
    done: (result: SettlementPhaseResult) => void,
  ) {
    const controller = new AbortController()
    transition.controller = controller
    window.clearTimeout(transition.timeout)
    const finish = (result: SettlementPhaseResult) => {
      if (settlement !== transition || transition.controller !== controller) return
      window.clearTimeout(transition.timeout)
      delete transition.controller
      controller.abort()
      if (settlement === transition) done(result)
    }
    transition.timeout = window.setTimeout(() => finish('timeout'), settlementPhaseTimeoutMs)
    try {
      const pending = task(controller.signal)
      if (pending) {
        void pending.then(() => finish('complete'), () => finish('failed'))
        return
      }
    } catch {
      finish('failed')
      return
    }
    finish('complete')
  }

  function playConfiguredAudio(
    transition: Settlement, ref: string | undefined, done: (result: SettlementPhaseResult) => void,
  ) {
    if (ref) runSettlementPhase(transition, (signal) => transition.media.audio.play(ref, signal), done)
    else done('complete')
  }

  function respond(optionId: string, timedOut = false): FilmInteractionResult {
    const transition = settlement
    if (!transition?.responseMode || !run) return { accepted: false, reason: 'choice-unavailable' }
    const result = run.dispatch({ type: 'respond', optionId }, transition.media.ticket, transition.media.video.currentTime * 1000)
    if (!result.accepted && (!timedOut || !run.skipFollowUp(transition.media.ticket))) return result
    delete transition.responseMode
    film = run.view()
    const audioRef = result.accepted ? transition.followUp?.options.find(({ id }) => id === optionId)?.audioRef : undefined
    playConfiguredAudio(transition, audioRef, () => {
      startExit(transition)
      show()
    })
    show()
    return result
  }

  function startExit(transition: Settlement) {
    if (settlement !== transition) return
    window.clearTimeout(transition.timeout)
    transition.startedAt = window.performance.now()
    transition.timeout = window.setTimeout(() => {
      if (settlement !== transition) return
      finishSettlement('timeout')
      show()
    }, settlementTimeoutMs)
  }

  function finishSettlement(reason: 'complete' | 'timeout' | 'cancel') {
    const previous = settlement
    if (!previous) return
    settlement = undefined
    window.clearTimeout(previous.timeout)
    previous.controller?.abort()
    stopDrawing()
    pluginHost.finishSettlement(reason === 'timeout')
    if (reason !== 'cancel' && previous.resume && active === previous.media && !active.video.ended) {
      void active.binding?.play()
    }
  }

  function drawSettlement() {
    const transition = settlement
    if (!transition) return false
    const frame = stage.frame(snapshot(), transition.media.video, false, motion?.matches ?? false)
    if (transition.startedAt === undefined) {
      if (transition.responseMode === 'fallback') delete frame.followUp
      if (pluginHost.update(frame, true)) return true
      if (!transition.followUp && settlement === transition) finishSettlement('complete')
      return false
    }
    const complete = pluginHost.settle({
      ...frame, intent: transition.intent, elapsedMs: window.performance.now() - transition.startedAt,
    })
    if (settlement !== transition) return false
    if (complete) {
      finishSettlement('complete')
      return false
    }
    if (!document.hidden) requestDraw()
    return true
  }

  function show(emit = true) {
    if (disposed) return
    const wasSettling = Boolean(settlement)
    const pluginSettling = drawSettlement()
    const state = snapshot()
    const node = currentNode()
    const postClip = !film?.pendingMedia
    const interactiveMedia = !postClip && (state.mediaStatus === 'ready' || state.mediaStatus === 'playing')
    const hasPlugin = pluginSettling || (!settlement && draw(state, interactiveMedia))
    const pluginShowsFollowUp = settlement?.responseMode !== 'fallback' && pluginHost.supportsFollowUp()
    stage.present(state, node, hasPlugin, interactiveMedia || (postClip && postClipChoices === 'stage'),
      postClip, makeDispatch(film?.visitToken), postClipChoices === 'external', pluginShowsFollowUp)
    if (emit || (wasSettling && !pluginSettling) || state.pluginIssue !== pluginHost.issue()) notify()
  }

  function disposeMedia() {
    const previous = active
    active = undefined
    endChallengeHold(false)
    finishSettlement('cancel')
    stopDrawing()
    previous?.listeners.abort()
    previous?.binding?.dispose()
    previous?.video.removeAttribute('src')
    stage.media.replaceChildren()
  }

  function waitForPlugin(preparation: Promise<void>, signal: AbortSignal) {
    if (signal.aborted) return Promise.resolve()
    return new Promise<void>((resolve) => {
      const timeout = window.setTimeout(done, pluginStartupTimeoutMs)
      function done() {
        window.clearTimeout(timeout)
        signal.removeEventListener('abort', done)
        resolve()
      }
      signal.addEventListener('abort', done, { once: true })
      void preparation.then(done, done)
    })
  }

  function mountMedia(ticket: ActiveMedia['ticket'], autoplay: boolean, restoreFollowUp?: 'intro' | 'response') {
    disposeMedia()
    const video = stage.createVideo(currentNode()?.name ?? 'Video', muted)
    const listeners = new AbortController()
    const audio = createChoiceAudio(stage.root, window, resolveMedia, listeners.signal, interactionAudioMuted)
    const media: ActiveMedia = { ticket, video, status: 'resolving', listeners, audio }
    active = media
    const { signal } = media.listeners
    const onPlaybackState = () => {
      if (active !== media) return
      if ((challengeHold?.media === media || settlement?.media === media) && !video.paused) video.pause()
      show()
    }
    for (const type of ['play', 'pause', 'durationchange']) video.addEventListener(type, onPlaybackState, { signal })
    const restoredChallenge = film?.challenge?.open ? film.challenge.id : undefined
    const pending = restoreFollowUp ? film?.pendingChoice : undefined
    const preparation = waitForPluginBeforeMedia ? pluginPreparation : undefined
    media.binding = bindVideoVisit(video, {
      ticket,
      resolveMedia: preparation ? async (ref, context) => {
        const [url] = await Promise.all([resolveMedia(ref, context), waitForPlugin(preparation, context.signal)])
        return url
      } : resolveMedia,
      autoplay: autoplay && !restoredChallenge && !pending?.followUp,
      startAtMs: film?.mediaTimeMs ?? 0,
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
      onChallenge: (intent, eventTicket, time) => dispatchMedia(intent, eventTicket, time),
      onEnded(eventTicket) {
        if (active !== media || !run) return
        const challenge = film?.challenge
        if (challenge?.open) {
          run.dispatch({ type: 'close', challengeId: challenge.id }, eventTicket, video.currentTime * 1000)
        }
        if (run.completeMedia(eventTicket)) refresh()
      },
      onStatus(status) {
        if (active !== media) return
        media.status = status
        if (status === 'ready' && restoredChallenge) beginChallengeHold(media, restoredChallenge, autoplay)
        if (status === 'ready' && pending?.followUp) {
          beginSettlement(media, { type: 'choose', edgeId: pending.id }, pending.followUp,
            { resume: autoplay, skipIntro: restoreFollowUp === 'response' })
        }
        if ((status === 'failed' || status === 'ended') && settlement?.media === media) finishSettlement('cancel')
        if ((status === 'failed' || status === 'ended') && challengeHold?.media === media) endChallengeHold(false)
        show()
      },
    })
    const flow = manifest.flows.find(({ id }) => id === ticket.ref.flowId)
    for (const { from, followUp } of flow?.edges ?? []) {
      if (from.nodeId !== ticket.ref.nodeId || !followUp) continue
      if (followUp.introAudioRef) void audio.prepare(followUp.introAudioRef)
      for (const { audioRef } of followUp.options) if (audioRef) void audio.prepare(audioRef)
    }
  }

  function dispatchMedia(intent: FilmInteractionIntent, ticket: MediaTicket, time: number): FilmInteractionResult {
    const result = run?.dispatch(intent, ticket, time) ?? { accepted: false, reason: 'stale-media' }
    if (result.accepted) {
      if (intent.type === 'open' && active) beginChallengeHold(active, intent.challengeId, !active.video.paused)
      if (intent.type === 'close') endChallengeHold()
      if (intent.type === 'choose' && active) {
        film = run?.view()
        const followUp = film?.pendingChoice?.followUp
        if (followUp || pluginHost.supportsAfterChoice() || pluginHost.supportsSettlement()) {
          beginSettlement(active, intent, followUp)
        }
      }
      refresh()
    }
    return result
  }

  function beginChallengeHold(media: ActiveMedia, challengeId: string, resume: boolean) {
    if (challengeHold?.media === media) return
    const timeout = window.setTimeout(() => {
      if (challengeHold?.media !== media) return
      dispatchMedia({ type: 'close', challengeId }, media.ticket, media.video.currentTime * 1000)
    }, currentNode()?.challenge?.timeoutMs ?? 60_000)
    challengeHold = { media, resume, timeout }
    media.video.pause()
  }

  function endChallengeHold(resume = true) {
    const hold = challengeHold
    challengeHold = undefined
    window.clearTimeout(hold?.timeout)
    if (resume && hold?.resume && active === hold.media && !hold.media.video.ended) void hold.media.binding?.play()
  }

  function refresh(autoplay = true, restoreFollowUp?: 'intro' | 'response') {
    film = run?.view()
    if (!sameVisit(visit, film?.visitToken)) {
      disposeMedia()
      visit = film?.visitToken
      const flow = manifest.flows.find(({ id }) => id === film?.current?.flowId)
      const node = flow?.nodes.find(({ id }) => id === film?.current?.nodeId)
      const template = flow && node && inferFilmInteractionTemplate(node, flow)
      pluginPreparation = pluginHost.prepare(film?.pendingMedia?.mediaRef && template ? node?.interactionPlugin : undefined,
        stage.plugin, makeDispatch(visit), template)
    }
    const ticket = film?.pendingMedia
    if (!active && ticket?.mediaRef) mountMedia({ ...ticket, mediaRef: ticket.mediaRef }, autoplay, restoreFollowUp)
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
      run = createFilmPlayer(manifest, { ...(startAt && { startAt }), ...(seed !== undefined && { seed }) })
      refresh()
    },
    restart() { api.start(currentStart) },
    checkpoint() {
      if (active && run && (active.status === 'ready' || active.status === 'playing')) {
        run.updateMediaTime(active.ticket, active.video.currentTime * 1000)
      }
      return run?.checkpoint()
    },
    restore(checkpoint, { autoplay = true } = {}) {
      if (disposed) return
      run = createFilmPlayer(manifest, { checkpoint })
      const saved = run.checkpoint()
      currentStart = saved.trail.at(0)?.ref
      refresh(autoplay, followUpResumeStage(saved))
    },
    async play() {
      if (disposed) return
      if (!run) api.start()
      else if (challengeHold) return
      else if (!settlement) await active?.binding?.play()
    },
    pause() {
      if (settlement) settlement.resume = false
      if (challengeHold) challengeHold.resume = false
      active?.video.pause()
    },
    retry() {
      if (active?.status === 'failed') mountMedia(active.ticket, true, followUpResumeStage(run?.checkpoint()))
    },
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
