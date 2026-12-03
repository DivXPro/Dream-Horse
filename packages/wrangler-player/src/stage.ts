import type { FilmNode, VisitToken } from '@dreamloom/wrangler'
import type { InteractionFrame, InteractionMountContext } from '@dreamloom/wrangler/web'
import { getVideoRects } from '@dreamloom/wrangler-plugin-sdk'
import type { FilmPlayerLabels, FilmPlayerViewState } from './player-view.js'

type Dispatch = InteractionMountContext<unknown>['dispatch']

export function createStage(document: Document, labels: FilmPlayerLabels, fit: 'contain' | 'cover') {
  const root = document.createElement('section')
  const media = document.createElement('div')
  const interaction = document.createElement('div')
  const plugin = document.createElement('div')
  const defaults = document.createElement('div')
  const fallback = document.createElement('div')
  const prompt = document.createElement('p')
  const choices = document.createElement('div')
  const actions = document.createElement('div')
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
  selected.setAttribute('role', 'status')
  selected.className = 'wrangler-selected'
  ending.dataset.testid = 'ending'
  ending.className = 'wrangler-ending'
  ending.setAttribute('role', 'status')
  message.className = 'wrangler-message'
  feedback.className = 'wrangler-feedback'
  fallback.append(prompt, choices, actions)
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

  function frame(state: FilmPlayerViewState, video: HTMLVideoElement | undefined, timed: boolean, reducedMotion: boolean): InteractionFrame {
    const { width, height } = root.getBoundingClientRect()
    const rects = video && getVideoRects({ width, height }, { width: video.videoWidth, height: video.videoHeight }, fit)
    const visible = rects?.visibleVideoRect
    if (visible) {
      const clipInset = `${visible.y}px ${Math.max(0, width - visible.x - visible.width)}px ${Math.max(0, height - visible.y - visible.height)}px ${visible.x}px`
      if (defaults.style.inset !== clipInset) defaults.style.inset = clipInset
    } else if (defaults.style.inset) {
      defaults.style.removeProperty('inset')
    }
    const viewport = {
      width, height, pixelRatio: document.defaultView?.devicePixelRatio ?? 1,
      ...rects,
    }
    return {
      options: timed ? state.film?.options.map(({ id, label }) => ({ edgeId: id, label })) ?? [] : [],
      actions: timed ? state.film?.actions.map(({ id, label }) => ({ actionId: id, label })) ?? [] : [],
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
  ) {
    const { film } = state
    const options = film?.options ?? []
    const availableActions = film?.actions ?? []
    const defaultVisible = !usePlugin && showDefault && Boolean(options.length || availableActions.length)
    const selectedText = film?.pendingChoice ? labels.selectedChoice(film.pendingChoice.label) : undefined
    root.setAttribute('aria-label', node?.name ?? 'Film')
    plugin.hidden = !usePlugin
    fallback.hidden = !defaultVisible
    setText(selected, selectedText)
    setText(ending, keepEndingOutside ? undefined : film?.ending)
    setText(message, !film ? labels.emptyStage : undefined)
    feedback.setAttribute('role', state.mediaStatus === 'blocked' ? 'status' : 'alert')
    setText(feedback, state.mediaStatus === 'failed' ? labels.mediaFailed
      : state.mediaStatus === 'blocked' ? labels.autoplayBlocked
        : film?.diagnostic ? labels.diagnostic(film.diagnostic.code) : undefined)

    const token = film?.visitToken
    const controlKey = JSON.stringify([defaultVisible, postClip, node?.prompt, node?.choiceStyle, options, availableActions])
    if (previousControls === controlKey && previousToken?.runId === token?.runId && previousToken?.visit === token?.visit) return
    previousToken = token
    previousControls = controlKey
    choices.replaceChildren()
    actions.replaceChildren()
    if (!defaultVisible) return
    setText(prompt, node?.prompt)
    choices.hidden = options.length === 0
    actions.hidden = availableActions.length === 0
    choices.setAttribute('aria-label', postClip ? labels.postClipChoices ?? labels.choices : labels.choices)
    choices.dataset.choiceStyle = node?.choiceStyle ?? 'list'
    options.forEach(({ id, label }, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.edgeId = id
      button.textContent = label.trim() || labels.unnamedChoice(index + 1)
      button.onclick = () => { dispatch({ type: 'choose', edgeId: id }) }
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
  }

  return { root, media, plugin, createVideo, frame, present }
}
