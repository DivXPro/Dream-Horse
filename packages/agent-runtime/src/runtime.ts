import { createId, SCRIPT_TASK_CONTROL_TOOL } from '@dreamloom/script-core'
import type { CameraAgentCapability, CameraAgentExecutor, DramaContentLanguage } from '@dreamloom/script-core'
import { convertToModelMessages, createUIMessageStream, safeValidateUIMessages, streamText, toUIMessageStream } from 'ai'
import type { UIMessage, UIMessageChunk } from 'ai'
import { resolveAgentAttachmentMessages } from './agent/attachments/message-conversion.js'
import type { OcrManager } from './agent/attachments/ocr/manager.js'
import type { PdfProgress } from './agent/attachments/pdf.js'
import { AgentAttachmentError } from './agent/attachments/types.js'
import type { AgentAttachmentLimits, AttachmentScope } from './agent/attachments/types.js'
import type { AgentLlmEnvConfig, AgentLlmProvider, AgentModelSelection } from './agent/llm/types.js'
import { buildAgentSystemPrompt, buildContentLanguageDirective, contextSectionHeader } from './agent/prompt.js'
import { injectAgentReferences, isAutoStoryboardRequest } from './agent/references.js'
import { loadAgentSkillDocument } from './agent/skills.js'
import { ScriptCommandError } from './agent/script-commands.js'
import { createScriptRunner } from './agent/script-runner.js'
import { attachScriptTaskToTranscript, createScriptTaskTurn } from './agent/script-task.js'
import { withStoryboardLightingReview } from './agent/storyboard-lighting-review.js'
import { apiValue } from './agent/tools/api.js'
import type { AgentApi } from './agent/tools/api.js'
import { createCameraPreviewTurn } from './agent/tools/camera-preview.js'
import { cameraStudioDirective } from './agent/tools/camera-studio.js'
import { buildAgentTools } from './agent/tools/registry.js'
import type { AssetCatalog } from './agent/tools/registry.js'
import type { AgentLocale } from './i18n/locale.js'
import { AGENT_PROFILE_PREFERENCE_KEY, parseAgentProfile } from './profile.js'
import { serialByKey } from './serial-by-key.js'

export type AgentSessionScope = AttachmentScope

export interface AgentTranscriptStore {
  getMessages(dramaId: string, userId: string, sessionId: string): Promise<UIMessage[] | null>
  putMessages(dramaId: string, userId: string, sessionId: string, messages: UIMessage[]): Promise<boolean>
}

export type AgentRuntimeOptions = {
  providers: () => AgentLlmEnvConfig | Promise<AgentLlmEnvConfig>
  skillsDir?: URL
  attachmentLimits?: Pick<AgentAttachmentLimits, 'maxPerMessage' | 'textInlineMaxBytes'>
  ocr?: OcrManager
}

export type AgentExecutionContext = {
  scope: AgentSessionScope
  agentApi: AgentApi
  listAssets: AssetCatalog
  locale: AgentLocale
  contentLanguage?: DramaContentLanguage
  onHistoryError?: (error: unknown) => void
}

export type AgentChatInput = AgentExecutionContext & {
  sessions: AgentTranscriptStore
  message: unknown
  regenerate?: boolean
  context?: string
  signal?: AbortSignal
  /** Model selected by the authenticated host for this request. */
  modelProvider?: AgentLlmProvider
  modelSelection?: AgentModelSelection | null
  /** Supplied by the desktop host for an authorized chat request. */
  cameraStudio?: CameraAgentCapability
}

export class AgentRequestError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message)
    this.name = 'AgentRequestError'
  }
}

export const agentModelUnavailable = () =>
  new AgentRequestError(400, 'AGENT_MODEL_UNAVAILABLE', 'the selected Agent model is unavailable')

export function selectAgentModel(config: AgentLlmEnvConfig, selection?: AgentModelSelection | null) {
  if (selection) {
    const provider = config.providers.get(selection.provider)
    if (!provider?.capabilities.models.includes(selection.model)) throw agentModelUnavailable()
    return { provider, modelId: selection.model }
  }
  const provider = config.defaultProvider ? config.providers.get(config.defaultProvider) : undefined
  return provider ? { provider, modelId: undefined } : undefined
}

