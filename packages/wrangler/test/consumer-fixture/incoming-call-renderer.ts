import type {
  InteractionFrame,
  InteractionMountContext,
  InteractionRenderer,
  InteractionRendererHandle,
} from '@dreamloom/wrangler/web'

export type IncomingCallConfig = {
  callerName: string
  avatarText: string
  leftEdgeId: string
  rightEdgeId: string
}

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2)
  context.beginPath()
  context.moveTo(x + r, y)
  context.arcTo(x + width, y, x + width, y + height, r)
  context.arcTo(x + width, y + height, x, y + height, r)
  context.arcTo(x, y + height, x, y, r)
  context.arcTo(x, y, x + width, y, r)
  context.closePath()
}

function drawPhoneIcon(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  declined: boolean,
) {
  context.save()
  context.translate(x, y)
  if (declined) context.rotate(Math.PI * 0.78)
  context.beginPath()
  context.moveTo(-7, -6)
  context.bezierCurveTo(-9, -2, -4, 4, 0, 6)
  context.bezierCurveTo(4, 8, 8, 5, 8, 2)
  context.lineTo(5, 1)
  context.bezierCurveTo(3, 0, 2, -2, 2, -4)
  context.lineTo(5, -6)
  context.bezierCurveTo(4, -8, 1, -8, -1, -7)
  context.closePath()
  context.fillStyle = '#f2faf7'
  context.fill()
  context.restore()
}

function drawIncomingCall(
  canvas: HTMLCanvasElement,
  config: Readonly<IncomingCallConfig>,
  leftLabel: string,
  rightLabel: string,
  elapsedMs: number,
  reduceMotion: boolean,
) {
  const context = canvas.getContext('2d')
  if (!context) return

  const width = 368
  const height = 172
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)

  const pulse = reduceMotion ? 0 : (elapsedMs % 2200) / 2200
  const glow = reduceMotion ? 0.55 : 0.55 + Math.sin(elapsedMs / 520) * 0.08

  context.save()
  context.shadowColor = 'rgb(0 0 0 / .5)'
  context.shadowBlur = 26
  context.shadowOffsetY = 12
  const panel = context.createLinearGradient(0, 0, width, height)
  panel.addColorStop(0, 'rgb(17 40 41 / .94)')
  panel.addColorStop(0.55, 'rgb(10 27 29 / .92)')
  panel.addColorStop(1, 'rgb(8 21 24 / .94)')
  roundedRect(context, 1, 1, width - 2, height - 2, 25)
  context.fillStyle = panel
  context.fill()
  context.restore()

  roundedRect(context, 1, 1, width - 2, height - 2, 25)
  const border = context.createLinearGradient(0, 0, width, height)
  border.addColorStop(0, 'rgb(218 255 246 / .34)')
  border.addColorStop(0.52, 'rgb(139 211 197 / .15)')
  border.addColorStop(1, 'rgb(218 255 246 / .08)')
  context.strokeStyle = border
  context.lineWidth = 1
  context.stroke()

  const sheen = context.createRadialGradient(56, 4, 0, 56, 4, 220)
  sheen.addColorStop(0, 'rgb(174 255 238 / .11)')
  sheen.addColorStop(1, 'rgb(174 255 238 / 0)')
  roundedRect(context, 1, 1, width - 2, height - 2, 25)
  context.fillStyle = sheen
  context.fill()

  context.save()
  context.strokeStyle = `rgb(137 255 219 / ${(1 - pulse) * 0.2})`
  context.lineWidth = 1.2
  context.beginPath()
  context.arc(45, 45, 28 + pulse * 16, 0, Math.PI * 2)
  context.stroke()
  context.restore()

  const avatar = context.createLinearGradient(24, 22, 67, 69)
  avatar.addColorStop(0, 'rgb(62 117 108)')
  avatar.addColorStop(1, 'rgb(27 68 65)')
  context.beginPath()
  context.arc(45, 45, 24, 0, Math.PI * 2)
  context.fillStyle = avatar
  context.fill()
  context.strokeStyle = 'rgb(218 255 246 / .26)'
  context.lineWidth = 1
  context.stroke()
  context.fillStyle = '#e0fff6'
  context.font = '600 18px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(config.avatarText, 45, 46)

  context.globalAlpha = glow
  context.fillStyle = '#8fe8cb'
  context.beginPath()
  context.arc(85, 30, 2.5, 0, Math.PI * 2)
  context.fill()
  context.globalAlpha = 1
  context.textAlign = 'left'
  context.textBaseline = 'middle'
  context.fillStyle = '#a9d9ca'
  context.font = '500 11px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  context.fillText('来 电', 94, 30)
  context.fillStyle = '#eefbf7'
  context.font = '600 24px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  context.fillText(config.callerName, 83, 56)

  function drawAction(
    actionContext: CanvasRenderingContext2D,
    x: number,
    label: string,
    kind: 'answer' | 'decline',
  ) {
    const y = 106
    const actionWidth = 155
    const actionHeight = 48
    actionContext.save()
    actionContext.shadowColor = kind === 'answer' ? 'rgb(52 133 84 / .28)' : 'rgb(0 0 0 / .32)'
    actionContext.shadowBlur = 18
    actionContext.shadowOffsetY = 6
    roundedRect(actionContext, x, y, actionWidth, actionHeight, 24)
    const fill = actionContext.createLinearGradient(x, y, x, y + actionHeight)
    if (kind === 'answer') {
      fill.addColorStop(0, 'rgb(54 108 72 / .98)')
      fill.addColorStop(1, 'rgb(36 78 53 / .98)')
    } else {
      fill.addColorStop(0, 'rgb(103 58 66 / .98)')
      fill.addColorStop(1, 'rgb(78 40 48 / .98)')
    }
    actionContext.fillStyle = fill
    actionContext.fill()
    actionContext.restore()

    roundedRect(actionContext, x, y, actionWidth, actionHeight, 24)
    actionContext.strokeStyle = kind === 'answer' ? 'rgb(121 183 134 / .67)' : 'rgb(176 105 114 / .6)'
    actionContext.lineWidth = 1
    actionContext.stroke()

    roundedRect(actionContext, x + 1, y + 1, actionWidth - 2, 17, 15)
    actionContext.fillStyle = 'rgb(255 255 255 / .045)'
    actionContext.fill()

    drawPhoneIcon(actionContext, x + 36, y + 24, kind === 'decline')
    actionContext.fillStyle = '#f3fbf8'
    actionContext.font = '600 14px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
    actionContext.textAlign = 'center'
    actionContext.textBaseline = 'middle'
    actionContext.fillText(label, x + 87, y + 24)
  }

  if (leftLabel) drawAction(context, 22, leftLabel, 'decline')
  if (rightLabel) drawAction(context, 191, rightLabel, 'answer')
}

