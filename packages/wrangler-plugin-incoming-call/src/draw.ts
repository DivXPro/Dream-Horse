export const cardWidth = 368
export const cardHeight = 172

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

export function drawIncomingCall(
  context: CanvasRenderingContext2D,
  identity: { callerName: string; avatarText: string },
  labels: { left: string | undefined; right: string | undefined },
  appearance: { opacity: number; progress: number; glow: number },
) {
  const { canvas } = context
  const width = cardWidth
  const height = cardHeight
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
  context.globalAlpha = appearance.opacity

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
  context.strokeStyle = `rgb(137 255 219 / ${(1 - appearance.progress) * 0.32})`
  context.lineWidth = 1.2
  context.beginPath()
  context.arc(45, 45, 28 + appearance.progress * 16, 0, Math.PI * 2)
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
  context.fillText(identity.avatarText, 45, 46, 38)

  context.globalAlpha = appearance.opacity * appearance.glow
  context.fillStyle = '#8fe8cb'
  context.beginPath()
  context.arc(85, 30, 2.5, 0, Math.PI * 2)
  context.fill()
  context.globalAlpha = appearance.opacity
  context.textAlign = 'left'
  context.textBaseline = 'middle'
  context.fillStyle = '#a9d9ca'
  context.font = '500 11px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  context.fillText('来 电', 94, 30)
  context.fillStyle = '#eefbf7'
  context.font = '600 24px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  context.fillText(identity.callerName, 83, 56, width - 105)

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
    actionContext.fillText(label, x + 87, y + 24, 88)
  }

  if (labels.left !== undefined) drawAction(context, 22, labels.left, 'decline')
  if (labels.right !== undefined) drawAction(context, 191, labels.right, 'answer')
}
