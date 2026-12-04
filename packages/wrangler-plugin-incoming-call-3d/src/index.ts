import type {
  InteractionChoiceFrame, InteractionFollowUpView, InteractionFrame, InteractionSettlementFrame, PluginMountContext, WranglerInteractionPlugin,
} from '@dreamloom/wrangler-plugin-sdk'
import { callControls, displayHeight, displayWidth, drawDisplay, responseRect, type CallLabels } from './display.js'
import { createHandset } from './handset.js'

type IncomingCallConfig = {
  callerName: string
  avatarText: string
  leftEdgeId: string
  rightEdgeId: string
  callAudioRef?: string
}

const loweringDurationMs = 550
const connectedLabels: CallLabels = { decline: undefined, answer: undefined }

const style = `
[data-wrangler-phone-3d] {
  position: absolute;
  pointer-events: none;
}
[data-wrangler-phone-3d] canvas {
  display: block;
  width: 100%;
  height: 100%;
  filter: drop-shadow(12px 14px 15px rgb(0 0 0 / .63));
}
[data-wrangler-phone-3d] button {
  position: absolute;
  transform: translate(-50%, -50%);
  pointer-events: auto;
  border: 0;
  border-radius: 40%;
  color: transparent;
  background: transparent;
  cursor: pointer;
}
[data-wrangler-phone-3d] button:focus-visible {
  outline: 2px solid #e0faff;
  outline-offset: 1px;
}
`

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function parseConfig(input: unknown): IncomingCallConfig {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError('The 3D incoming-call configuration must be an object.')
  }
  const { callerName, avatarText, leftEdgeId, rightEdgeId, callAudioRef } = input as Record<string, unknown>
  if (!isText(callerName) || !isText(avatarText) || !isText(leftEdgeId) || !isText(rightEdgeId) || leftEdgeId === rightEdgeId) {
    throw new TypeError('The 3D handset requires callerName, avatarText, and two distinct choice IDs.')
  }
  if (callAudioRef !== undefined && !isText(callAudioRef)) throw new TypeError('The 3D handset callAudioRef must be text.')
  return { callerName, avatarText, leftEdgeId, rightEdgeId, ...(isText(callAudioRef) && { callAudioRef }) }
}