export const incomingCallCanvasRenderer: InteractionRenderer<IncomingCallConfig> = {
  mount(context: InteractionMountContext<IncomingCallConfig>): InteractionRendererHandle {
    const root = document.createElement('div')
    root.className = 'canvas-call-card'
    root.dataset.testid = 'call-canvas-card'

    const canvas = document.createElement('canvas')
    canvas.className = 'call-canvas'
    canvas.dataset.testid = 'call-canvas'
    canvas.setAttribute('aria-hidden', 'true')

    const heading = document.createElement('h2')
    heading.className = 'sr-only'
    heading.textContent = context.config.callerName

    const actions = document.createElement('div')
    actions.className = 'canvas-call-actions'

    root.append(canvas, heading, actions)
    context.container.replaceChildren(root)

    let latestFrame: InteractionFrame | undefined
    let animationFrame = 0
    let updatedAt = performance.now()
    const listeners = new AbortController()
    const buttons = [context.config.leftEdgeId, context.config.rightEdgeId].map((edgeId, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.edgeId = edgeId
      button.style.gridColumn = String(index + 1)
      button.hidden = true
      button.addEventListener('click', () => context.dispatch({ type: 'choose', edgeId }), { signal: listeners.signal })
      actions.append(button)
      return { edgeId, button }
    })

    function labels(frame: InteractionFrame) {
      const left = frame.options.find(({ edgeId }) => edgeId === context.config.leftEdgeId)?.label ?? ''
      const right = frame.options.find(({ edgeId }) => edgeId === context.config.rightEdgeId)?.label ?? ''
      return { left, right }
    }

    function syncActions(frame: InteractionFrame) {
      for (const { edgeId, button } of buttons) {
        const option = frame.options.find((item) => item.edgeId === edgeId)
        button.hidden = !option
        if (option && button.textContent !== option.label) button.textContent = option.label
      }
    }

    function resize() {
      const bounds = canvas.getBoundingClientRect()
      const scale = Math.min(latestFrame?.viewport.pixelRatio ?? 1, 2.5)
      canvas.width = Math.max(1, Math.round(bounds.width * scale))
      canvas.height = Math.max(1, Math.round(bounds.height * scale))
      paint(performance.now())
    }

    function paint(now: number) {
      if (!latestFrame) return
      const { left, right } = labels(latestFrame)
      const elapsedMs = latestFrame.mediaTimeMs + (latestFrame.paused ? 0 : now - updatedAt)
      drawIncomingCall(
        canvas,
        context.config,
        left,
        right,
        elapsedMs,
        latestFrame.reducedMotion,
      )
    }

    function animate(now: number) {
      animationFrame = 0
      paint(now)
      if (latestFrame && !latestFrame.reducedMotion && !latestFrame.paused) animationFrame = requestAnimationFrame(animate)
    }

    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)

    return {
      update(frame) {
        const pixelRatioChanged = latestFrame?.viewport.pixelRatio !== frame.viewport.pixelRatio
        latestFrame = frame
        updatedAt = performance.now()
        syncActions(frame)
        if (pixelRatioChanged) resize()
        else paint(updatedAt)
        if (!animationFrame && !frame.reducedMotion && !frame.paused) animationFrame = requestAnimationFrame(animate)
      },
      dispose() {
        cancelAnimationFrame(animationFrame)
        listeners.abort()
        resizeObserver.disconnect()
        root.remove()
      },
    }
  },
}
