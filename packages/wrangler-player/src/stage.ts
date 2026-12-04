import { getInteractionPlacementRect } from '@dreamloom/wrangler'
import type { FilmNode, FilmPlayerSnapshot, VisitToken } from '@dreamloom/wrangler'
import type { InteractionFrame, InteractionMountContext } from '@dreamloom/wrangler/web'
import { getVideoRects } from '@dreamloom/wrangler-plugin-sdk'
import type { ChallengeLabels, FilmPlayerLabels, FilmPlayerViewState } from './player-view.js'

type Dispatch = InteractionMountContext<unknown>['dispatch']

export function createStage(document: Document, labels: FilmPlayerLabels & ChallengeLabels, fit: 'contain' | 'cover') {
  const root = document.createElement('section')
  const media = document.createElement('div')
  const interaction = document.createElement('div')
  const plugin = document.createElement('div')
  const defaults = document.createElement('div')
  const fallback = document.createElement('div')
  const prompt = document.createElement('p')
  const choices = document.createElement('div')
  const actions = document.createElement('div')
  const challenge = document.createElement('div')
  const challengeTitle = document.createElement('p')
  const challengeStatus = document.createElement('p')
  const challengeForm = document.createElement('form')
  const challengeInput = document.createElement('input')
  const challengeSubmit = document.createElement('button')
  const challengeOpen = document.createElement('button')
  const challengeClose = document.createElement('button')
  const selected = document.createElement('p')
  const ending = document.createElement('p')
  const message = document.createElement('p')
  const feedback = document.createElement('p')
  root.className = 'wrangler-stage'
  root.dataset.wranglerStage = ''
  root.dataset.testid = 'film-screen'
  media.className = 'wrangler-media'
  interaction.className = 'wrangler-overlay'
  plugin.className = 'wrangler-plugin'
  defaults.className = 'wrangler-defaults'
  fallback.className = 'wrangler-default'
  fallback.dataset.wranglerDefaultInteraction = ''
  choices.setAttribute('role', 'group')
  choices.className = 'wrangler-choices'
  actions.className = 'wrangler-actions'
  actions.setAttribute('role', 'group')
  actions.setAttribute('aria-label', labels.actions)
  challenge.className = 'wrangler-challenge'
  challenge.setAttribute('role', 'group')
  challengeTitle.className = 'wrangler-challenge-title'
  challengeStatus.className = 'wrangler-challenge-status'
  challengeStatus.setAttribute('role', 'status')
  challengeForm.className = 'wrangler-challenge-form'
  challengeInput.type = 'text'
  challengeInput.inputMode = 'numeric'
  challengeInput.autocomplete = 'off'
  challengeSubmit.type = 'submit'
  challengeOpen.type = 'button'
  challengeClose.type = 'button'
  challengeForm.append(challengeInput, challengeSubmit)
  challenge.append(challengeTitle, challengeStatus, challengeForm, challengeOpen, challengeClose)
  selected.setAttribute('role', 'status')
  selected.className = 'wrangler-selected'
  ending.dataset.testid = 'ending'
  ending.className = 'wrangler-ending'
  ending.setAttribute('role', 'status')
  message.className = 'wrangler-message'
  feedback.className = 'wrangler-feedback'
  fallback.append(prompt, choices, actions, challenge)
  defaults.append(fallback, selected)
  interaction.append(plugin, defaults)
  root.append(media, interaction, ending, message, feedback)
  let previousToken: VisitToken | undefined
  let previousControls = ''

  function setText(element: HTMLElement, text: string | undefined) {
    element.hidden = !text
    if (element.textContent !== (text ?? '')) element.textContent = text ?? ''
  }

  function createVideo(name: string, muted: boolean) {
    const video = document.createElement('video')
    video.controls = false
    video.playsInline = true
    video.preload = 'metadata'
    video.defaultMuted = muted
    video.muted = muted
    video.tabIndex = -1
    video.dataset.testid = 'visit-video'
    video.setAttribute('aria-label', name)
    video.style.objectFit = fit
    media.replaceChildren(video)
    return video
  }

  function frame(state: FilmPlayerViewState, video: HTMLVideoElement | undefined, interactiveMedia: boolean,
    reducedMotion: boolean, placement?: FilmNode['interactionPlacement']): InteractionFrame {
    const { width, height } = root.getBoundingClientRect()
    const rects = video && getVideoRects({ width, height }, { width: video.videoWidth, height: video.videoHeight }, fit)
    const visible = rects?.visibleVideoRect
    if (visible) {
      const clipInset = `${visible.y}px ${Math.max(0, width - visible.x - visible.width)}px ${Math.max(0, height - visible.y - visible.height)}px ${visible.x}px`
      if (defaults.style.inset !== clipInset) defaults.style.inset = clipInset
    } else if (defaults.style.inset) {
      defaults.style.removeProperty('inset')
    }
    const pixelRatio = document.defaultView?.devicePixelRatio ?? 1
    let viewport: InteractionFrame['viewport'] = { width, height, pixelRatio, ...rects }
    if (placement && width > 0 && height > 0) {
      const bounds = visible ?? { x: 0, y: 0, width, height }
      const region = getInteractionPlacementRect(bounds, placement)
      plugin.style.inset = `${region.y}px ${width - region.x - region.width}px ${height - region.y - region.height}px ${region.x}px`
      plugin.style.overflow = 'hidden'
      fallback.dataset.placement = ''
      fallback.style.left = `${region.x - bounds.x}px`
      fallback.style.top = `${region.y - bounds.y + region.height / 2}px`
      fallback.style.width = `${region.width}px`
      fallback.style.maxHeight = `${region.height}px`
      const local = { x: 0, y: 0, width: region.width, height: region.height }
      viewport = { width: region.width, height: region.height, pixelRatio, videoRect: local, visibleVideoRect: local }
    } else if (fallback.dataset.placement !== undefined) {
      delete fallback.dataset.placement
      fallback.removeAttribute('style')
      plugin.removeAttribute('style')
    }
    return {
      options: interactiveMedia ? state.film?.options.map(({ id, label }) => ({ edgeId: id, label })) ?? [] : [],
      actions: interactiveMedia ? state.film?.actions.map(({ id, label }) => ({ actionId: id, label })) ?? [] : [],
      ...(state.followUp && { followUp: state.followUp }),
      ...((interactiveMedia || state.settling) && state.pathChoices && { pathOptions: state.pathChoices }),
      ...(state.film?.interactionPath && { interactionPath: state.film.interactionPath }),
      ...(interactiveMedia && state.film?.challenge && { challenge: state.film.challenge }),
      mediaTimeMs: video ? video.currentTime * 1000 : state.mediaTimeMs,
      paused: state.paused, viewport, reducedMotion,
    }
  }

  function present(
    state: FilmPlayerViewState,
    node: FilmNode | undefined,
    usePlugin: boolean,
    showDefault: boolean,
    postClip: boolean,
    dispatch: Dispatch,
    keepEndingOutside: boolean,
    pluginShowsFollowUp: boolean,
  ) {
    const { film } = state
    const options = film?.options ?? []
    const availableActions = film?.actions ?? []
    const followUp = state.followUp
    const paths = state.pathChoices
    const challenge = film?.challenge
    const defaultVisible = followUp ? !usePlugin || !pluginShowsFollowUp
      : !usePlugin && (state.settling ? Boolean(paths?.length) : showDefault
        && Boolean(options.length || paths?.length || availableActions.length || challenge))
    const selectedText = film?.pendingChoice ? labels.selectedChoice(film.pendingChoice.label) : undefined
    root.setAttribute('aria-label', node?.name ?? 'Film')
    plugin.hidden = !usePlugin
    fallback.hidden = !defaultVisible
    setText(selected, selectedText)
    setText(ending, keepEndingOutside ? undefined
      : film?.ending ?? (film?.finished ? labels.playbackEnded : undefined))
    setText(message, !film ? labels.emptyStage : undefined)
    feedback.setAttribute('role', state.mediaStatus === 'blocked' ? 'status' : 'alert')
    setText(feedback, state.mediaStatus === 'failed' ? labels.mediaFailed
      : state.mediaStatus === 'blocked' ? labels.autoplayBlocked
        : film?.diagnostic ? labels.diagnostic(film.diagnostic.code) : undefined)

    const token = film?.visitToken
    const controlKey = JSON.stringify([
      defaultVisible, postClip, node?.prompt, node?.choiceStyle, options, paths, availableActions, followUp, challenge,
    ])
    if (previousControls === controlKey && previousToken?.runId === token?.runId && previousToken?.visit === token?.visit) return
    previousToken = token
    previousControls = controlKey
    choices.replaceChildren()
    actions.replaceChildren()
    if (!defaultVisible) {
      challengeForm.reset()
      return
    }
    setText(prompt, followUp ? followUp.prompt : node?.prompt)
    const visibleOptions = followUp?.options ?? paths?.map(({ path, label }) => ({ id: path, label })) ?? options
    choices.hidden = visibleOptions.length === 0
    actions.hidden = Boolean(followUp || state.settling) || availableActions.length === 0
    choices.setAttribute('aria-label', followUp ? labels.followUpChoices ?? labels.choices
      : postClip ? labels.postClipChoices ?? labels.choices : labels.choices)
    choices.dataset.choiceStyle = node?.choiceStyle ?? 'list'
    visibleOptions.forEach(({ id, label }, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.edgeId = id
      button.textContent = label.trim() || labels.unnamedChoice(index + 1)
      button.onclick = () => {
        dispatch(followUp ? { type: 'respond', optionId: id }
          : paths ? { type: 'select-path', path: id } : { type: 'choose', edgeId: id })
      }
      choices.append(button)
    })
    for (const { id, label } of availableActions) {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.actionId = id
      button.className = 'story-action'
      button.textContent = label
      button.onclick = () => { dispatch({ type: 'trigger', actionId: id }) }
      actions.append(button)
    }
    renderChallenge(challenge, dispatch)
  }

  function renderChallenge(
    current: FilmPlayerSnapshot['challenge'],
    dispatch: Dispatch,
  ) {
    challenge.hidden = !current
    if (!current) {
      challengeForm.reset()
      return
    }
    const { id, outcome, open, complete, kind } = current
    const draw = open && !complete && kind === 'draw'
    challengeTitle.textContent = current.label
    challenge.setAttribute('aria-label', current.label)
    const status = outcome?.kind === 'unlock' ? {
      unlocked: labels.challengeUnlocked,
      locked: labels.challengeLocked,
      incorrect: labels.challengeIncorrect,
    }[outcome.status] : outcome?.label
    const attempts = open && !complete && kind === 'unlock' ? labels.challengeAttempts(current.attemptsRemaining) : ''
    setText(challengeStatus, [status, attempts].filter(Boolean).join(' '))
    challengeForm.hidden = !open || complete || kind !== 'unlock'
    challengeOpen.hidden = open && !draw
    challengeOpen.textContent = draw ? labels.challengeDraw : labels.challengeOpen
    challengeClose.textContent = labels.challengeClose
    challengeClose.hidden = !open || (!complete && !current.allowIncomplete)
    challengeSubmit.textContent = labels.challengeSubmit
    challengeOpen.onclick = () => {
      const result = dispatch({ type: draw ? 'draw' : 'open', challengeId: id })
      if (!result.accepted) return
      if (draw) challengeClose.focus()
      else if (kind === 'unlock') challengeInput.focus()
    }
    challengeClose.onclick = () => {
      challengeForm.reset()
      dispatch({ type: 'close', challengeId: id })
    }
    challengeInput.maxLength = current.digits ?? 12
    challengeInput.setAttribute('aria-label', labels.challengeCode)
    challengeForm.onsubmit = (event) => {
      event.preventDefault()
      const value = challengeInput.value
      challengeInput.value = ''
      const result = dispatch({ type: 'submit', challengeId: id, value, expectedAttemptsRemaining: current.attemptsRemaining })
      if (!result.accepted && result.reason === 'invalid-input') setText(challengeStatus, labels.challengeInvalid)
      if (result.accepted && result.outcome?.kind === 'unlock' && result.outcome.status !== 'incorrect') challengeClose.focus()
    }
    if (challengeForm.hidden) challengeForm.reset()
  }

  return { root, media, plugin, createVideo, frame, present }
}
