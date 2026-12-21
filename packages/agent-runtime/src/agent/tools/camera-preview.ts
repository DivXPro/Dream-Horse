import { cameraAgentInputs, CameraAgentError, parseCameraAgentResult, type CameraAgentCommand, type CameraAgentExecutor } from '@dreamloom/script-core'
import { cameraPreviewCaptureSize } from '@dreamloom/script-core/camera-agent'
import { tool, type Tool, type UserModelMessage } from 'ai'
import type { AgentLocale } from '../../i18n/locale.js'
import { cameraStudioErrorResult, cameraStudioPreviewDescription } from './camera-studio.js'
import type { AgentToolMetadata } from './metadata.js'

type PreviewInput = Omit<Extract<CameraAgentCommand, { type: 'previewFrames' }>, 'type'>
type PreviewEncoding = 'jpeg' | 'webp'

async function previewImage(data: ArrayBuffer, encoding: PreviewEncoding | undefined, acceptsPng: boolean, observe?: string) {
  if (encoding) {
    try {
      const { createCanvas, loadImage } = await import('@napi-rs/canvas')
      const image = await loadImage(Buffer.from(data))
      const scale = observe ? 1 : Math.min(1, cameraPreviewCaptureSize.width / image.width, cameraPreviewCaptureSize.height / image.height)
      const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)))
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
      const compressed = await canvas.encode(encoding, 72)
      if (!acceptsPng || compressed.byteLength < data.byteLength) {
        return { type: 'file' as const, mediaType: `image/${encoding}`, data: new Uint8Array(compressed) }
      }
    } catch {
      if (!acceptsPng) throw new CameraAgentError('PREVIEW_UNAVAILABLE')
    }
  }
  return { type: 'file' as const, mediaType: 'image/png', data: new Uint8Array(data) }
}

export function createCameraPreviewTurn(
  execute: CameraAgentExecutor,
  locale: AgentLocale,
  supportedMediaTypes: readonly string[] = ['image/png'],
): {
  tool: Tool<PreviewInput>
  readonly hasFrames: boolean
  modelMessage(): UserModelMessage | undefined
  clear(): void
} | undefined {
  const acceptsPng = supportedMediaTypes.includes('image/png')
  const encoding = supportedMediaTypes.includes('image/jpeg') ? 'jpeg'
    : supportedMediaTypes.includes('image/webp') ? 'webp' : undefined
  if (!acceptsPng && !encoding) return undefined

  let sequence = 0
  let latest: { sequence: number; message?: UserModelMessage } = { sequence }
  const preview = tool({
    description: cameraStudioPreviewDescription(locale),
    inputSchema: cameraAgentInputs.previewFrames,
    metadata: { impact: 'read', resource: 'camera-studio' } satisfies AgentToolMetadata,
    async execute(input, { abortSignal }) {
      const captureSequence = ++sequence
      const count = input.timesMs?.length ?? 1
      try {
        const command = { type: 'previewFrames' as const, ...input }
        const result = parseCameraAgentResult(await execute(command, abortSignal), command)
        if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
        if (result.type !== 'previewFrames' || result.sceneId !== input.sceneId || result.frames.length !== count ||
          (input.cameraId && result.cameraId !== input.cameraId) || ((input.view || input.observe) && result.cameraId !== null) ||
          input.timesMs?.some((timeMs, index) => Math.abs(timeMs - result.frames[index]!.timeMs) > 1e-6)) {
          throw new CameraAgentError('COMMAND_FAILED')
        }

        const { timeMs, data } = result.frames.at(-1)!
        const image = await previewImage(data, encoding, acceptsPng, input.observe)
        if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
        if (captureSequence > latest.sequence) {
          latest = {
            sequence: captureSequence,
            message: { role: 'user', content: [
              { type: 'text', text: `Camera Studio — ${result.sceneId}, ${input.observe ?? result.cameraId ?? 'Agent camera'}, ${timeMs} ms` },
              image,
            ] },
          }
        }
        return { sceneId: result.sceneId, cameraId: result.cameraId, timesMs: result.frames.map(({ timeMs }) => timeMs) }
      } catch (error) {
        return cameraStudioErrorResult(error, locale)
      }
    },
  })
  return {
    tool: preview,
    get hasFrames() { return latest.message !== undefined },
    modelMessage() { return latest.message },
    clear() { latest = { sequence } },
  }
}
