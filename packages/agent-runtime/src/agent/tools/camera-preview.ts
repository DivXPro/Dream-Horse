import { cameraAgentInputs, CameraAgentError, parseCameraAgentResult, type CameraAgentCommand, type CameraAgentExecutor } from '@dreamloom/script-core'
import { tool, type Tool, type UserModelMessage } from 'ai'
import type { AgentLocale } from '../../i18n/locale.js'
import { cameraStudioErrorResult, cameraStudioPreviewDescription } from './camera-studio.js'
import type { AgentToolMetadata } from './metadata.js'

const previewContextFrames = 8
type PreviewInput = Omit<Extract<CameraAgentCommand, { type: 'previewFrames' }>, 'type'>

export function createCameraPreviewTurn(execute: CameraAgentExecutor, locale: AgentLocale): {
  tool: Tool<PreviewInput>
  readonly hasFrames: boolean
  modelMessage(): UserModelMessage | undefined
  clear(): void
} {
  const previews: Exclude<UserModelMessage['content'], string>[] = []
  const preview = tool({
    description: cameraStudioPreviewDescription(locale),
    inputSchema: cameraAgentInputs.previewFrames,
    metadata: { impact: 'read', resource: 'camera-studio' } satisfies AgentToolMetadata,
    async execute(input, { abortSignal }) {
      const count = input.timesMs?.length ?? 1
      try {
        const result = parseCameraAgentResult(await execute({ type: 'previewFrames', ...input }, abortSignal))
        if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
        if (result.type !== 'previewFrames' || result.sceneId !== input.sceneId || result.frames.length !== count ||
          (input.cameraId && result.cameraId !== input.cameraId) || (input.view && result.cameraId !== null) ||
          input.timesMs?.some((timeMs, index) => Math.abs(timeMs - result.frames[index]!.timeMs) > 1e-6)) {
          throw new CameraAgentError('COMMAND_FAILED')
        }

        previews.push(...result.frames.map(({ timeMs, data }): Exclude<UserModelMessage['content'], string> => [
          { type: 'text', text: `Camera Studio — ${result.sceneId}, ${result.cameraId ?? 'Agent camera'}, ${timeMs} ms` },
          { type: 'file', mediaType: 'image/png', data: new Uint8Array(data) },
        ]))
        previews.splice(0, Math.max(0, previews.length - previewContextFrames))
        return { sceneId: result.sceneId, cameraId: result.cameraId, timesMs: result.frames.map(({ timeMs }) => timeMs) }
      } catch (error) {
        return cameraStudioErrorResult(error, locale)
      }
    },
  })
  return {
    tool: preview,
    get hasFrames() { return previews.length > 0 },
    modelMessage(): UserModelMessage | undefined {
      if (previews.length === 0) return undefined
      // Providers handle images in user content. JSON tool receipts remain safe to persist.
      return { role: 'user', content: previews.flat() }
    },
    clear() { previews.length = 0 },
  }
}
