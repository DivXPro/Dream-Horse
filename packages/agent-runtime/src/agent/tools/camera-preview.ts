import { cameraAgentInputs, CameraAgentError, parseCameraAgentResult, type CameraAgentCommand, type CameraAgentExecutor } from '@dreamloom/script-core'
import { tool, type Tool, type UserModelMessage } from 'ai'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import { cameraStudioErrorResult, cameraStudioPreviewDescription } from './camera-studio.js'
import type { AgentToolMetadata } from './metadata.js'

const framesPerTurn = 8
type PreviewInput = Omit<Extract<CameraAgentCommand, { type: 'previewFrames' }>, 'type'>

export function createCameraPreviewTurn(execute: CameraAgentExecutor, locale: AgentLocale): {
  tool: Tool<PreviewInput>
  readonly hasFrames: boolean
  modelMessage(): UserModelMessage | undefined
  clear(): void
} {
  const imageParts: Exclude<UserModelMessage['content'], string> = []
  let available = framesPerTurn
  const preview = tool({
    description: cameraStudioPreviewDescription(locale),
    inputSchema: cameraAgentInputs.previewFrames,
    metadata: { impact: 'read', resource: 'camera-studio' } satisfies AgentToolMetadata,
    async execute(input, { abortSignal }) {
      const count = input.timesMs?.length ?? 1
      if (count > available) {
        return { error: { code: 'PREVIEW_LIMIT_REACHED', message: pick({
          'zh-CN': `本轮还可查看 ${available} 帧。请减少取样点，或在下一轮继续检查。`,
          en: `This turn can capture ${available} more frames. Request fewer samples or continue in another turn.`,
        }, locale) } }
      }
      available -= count
      try {
        const result = parseCameraAgentResult(await execute({ type: 'previewFrames', ...input }, abortSignal))
        if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
        if (result.type !== 'previewFrames' || result.sceneId !== input.sceneId || result.frames.length !== count ||
          (input.cameraId && result.cameraId !== input.cameraId) || (input.view && result.cameraId !== null) ||
          input.timesMs?.some((timeMs, index) => Math.abs(timeMs - result.frames[index]!.timeMs) > 1e-6)) {
          throw new CameraAgentError('COMMAND_FAILED')
        }

        imageParts.push(...result.frames.flatMap(({ timeMs, data }) => [
          { type: 'text', text: `Camera Studio — ${result.sceneId}, ${result.cameraId ?? 'Agent camera'}, ${timeMs} ms` } as const,
          { type: 'file', mediaType: 'image/png', data: new Uint8Array(data) } as const,
        ]))
        return { sceneId: result.sceneId, cameraId: result.cameraId, timesMs: result.frames.map(({ timeMs }) => timeMs) }
      } catch (error) {
        available += count
        return cameraStudioErrorResult(error, locale)
      }
    },
  })
  return {
    tool: preview,
    get hasFrames() { return imageParts.length > 0 },
    modelMessage(): UserModelMessage | undefined {
      if (imageParts.length === 0) return undefined
      // Providers handle images in user content. JSON tool receipts remain safe to persist.
      return { role: 'user', content: [...imageParts] }
    },
    clear() { imageParts.length = 0 },
  }
}
