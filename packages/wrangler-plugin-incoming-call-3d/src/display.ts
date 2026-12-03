export const displayWidth = 420
export const displayHeight = 900

export const callControls = {
  decline: { x: 109, y: 682, radius: 46, color: '#e44555', highlight: '#fa626c', label: '拒接' },
  answer: { x: 311, y: 682, radius: 46, color: '#1ab46d', highlight: '#28d087', label: '接听' },
} as const
export type CallControl = keyof typeof callControls
export type CallLabels = Record<CallControl, string | undefined>

export function responseRect(index: number, count: number) {
  const pitch = Math.min(87, 270 / count)
  return { x: 42, y: 558 + (270 - count * pitch) / 2 + index * pitch, width: 336, height: pitch - 10 }
}

function disk(context: CanvasRenderingContext2D, x: number, y: number, radius: number, fill: string | CanvasGradient) {
  context.fillStyle = fill
  context.beginPath()
  context.arc(x, y, radius, 0, Math.PI * 2)
  context.fill()
}

function pill(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, fill: string) {
  context.fillStyle = fill
  context.beginPath()
  context.roundRect(x, y, width, height, height / 2)
  context.fill()
}

function text(context: CanvasRenderingContext2D, value: string, x: number, y: number, font: string, fill: string, maxWidth = 350) {
  context.font = `${font} system-ui, sans-serif`
  context.textBaseline = 'middle'
  context.textAlign = 'center'
  context.fillStyle = fill
  context.fillText(value, x, y, maxWidth)
}

function drawStatusBar(context: CanvasRenderingContext2D) {
  text(context, '23:47', 66, 42, '650 23px', '#eef4ff')
  const bars = [6, 10, 14, 18]
  bars.forEach((height, index) => pill(context, 325 + index * 6, 49 - height, 4, height, '#e6edf8'))
  pill(context, 358, 33, 28, 15, '#7f8da1')
  pill(context, 361, 36, 21, 9, '#edf3fc')
  pill(context, 387, 38, 2, 5, '#a3b2c6')
  pill(context, 165, 27, 90, 30, '#040609')
  pill(context, 187, 40, 34, 3, '#1e2731')
  disk(context, 239, 42, 6, '#101c29')
  disk(context, 240, 41, 2, '#42607c')
  pill(context, 150, 874, 120, 4, '#a1afbc')
}

function drawControl(context: CanvasRenderingContext2D, control: CallControl, label: string) {
  const { x, y, radius, color, highlight } = callControls[control]
  const surface = context.createLinearGradient(x, y - radius, x, y + radius)
  surface.addColorStop(0, highlight)
  surface.addColorStop(1, color)
  disk(context, x, y, radius, surface)

  context.save()
  context.translate(x, y)
  context.rotate(control === 'decline' ? -Math.PI / 4 : Math.PI / 3)
  context.fillStyle = '#fff'
  context.beginPath()
  context.moveTo(-27, 1)
  context.bezierCurveTo(-25, -18, 25, -18, 27, 1)
  context.quadraticCurveTo(28, 8, 20, 9)
  context.lineTo(13, 8)
  context.quadraticCurveTo(9, 7, 10, 0)
  context.quadraticCurveTo(0, -7, -10, 0)
  context.quadraticCurveTo(-9, 7, -13, 8)
  context.lineTo(-20, 9)
  context.quadraticCurveTo(-28, 8, -27, 1)
  context.fill()
  context.restore()
  text(context, label, x, y + 72, '550 26px', '#f0f5ff', 155)
}

export function drawDisplay(
  context: CanvasRenderingContext2D, config: { callerName: string; avatarText: string }, labels: CallLabels,
  connected = false, followUp?: InteractionFollowUpView,
) {
  const ambient = context.createLinearGradient(40, 0, 360, displayHeight)
  ambient.addColorStop(0, '#24374a')
  ambient.addColorStop(0.58, '#152739')
  ambient.addColorStop(1, '#080e19')
  context.fillStyle = ambient
  context.fillRect(0, 0, displayWidth, displayHeight)

  const bloom = context.createRadialGradient(38, 214, 10, 120, 261, 330)
  bloom.addColorStop(0, '#446c875e')
  bloom.addColorStop(1, '#446c8700')
  context.fillStyle = bloom
  context.fillRect(0, 0, displayWidth, displayHeight)

  drawStatusBar(context)
  const avatar = context.createLinearGradient(133, 199, 281, 351)
  avatar.addColorStop(0, '#66839a')
  avatar.addColorStop(1, '#283b51')
  disk(context, 210, 278, 79, '#8ba8bf54')
  disk(context, 210, 278, 76, avatar)
  text(context, config.avatarText, 210, 283, '500 60px', '#eff7ff', 108)
  text(context, config.callerName, 210, 417, '650 52px', '#f5f8ff')
  if (connected) disk(context, 145, 469, 5, '#5beca5')
  text(context, connected ? '通话中' : '手机来电', 210, 469, '450 25px', '#c2d2e4')
  if (labels.decline !== undefined) drawControl(context, 'decline', labels.decline)
  if (labels.answer !== undefined) drawControl(context, 'answer', labels.answer)
  if (followUp?.prompt) text(context, followUp.prompt, 210, 532, '550 25px', '#f2f8ff')
  followUp?.options.forEach(({ label }, index) => {
    const { x, y, width, height } = responseRect(index, followUp.options.length)
    pill(context, x, y, width, height, '#4c7294')
    pill(context, x + 2, y + 2, width - 4, height - 4, '#253c53')
    text(context, label, x + width / 2, y + height / 2, '600 27px', '#f5faff', width - 28)
  })

  const gloss = context.createLinearGradient(84, 150, 350, 360)
  gloss.addColorStop(0, '#c7edff00')
  gloss.addColorStop(0.48, '#c7edff13')
  gloss.addColorStop(0.51, '#c7edff00')
  context.fillStyle = gloss
  context.fillRect(0, 0, displayWidth, displayHeight)
}
import type { InteractionFollowUpView } from '@dreamloom/wrangler-plugin-sdk'