const invalidMessage = (message: string) => new AgentRequestError(400, 'INVALID_BODY', message)
const MODEL_RESPONSE_TIMEOUT_MS = 60_000
const MODEL_TIMEOUT_CHUNK = { type: 'error', errorText: 'AGENT_MODEL_TIMEOUT' } as const

/** The host resolves and authorizes the scope before invoking the runtime. */
export function createAgentRuntime(options: AgentRuntimeOptions) {
  const { providers, skillsDir, ocr } = options
  const bindScriptTools = createScriptRunner()
  const writeSession = serialByKey()
  const scopeKey = ({ dramaId, userId, sessionId }: AgentSessionScope) => JSON.stringify([dramaId, userId, sessionId])

  function createTools(
    input: AgentExecutionContext & {
      storyboardReview?: { provider: AgentLlmProvider; modelId: string | undefined; signal: AbortSignal }
      importAttachmentReads?: ReturnType<typeof createScriptTaskTurn>['importAttachmentReads']
    },
    agentMessageId: string,
    instruction?: string,
    cameraStudio?: CameraAgentExecutor,
    onPdfProgress?: (progress: PdfProgress) => void,
  ) {
    const { scope, agentApi, listAssets, locale, contentLanguage } = input
    const execute = bindScriptTools({
      dramaId: scope.dramaId,
      agentApi,
      locale,
      agentMessageId,
      ...(instruction ? { instruction } : {}),
      onHistoryError: input.onHistoryError ?? ((error) => console.error('[agent] script history commit failed:', error)),
    })
    return buildAgentTools({
      agentApi,
      listAssets,
      locale,
      ...(input.storyboardReview && { autoStoryboard: true }),
      ...(contentLanguage ? { contentLanguage } : {}),
      ...(skillsDir ? { agentSkillsDir: skillsDir } : {}),
      ...(ocr ? {
        attachmentContext: {
          sessionId: scope.sessionId, ocr, ...(onPdfProgress ? { onPdfProgress } : {}),
          ...(input.importAttachmentReads ? { importAttachmentReads: input.importAttachmentReads } : {}),
        },
      } : {}),
      ...(cameraStudio ? { cameraStudio } : {}),
      executeScript: input.storyboardReview
        ? withStoryboardLightingReview(
            execute, input.storyboardReview.provider, scope, input.storyboardReview.signal, input.storyboardReview.modelId,
          )
        : execute,
    })
  }

  function withSessionWrite<Result>(scope: AgentSessionScope, write: () => Promise<Result>) {
    return writeSession(scopeKey(scope), write)
  }

  async function runChat(input: AgentChatInput, consume: (stream: ReadableStream<UIMessageChunk>) => Promise<void>): Promise<void> {
    const { scope, sessions, agentApi, locale, context, contentLanguage } = input
    const { dramaId, userId, sessionId } = scope
    const cameraStudio = input.cameraStudio?.(scope)
    await writeSession(scopeKey(scope), async () => {
      if (input.signal?.aborted) return
      const transcript = await sessions.getMessages(dramaId, userId, sessionId)
      if (transcript === null) throw new AgentRequestError(404, 'SESSION_NOT_FOUND', 'agent session not found')

      const selected = input.modelProvider
        ? { provider: input.modelProvider, modelId: undefined }
        : selectAgentModel(await providers(), input.modelSelection)
      if (input.signal?.aborted) return
      if (!selected) {
        throw new AgentRequestError(400, 'PROVIDER_NOT_CONFIGURED', 'no agent LLM provider is configured (set DEEPSEEK_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, KIMI_API_KEY, OPENCODE_GO_API_KEY or MAGPIE_API_KEY)')
      }
      const { provider, modelId } = selected
      const validation = await safeValidateUIMessages({ messages: [input.message] })
      const userMessage = validation.success ? validation.data[0] : undefined
      if (!userMessage?.id || userMessage.role !== 'user') throw invalidMessage('a valid user message is required')
      const branch = transcript.findIndex(({ id }) => id === userMessage.id)
      if (branch >= 0 && (
        transcript[branch]?.role !== 'user' ||
        (!input.regenerate && transcript.slice(branch + 1).some(({ role }) => role === 'user'))
      )) {
        throw invalidMessage('message does not start a valid conversation branch')
      }
      const turn = [...(branch < 0 ? transcript : transcript.slice(0, branch)), userMessage]
      const attachedSourceIds: string[] = []
      let messages
      try {
        const resolved = await resolveAgentAttachmentMessages(injectAgentReferences(turn), {
          agentApi,
          scope,
          limits: options.attachmentLimits ?? { maxPerMessage: 4, textInlineMaxBytes: 32 * 1024 },
          nativeFileMediaTypes: provider.capabilities.nativeFileMediaTypes ?? [],
          ...(ocr && {
            onChunkedAttachment: (messageId, attachmentId) => {
              if (messageId === userMessage.id) attachedSourceIds.push(attachmentId)
            },
          }),
        })
        messages = await convertToModelMessages(resolved)
      } catch (error) {
        if (error instanceof AgentAttachmentError) {
          throw new AgentRequestError(error.statusCode, error.code, error.message)
        }
        throw invalidMessage(error instanceof Error ? error.message : 'invalid messages')
      }
      if (input.signal?.aborted) return

      const preferences = apiValue(await agentApi.listPreferences(AGENT_PROFILE_PREFERENCE_KEY), locale)
      const profile = parseAgentProfile(preferences.find(({ key }) => key === AGENT_PROFILE_PREFERENCE_KEY)?.value)
      if (input.signal?.aborted) return

      const agentMessageId = createId('message')
      const instruction = userMessage.parts.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n').trim()
      const cameraPreview = cameraStudio && provider.capabilities.nativeFileMediaTypes?.includes('image/png')
        ? createCameraPreviewTurn(cameraStudio, locale) : undefined
      let reportPdfProgress: ((progress: PdfProgress) => void) | undefined
      const autoStoryboard = isAutoStoryboardRequest(userMessage.parts)
      const controller = new AbortController()
      const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal
      const modelTimeout = new DOMException('Agent model response timed out', 'TimeoutError')
      const modelTimedOut = () => controller.signal.reason === modelTimeout
      let modelTimer: ReturnType<typeof setTimeout> | undefined
      const clearModelTimer = () => {
        clearTimeout(modelTimer)
        modelTimer = undefined
      }
      const refreshModelTimer = () => {
        if (signal.aborted) return
        clearTimeout(modelTimer)
        modelTimer = setTimeout(() => controller.abort(modelTimeout), MODEL_RESPONSE_TIMEOUT_MS)
      }
      const scriptTask = createScriptTaskTurn(locale, attachedSourceIds)
      const stepLimit = cameraStudio || autoStoryboard ? 16 : 10
      const tools = {
        ...createTools({
          ...input,
          importAttachmentReads: scriptTask.importAttachmentReads,
          ...(autoStoryboard && { storyboardReview: { provider, modelId, signal } }),
        }, agentMessageId, instruction, cameraStudio, (progress) => reportPdfProgress?.(progress)),
        ...(cameraPreview && { preview_camera_studio_frames: cameraPreview.tool }),
        [SCRIPT_TASK_CONTROL_TOOL]: scriptTask.tool,
      }
      // Supply the packaged instructions before the first model step, including on retry.
      const storyboardGuides = autoStoryboard
        ? ['SKILL.md', 'references/lighting.md'].map((path) => {
            const doc = loadAgentSkillDocument('storyboarding', path, skillsDir, locale)
            return `## storyboarding/${doc.path} (v${doc.version})\n\n${doc.content}`
          })
        : []
      const result = streamText({
        model: provider.model(modelId, scope),
        ...(provider.providerOptions ? { providerOptions: provider.providerOptions } : {}),
        system: [
          buildAgentSystemPrompt(skillsDir, locale, profile.name),
          ...storyboardGuides,
          ...(context ? [`## ${contextSectionHeader(locale)}\n\n${context}`] : []),
          ...(contentLanguage ? [buildContentLanguageDirective(locale, contentLanguage)] : []),
          ...(cameraStudio ? [cameraStudioDirective(locale, Boolean(cameraPreview))] : []),
        ].join('\n\n'),
        messages,
        tools,
        ...(cameraPreview && {
          include: { requestBody: false, requestMessages: false },
          prepareStep: ({ initialMessages, responseMessages }) => {
            const preview = cameraPreview.modelMessage()
            if (preview) return { messages: [...initialMessages, ...responseMessages, preview] }
          },
        }),
        stopWhen: ({ steps }) => steps.length >= stepLimit + (scriptTask.started() ? 2 : 0) + 2 * scriptTask.importReadChunks(),
        abortSignal: signal,
        maxRetries: 2,
        streamRetries: 2,
        onLanguageModelCallStart: refreshModelTimer,
        onLanguageModelCallEnd: clearModelTimer,
        onChunk: ({ chunk }) => {
          if (modelTimer !== undefined && chunk.type.endsWith('-delta')) refreshModelTimer()
        },
        onError: ({ error }) => console.error('[agent] chat stream error:', cameraPreview?.hasFrames
          ? (error instanceof Error ? error.name : 'Camera preview request failed') : error),
      })
      let commit: Promise<void> | undefined
      let completedMessages: UIMessage[] | undefined
      let interrupted = false
      let finish: Extract<UIMessageChunk, { type: 'finish' }> | undefined
      const stream = toUIMessageStream({
        stream: result.stream,
        tools,
        originalMessages: turn,
        generateMessageId: () => agentMessageId,
        onError: (error) => error instanceof ScriptCommandError ? error.message : 'An error occurred.',
        onEnd: ({ messages, outcome, finishReason, isAborted }) => {
          if (signal.aborted || isAborted || outcome.status !== 'completed' || finishReason === 'error') return
          completedMessages = messages
        },
      }).pipeThrough(new TransformStream<UIMessageChunk, UIMessageChunk>({
        transform(chunk, output) {
          if (modelTimedOut()) return
          if (chunk.type === 'finish') finish = chunk
          else {
            if (chunk.type === 'error' || chunk.type === 'abort') {
              interrupted = true
              for (const part of scriptTask.interrupt()) output.enqueue(part)
            }
            const activity = scriptTask.observe(chunk)
            for (const part of activity) if (part.type === 'data-script-task-tool') output.enqueue(part)
            output.enqueue(chunk)
            for (const part of activity) if (part.type === 'data-script-task') output.enqueue(part)
          }
        },
        flush(output) {
          for (const part of scriptTask.interrupt()) output.enqueue(part)
          if (modelTimedOut()) {
            output.enqueue(MODEL_TIMEOUT_CHUNK)
            return
          }
          if (completedMessages && finish && !signal.aborted) {
            const finishChunk = finish
            const messages = attachScriptTaskToTranscript(completedMessages, agentMessageId, scriptTask.transcriptParts())
            commit = sessions.putMessages(dramaId, userId, sessionId, messages).then((saved) => {
              if (!saved) throw new Error('Agent transcript is no longer available at the loaded version')
              output.enqueue(finishChunk)
            }).catch((error: unknown) => {
              console.error('[agent] transcript commit failed:', sessionId, error instanceof Error ? error.cause ?? error : error)
              if (!signal.aborted) output.enqueue({ type: 'error', errorText: 'AGENT_TRANSCRIPT_SAVE_FAILED' })
            })
            return commit
          }
          if (!interrupted && !signal.aborted) output.enqueue({ type: 'error', errorText: 'An error occurred.' })
        },
      }))
      try {
        await consume(createUIMessageStream({
          execute({ writer }) {
            reportPdfProgress = (progress) => {
              if (!signal.aborted) writer.write({ type: 'data-pdf-progress', data: progress, transient: true })
            }
            writer.merge(stream)
          },
          onError: () => modelTimedOut() ? MODEL_TIMEOUT_CHUNK.errorText : 'An error occurred.',
        }))
      } finally {
        clearModelTimer()
        controller.abort()
        cameraPreview?.clear()
        await commit
      }
    })
  }

  return { runChat, withSessionWrite, createTools }
}
