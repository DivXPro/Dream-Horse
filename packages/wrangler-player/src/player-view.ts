import { createFilmPlayer, inferFilmInteractionTemplate } from '@dreamloom/wrangler'
import type {
  FilmChallengeSnapshot, FilmDiagnostic, FilmInteractionIntent, FilmInteractionPath, FilmInteractionResult,
  FilmManifest, FilmNode, FilmPathOption, FilmPlayer, FilmPlayerCheckpoint, FilmPlayerSnapshot, MediaTicket,
  NodeRef, VisitToken,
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
  pathChoices?: readonly FilmPathOption[]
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
  path?: FilmInteractionPath
  responseMode?: 'normal' | 'fallback'
}

type ChallengeHold = { media: ActiveMedia; challengeId: string; resume: boolean; timeout?: number }
type SettlementPhaseResult = 'complete' | 'failed' | 'timeout'

const settlementTimeoutMs = 800
const settlementPhaseTimeoutMs = 60_000
const pluginStartupTimeoutMs = 5_000
const pathResponseTimeoutMs = 30_000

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
    && !(checkpoint.schemaVersion !== 1 && checkpoint.followUpSkipped)) {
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
  if (manifest.schemaVersion === 3 && manifest.aspectRatio) {
    stage.root.dataset.aspectRatio = manifest.aspectRatio
    stage.root.style.setProperty('--wrangler-stage-aspect-ratio', manifest.aspectRatio.replace(':', ' / '))
  }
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
    resolveMedia,
    onChange: () => show(),
  })

  function currentNode(): FilmNode | undefined {
    const ref = film?.current
    return ref && manifest.flows.find(({ id }) => id === ref.flowId)?.nodes.find(({ id }) => id === ref.nodeId)
  }

  function snapshot(): FilmPlayerViewState {
    const duration = active?.video.duration
    return {
      film,
      mediaStatus: active?.status ?? 'idle',
      paused: active?.status === 'ended' || (active?.video.paused ?? true),
      ...(settlement && { settling: true }),
      ...(challengeHold && { challengeHolding: true }),
      ...(settlement?.responseMode && settlement.followUp && {
        followUp: {
          prompt: settlement.followUp.prompt,
          options: settlement.followUp.options.map(({ id, label }) => ({ id, label })),
        },
      }),
      ...(film?.pathOptions && (!settlement || (settlement.path && settlement.responseMode))
        && { pathChoices: film.pathOptions }),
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
      if (settlement) {
        if (intent.type === 'select-path' && settlement.path && settlement.responseMode) {
          const { ticket, video } = settlement.media
          return dispatchMedia(intent, ticket, video.currentTime * 1000)
        }
        return { accepted: false, reason: intent.type === 'choose' || intent.type === 'select-path' ? 'choice-locked' : 'action-unavailable' }
      }
      if (film?.pendingMedia) {
        if (active?.status === 'ended') return dispatchMedia(intent, active.ticket, active.video.currentTime * 1000)
        return active?.binding?.dispatch(intent) ?? { accepted: false, reason: 'stale-media' }
      }
      if ('challengeId' in intent) return { accepted: false, reason: 'challenge-unavailable' }
      if (intent.type === 'trigger') return { accepted: false, reason: 'action-unavailable' }
      if (intent.type === 'select-path') return { accepted: false, reason: 'choice-unavailable' }
      return choose(intent.edgeId, token) ? { accepted: true } : { accepted: false, reason: 'choice-unavailable' }
    }
  }

  function draw(state: FilmPlayerViewState, allowInteraction: boolean) {
    const visible = allowInteraction && Boolean(film?.options.length || film?.pathOptions?.length || film?.actions.length || film?.challenge)
    const frame = stage.frame(state, active?.video, allowInteraction, motion?.matches ?? false, currentNode()?.interactionPlacement)
    const hasPlugin = pluginHost.update(frame) && visible
    const animate = hasPlugin && !state.paused && !frame.reducedMotion && !document.hidden
    if (animate) requestDraw()
    else stopDrawing()
    return hasPlugin
  }

  function requestDraw() {
    if (animationFrame !== undefined) return
    animationFrame = window.requestAnimationFrame(() => {
      animationFrame = undefined
      if (disposed) return
      const state = snapshot()
      const visible = settlement ? drawSettlement() : draw(state, canInteractWithMedia(state))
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
    { resume = media.status !== 'ended' && !media.video.paused, skipIntro = false } = {},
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
          }
          show()
        })
      } else {
        startExit(transition)
        show()
      }
    }
    notifyChoice(transition, completeChoice)
  }

  function beginPathSettlement(
    media: ActiveMedia, path: FilmInteractionPath,
    { resume = settlement?.resume ?? !media.video.paused, skipIntro = false } = {},
  ) {
    window.clearTimeout(settlement?.timeout)
    const transition: Settlement = {
      media, path, intent: { type: 'select-path', path: path.path }, resume, followUp: undefined,
    }
    settlement = transition
    stopDrawing()
    if (!media.video.paused) media.video.pause()

    const dismissGroup = () => {
      if (settlement !== transition || !run?.skipInteractionPaths(media.ticket)) return
      delete transition.responseMode
      film = run.view()
      startExit(transition)
      show()
    }
    const openChildrenOrExit = () => {
      if (!path.isLeaf && run?.openInteractionPaths(media.ticket)) {
        film = run.view()
        if (!film.pathOptions?.length) {
          dismissGroup()
          return
        }
        transition.responseMode = 'normal'
        transition.timeout = window.setTimeout(dismissGroup, pathResponseTimeoutMs)
      } else {
        startExit(transition)
      }
      show()
    }
    if (skipIntro) {
      openChildrenOrExit()
      return
    }
    notifyChoice(transition, (result) => {
      if (result !== 'complete') pluginHost.finishSettlement(true)
      if (settlement !== transition) return
      playConfiguredAudio(transition, result === 'timeout' ? undefined : path.audioRef, openChildrenOrExit)
    })
  }

  function notifyChoice(transition: Settlement, done: (result: SettlementPhaseResult) => void) {
    if (!pluginHost.supportsAfterChoice()) {
      done('complete')
      return
    }
    const { media, intent, followUp, path } = transition
    const frame = stage.frame(snapshot(), media.video, false, motion?.matches ?? false, currentNode()?.interactionPlacement)
    let audioPlaying = false
    runSettlementPhase(transition, (signal) => pluginHost.afterChoice({
      ...frame, intent, signal, hasFollowUp: Boolean(followUp || (path && !path.isLeaf)),
      playAudio: async (ref) => {
        if (audioPlaying) throw new Error('Interaction audio is already playing.')
        audioPlaying = true
        try { await media.audio.play(ref, signal) } finally { audioPlaying = false }
      },
    }), done)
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
      delete transition.timeout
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

  function respond(optionId: string): FilmInteractionResult {
    const transition = settlement
    if (!transition?.responseMode || !run) return { accepted: false, reason: 'choice-unavailable' }
    const result = run.dispatch({ type: 'respond', optionId }, transition.media.ticket, transition.media.video.currentTime * 1000)
    if (!result.accepted) return result
    delete transition.responseMode
    film = run.view()
    const audioRef = transition.followUp?.options.find(({ id }) => id === optionId)?.audioRef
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
    if (reason !== 'cancel' && active === previous.media) {
      if (active.status === 'ended') completeEndedMedia(active)
      else if (previous.resume && !active.video.ended) void active.binding?.play()
    }
  }

  function drawSettlement() {
    const transition = settlement
    if (!transition) return false
    const frame = stage.frame(snapshot(), transition.media.video, false, motion?.matches ?? false, currentNode()?.interactionPlacement)
    if (transition.startedAt === undefined) {
      if (transition.responseMode === 'fallback') delete frame.followUp
      if (pluginHost.update(frame, true)) return true
      if (!transition.followUp && !transition.path && settlement === transition) finishSettlement('complete')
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

  function canInteractWithMedia({ film, mediaStatus }: FilmPlayerViewState) {
    return Boolean(film?.pendingMedia)
      && (mediaStatus === 'ready' || mediaStatus === 'playing' || mediaStatus === 'ended')
  }

  function show(emit = true) {
    if (disposed) return
    const wasSettling = Boolean(settlement)
    const pluginSettling = drawSettlement()
    const state = snapshot()
    const node = currentNode()
    const postClip = !film?.pendingMedia
    const interactiveMedia = canInteractWithMedia(state)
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

  function completeEndedMedia(media: ActiveMedia) {
    if (active !== media || media.status !== 'ended' || !film?.pendingMedia || !run) return
    const waitingForReply = settlement?.followUp && !film.selectedFollowUpId
    if ((!settlement || waitingForReply) && run.completeMedia(media.ticket)) endChallengeHold(false)
    refresh()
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
    const restoredEnded = film?.mediaEnded === true
    const restoredChallenge = film?.challenge?.open ? film.challenge : undefined
    const pending = restoreFollowUp ? film?.pendingChoice : undefined
    const restoredPath = film?.interactionPath?.phase !== 'closed' ? film?.interactionPath : undefined
    const preparation = waitForPluginBeforeMedia ? pluginPreparation : undefined
    media.binding = bindVideoVisit(video, {
      ticket,
      resolveMedia: preparation ? async (ref, context) => {
        const [url] = await Promise.all([resolveMedia(ref, context), waitForPlugin(preparation, context.signal)])
        return url
      } : resolveMedia,
      autoplay: autoplay && !restoredEnded && !restoredChallenge && !pending?.followUp && !restoredPath,
      startAtMs: film?.mediaTimeMs ?? 0,
      onTime(eventTicket, time) {
        if (active !== media || media.status === 'ended' || !run) return
        if (run.updateMediaTime(eventTicket, time)) refresh()
        else {
          if (challengeHold?.media === media) {
            film = run.view()
            releaseExpiredChallengeHold()
          } else if (film) film = { ...film, mediaTimeMs: time }
          show()
        }
      },
      onChoose: (edgeId, eventTicket, time) => dispatchMedia({ type: 'choose', edgeId }, eventTicket, time),
      onAction: (actionId, eventTicket, time) => dispatchMedia({ type: 'trigger', actionId }, eventTicket, time),
      onChallenge: (intent, eventTicket, time) => dispatchMedia(intent, eventTicket, time),
      onSelectPath: (intent, eventTicket, time) => dispatchMedia(intent, eventTicket, time),
      onEnded(eventTicket) {
        if (active !== media || !run) return
        run.updateMediaTime(eventTicket, video.currentTime * 1000)
        completeEndedMedia(media)
      },
      onStatus(status) {
        if (active !== media) return
        media.status = status === 'ready' && restoredEnded ? 'ended' : status
        if (status === 'ended') return
        if (status === 'ready') {
          if (restoredChallenge && !beginChallengeHold(media, restoredChallenge, autoplay) && autoplay && !restoredEnded) {
            void media.binding?.play()
          }
          if (pending?.followUp) {
            beginSettlement(media, { type: 'choose', edgeId: pending.id }, pending.followUp,
              { resume: autoplay && !restoredEnded, skipIntro: restoreFollowUp === 'response' })
          }
          if (restoredPath) {
            beginPathSettlement(media, restoredPath,
              { resume: autoplay && !restoredEnded, skipIntro: restoredPath.phase === 'waiting' })
          }
          if (restoredEnded) {
            completeEndedMedia(media)
            return
          }
        }
        if (status === 'failed') {
          if (settlement?.media === media) finishSettlement('cancel')
          if (challengeHold?.media === media) endChallengeHold(false)
        }
        show()
      },
    })
    const flow = manifest.flows.find(({ id }) => id === ticket.ref.flowId)
    for (const { from, followUp } of flow?.edges ?? []) {
      if (from.nodeId !== ticket.ref.nodeId || !followUp) continue
      if (followUp.introAudioRef) void audio.prepare(followUp.introAudioRef)
      for (const { audioRef } of followUp.options) if (audioRef) void audio.prepare(audioRef)
    }
    for (const { audioRef } of Object.values(currentNode()?.interactionPlugin?.pathBindings ?? {})) {
      if (audioRef) void audio.prepare(audioRef)
    }
  }

  function dispatchMedia(intent: FilmInteractionIntent, ticket: MediaTicket, time: number): FilmInteractionResult {
    const media = active
    const result = run?.dispatch(intent, ticket, time) ?? { accepted: false, reason: 'stale-media' }
    if (!result.accepted || !media) return result
    film = run?.view()
    if (intent.type === 'open' && film?.challenge) beginChallengeHold(media, film.challenge, !media.video.paused)
    if (intent.type === 'close') endChallengeHold()
    if (intent.type === 'draw' && challengeHold?.media === media) {
      window.clearTimeout(challengeHold.timeout)
      delete challengeHold.timeout
    }
    if (intent.type === 'select-path' && film?.interactionPath) beginPathSettlement(media, film.interactionPath)
    if (intent.type === 'choose') {
      const followUp = film?.pendingChoice?.followUp
      if (followUp || pluginHost.supportsAfterChoice() || pluginHost.supportsSettlement()) {
        beginSettlement(media, intent, followUp)
        show()
        return result
      }
    }
    if (media.status === 'ended' && (intent.type === 'choose' || intent.type === 'trigger' || intent.type === 'close')) {
      completeEndedMedia(media)
    } else show()
    return result
  }

  function beginChallengeHold(media: ActiveMedia, challenge: FilmChallengeSnapshot, resume: boolean) {
    if (challengeHold?.media === media) return true
    const timeoutMs = challenge.allowIncomplete ? currentNode()?.challenge?.timeoutMs : undefined
    if (challenge.allowIncomplete && timeoutMs === undefined) return false
    const hold: ChallengeHold = { media, challengeId: challenge.id, resume }
    challengeHold = hold
    if (timeoutMs !== undefined && !challenge.complete && media.status !== 'ended') {
      hold.timeout = window.setTimeout(() => {
        if (challengeHold !== hold) return
        dispatchMedia({ type: 'close', challengeId: challenge.id }, media.ticket, media.video.currentTime * 1000)
      }, timeoutMs)
    }
    media.video.pause()
    return true
  }

  function endChallengeHold(resume = true) {
    const hold = challengeHold
    challengeHold = undefined
    window.clearTimeout(hold?.timeout)
    if (resume && hold?.resume && active === hold.media && active.status !== 'ended' && !active.video.ended) {
      void active.binding?.play()
    }
  }

  function releaseExpiredChallengeHold() {
    const hold = challengeHold
    if (!hold) return false
    const challenge = film?.challenge
    if (challenge?.id === hold.challengeId && challenge.open) return false
    endChallengeHold()
    return true
  }

  function refresh(autoplay = true, restoreFollowUp?: 'intro' | 'response') {
    film = run?.view()
    releaseExpiredChallengeHold()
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
      const saved = run?.checkpoint()
      return saved?.mediaPending && active?.status === 'ended' ? { ...saved, mediaEnded: true } : saved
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
      else if (!settlement && active?.status !== 'ended') await active?.binding?.play()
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
