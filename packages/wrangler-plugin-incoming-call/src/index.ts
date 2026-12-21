import {
  resizeCanvas,
  type GsapTimeline,
  type InteractionFrame,
  type PluginMountContext,
  type WranglerInteractionPlugin,
} from '@dreamloom/wrangler-plugin-sdk'
import { cardHeight, cardWidth, drawIncomingCall } from './draw.js'
import { style } from './style.js'

type IncomingCallConfig = {
  callerName: string
  avatarText: string
  leftEdgeId: string
  rightEdgeId: string
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function parseConfig(input: unknown): IncomingCallConfig {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError('The incoming-call configuration must be an object.')
  }
  const { callerName, avatarText, leftEdgeId, rightEdgeId } = input as Record<string, unknown>
  if (!isText(callerName) || !isText(avatarText) || !isText(leftEdgeId) || !isText(rightEdgeId) || leftEdgeId === rightEdgeId) {
    throw new TypeError('The incoming-call plugin requires callerName, avatarText, and two distinct choice IDs.')
  }
  return { callerName, avatarText, leftEdgeId, rightEdgeId }
}

function mount({ container, config, dispatch, runtimes }: PluginMountContext<IncomingCallConfig>) {
  const gsap = runtimes.gsap
  if (!gsap) throw new Error('The incoming-call plugin requires the GSAP runtime.')

  const document = container.ownerDocument
  const root = document.createElement('div')
  root.dataset.wranglerIncomingCall = ''
  root.hidden = true
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', '来电选项')
  const stylesheet = document.createElement('style')
  stylesheet.textContent = style
  const card = document.createElement('div')
  card.className = 'canvas-call-card'
  card.dataset.testid = 'call-canvas-card'
  const canvas = document.createElement('canvas')
  canvas.dataset.testid = 'call-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  const drawing = canvas.getContext('2d')
  if (!drawing) throw new Error('The incoming-call plugin requires a Canvas 2D context.')
  const heading = document.createElement('h2')
  heading.className = 'canvas-call-heading'
  heading.textContent = config.callerName
  const actions = document.createElement('div')
  actions.className = 'canvas-call-actions'
  card.append(canvas, heading, actions)
  root.append(stylesheet, card)

  const stillEntrance = { opacity: 1, offsetY: 0 }
  const stillPulse = { progress: 0, glow: 0.55 }
  const entrance = { opacity: 0, offsetY: 6 }
  const pulse = { ...stillPulse }
  const listeners = new AbortController()
  const timelines: GsapTimeline[] = []
  const animateIn = gsap.timeline({ paused: true })
  timelines.push(animateIn)
  let animatePulse: GsapTimeline
  try {
    animateIn.to(entrance, { ...stillEntrance, duration: 0.25, ease: 'power2.out' })
    animatePulse = gsap.timeline({ paused: true, repeat: -1, yoyo: true })
    timelines.push(animatePulse)
    animatePulse.to(pulse, { progress: 1, glow: 0.73, duration: 1.1, ease: 'sine.inOut' })
    container.append(root)
  } catch (error) {
    for (const timeline of timelines) timeline.kill()
    throw error
  }

  function mountChoice(edgeId: string, column: number) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.edgeId = edgeId
    button.style.gridColumn = String(column)
    button.hidden = true
    button.addEventListener('click', () => {
      if (!button.hidden) dispatch({ type: 'choose', edgeId })
    }, { signal: listeners.signal })
    actions.append(button)
    return (frame: InteractionFrame) => {
      const option = frame.options.find((option) => option.edgeId === edgeId)
      button.hidden = option === undefined
      const label = option && (option.label.trim() || (column === 1 ? '拒接' : '接听'))
      if (label !== undefined && label !== button.textContent) button.textContent = label
      return label
    }
  }

  const leftChoice = mountChoice(config.leftEdgeId, 1)
  const rightChoice = mountChoice(config.rightEdgeId, 2)
  let openedAtMs: number | undefined

  return {
    update(frame: InteractionFrame) {
      if (frame.actions.length > 0
        || frame.options.some(({ edgeId }) => edgeId !== config.leftEdgeId && edgeId !== config.rightEdgeId)) {
        throw new Error('The incoming-call plugin cannot represent every active interaction.')
      }
      const labels = { left: leftChoice(frame), right: rightChoice(frame) }
      root.hidden = labels.left === undefined && labels.right === undefined
      if (root.hidden) return

      openedAtMs ??= frame.mediaTimeMs
      const seconds = frame.reducedMotion ? 0 : Math.max(0, frame.mediaTimeMs - openedAtMs) / 1000
      if (!frame.reducedMotion) {
        animateIn.totalTime(seconds, true)
        animatePulse.totalTime(seconds, true)
      }
      const position = frame.reducedMotion ? stillEntrance : entrance
      const ring = frame.reducedMotion ? stillPulse : pulse
      const { viewport } = frame
      const bounds = viewport.visibleVideoRect ?? { x: 0, y: 0, width: viewport.width, height: viewport.height }
      const width = Math.min(cardWidth, bounds.width * 0.86, bounds.height * 0.9 * cardWidth / cardHeight)
      const height = width * cardHeight / cardWidth
      card.style.width = `${width}px`
      card.style.left = `${bounds.x + bounds.width / 2}px`
      card.style.top = `${bounds.y + bounds.height / 2 + position.offsetY}px`
      resizeCanvas(canvas, { ...viewport, width, height })
      drawIncomingCall(drawing, config, labels, { opacity: position.opacity, ...ring })
      canvas.dataset.animationTime = String(seconds)
    },
    dispose() {
      listeners.abort()
      for (const timeline of timelines) timeline.kill()
      root.remove()
    },
  }
}

export default {
  apiVersion: 1,
  supportedTemplates: ['choice'],
  parseConfig,
  renderer: { mount },
} satisfies WranglerInteractionPlugin<IncomingCallConfig>