function mount({ container, config, dispatch, runtimes, prepareAudio }: PluginMountContext<IncomingCallConfig>) {
  if (!runtimes.three) throw new Error('The 3D handset requires the Three.js runtime.')
  const document = container.ownerDocument
  const root = document.createElement('div')
  root.setAttribute('data-wrangler-phone-3d', '')
  root.hidden = true
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', `${config.callerName}的来电`)
  const stylesheet = document.createElement('style')
  stylesheet.textContent = style
  const canvas = document.createElement('canvas')
  canvas.dataset.testid = 'call-phone-3d'
  canvas.setAttribute('aria-hidden', 'true')
  const display = document.createElement('canvas')
  display.width = displayWidth
  display.height = displayHeight
  const context = display.getContext('2d')
  if (!context) throw new Error('The handset display requires a Canvas 2D context.')
  const handset = createHandset(runtimes.three, canvas, display)
  const listeners = new AbortController()
  if (config.callAudioRef) prepareAudio?.(config.callAudioRef)

  root.append(stylesheet, canvas)
  const controls = ([
    ['decline', config.leftEdgeId], ['answer', config.rightEdgeId],
  ] as const).map(([control, edgeId]) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.hidden = true
    button.addEventListener('click', () => {
      if (!root.hidden && !button.hidden) dispatch({ type: 'choose', edgeId })
    }, { signal: listeners.signal })
    root.append(button)
    return { control, edgeId, button }
  })
  container.append(root)

  let openedAtMs: number | undefined
  let connected = false
  let replyKey = ''
  let replyButtons: HTMLButtonElement[] = []
  let focusReply = false
  let previous: {
    width: number
    height: number
    ratio: number
    seconds: number
    reducedMotion: boolean
    labels: CallLabels
  } | undefined

  function layout(viewport: InteractionFrame['viewport']) {
    const bounds = viewport.visibleVideoRect ?? { x: 0, y: 0, width: viewport.width, height: viewport.height }
    const width = Math.floor(Math.min(bounds.width, bounds.height * 0.82))
    const height = Math.floor(bounds.height)
    if (width < 1 || height < 1) return undefined
    root.style.left = `${bounds.x + (bounds.width - width) / 2}px`
    root.style.top = `${bounds.y}px`
    root.style.width = `${width}px`
    root.style.height = `${height}px`
    return { width, height, ratio: Math.min(1.75, viewport.pixelRatio) }
  }

  function position(button: HTMLButtonElement, bounds: { x: number; y: number; width: number; height: number }) {
    button.style.left = `${bounds.x}px`
    button.style.top = `${bounds.y}px`
    button.style.width = `${bounds.width}px`
    button.style.height = `${bounds.height}px`
  }

  function setReplies(followUp: InteractionFollowUpView | undefined) {
    const key = followUp ? JSON.stringify(followUp) : ''
    if (replyKey === key) return
    replyKey = key
    for (const button of replyButtons) button.remove()
    replyButtons = (followUp?.options ?? []).map(({ id, label }) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.onclick = () => { dispatch({ type: 'respond', optionId: id }) }
      root.append(button)
      return button
    })
    drawDisplay(context!, config, connectedLabels, true, followUp)
    handset.updateDisplay()
  }

  return {
    get supportsFollowUp() { return replyButtons.length > 0 },
    update(frame: InteractionFrame) {
      if (connected) {
        setReplies(frame.followUp && frame.followUp.options.length <= 4 ? frame.followUp : undefined)
        const size = layout(frame.viewport)
        if (!size) return
        handset.render(size.width, size.height, size.ratio, previous?.seconds ?? 0, frame.reducedMotion, 0, true)
        replyButtons.forEach((button, index) => position(button, handset.projectDisplayRect(responseRect(index, replyButtons.length))))
        if (focusReply && replyButtons[0]) {
          replyButtons[0].focus({ preventScroll: true })
          focusReply = false
        }
        return
      }
      if (frame.actions.length || frame.options.some(({ edgeId }) => edgeId !== config.leftEdgeId && edgeId !== config.rightEdgeId)) {
        throw new Error('The 3D handset cannot represent every active interaction.')
      }
      root.hidden = frame.options.length === 0
      if (root.hidden) return

      const size = layout(frame.viewport)
      if (!size) return
      const { width, height, ratio } = size

      openedAtMs ??= frame.mediaTimeMs
      const { reducedMotion } = frame
      const seconds = reducedMotion ? 0 : Math.max(0, frame.mediaTimeMs - openedAtMs) / 1000
      const labels: CallLabels = { decline: undefined, answer: undefined }
      for (const { control, edgeId, button } of controls) {
        const option = frame.options.find((candidate) => candidate.edgeId === edgeId)
        const label = option && (option.label.trim() || callControls[control].label)
        labels[control] = label
        button.hidden = label === undefined
        if (label !== undefined && button.textContent !== label) button.textContent = label
      }

      const displayChanged = !previous || labels.decline !== previous.labels.decline || labels.answer !== previous.labels.answer
      if (displayChanged) {
        drawDisplay(context, config, labels)
        handset.updateDisplay()
      }
      if (!displayChanged && previous && width === previous.width && height === previous.height
        && ratio === previous.ratio && seconds === previous.seconds && reducedMotion === previous.reducedMotion) return

      handset.render(width, height, ratio, seconds, reducedMotion)
      for (const { control, button } of controls) {
        position(button, handset.projectControl(control))
      }
      previous = { width, height, ratio, seconds, reducedMotion, labels }
    },
    afterChoice({ intent, hasFollowUp, playAudio }: InteractionChoiceFrame & { intent: { type: 'choose'; edgeId: string } }) {
      const legacyAudio = intent.edgeId === config.rightEdgeId ? config.callAudioRef : undefined
      if (!hasFollowUp && !legacyAudio) return
      connected = true
      focusReply = hasFollowUp === true && root.contains(document.activeElement)
      for (const { button } of controls) button.hidden = true
      root.setAttribute('aria-label', `与${config.callerName}通话中`)
      drawDisplay(context, config, connectedLabels, true)
      handset.updateDisplay()
      if (!hasFollowUp && legacyAudio) return playAudio(legacyAudio)
    },
    settle(frame: InteractionSettlementFrame) {
      if (!previous || frame.reducedMotion || frame.elapsedMs >= loweringDurationMs) return true
      const size = layout(frame.viewport)
      if (!size) return true
      for (const { button } of controls) button.hidden = true
      setReplies(undefined)
      const progress = frame.elapsedMs / loweringDurationMs
      handset.render(size.width, size.height, size.ratio, previous.seconds, previous.reducedMotion, progress, connected)
      canvas.style.opacity = String(1 - progress ** 2)
      return false
    },
    dispose() {
      listeners.abort()
      handset.dispose()
      root.remove()
    },
  }
}

export default {
  apiVersion: 1,
  supportedTemplates: ['choice', 'choice-with-follow-up'],
  parseConfig,
  renderer: { mount },
} satisfies WranglerInteractionPlugin<IncomingCallConfig>
