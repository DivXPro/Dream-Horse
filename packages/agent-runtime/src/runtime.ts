import { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { isDeepStrictEqual } from 'node:util'
import { createId, parseAgentBudgetPart, parseScriptTaskPart, SCRIPT_TASK_CONTROL_TOOL, TODO_LIST_TOOL, WORK_HEADING_TOOL, workHeadingSchema } from '@dreamloom/script-core'
import type { AgentBudget, CameraAgentCapability, CameraAgentExecutor, DramaContentLanguage } from '@dreamloom/script-core'
import { convertToModelMessages, createUIMessageStream, getToolName, isToolUIPart, safeValidateUIMessages, streamText, tool, toUIMessageStream } from 'ai'
import type { ModelMessage, TextStreamPart, ToolSet, UIMessage, UIMessageChunk, UserModelMessage } from 'ai'
import { resolveAgentAttachmentMessages } from './agent/attachments/message-conversion.js'
import type { OcrManager } from './agent/attachments/ocr/manager.js'
import type { PdfProgress } from './agent/attachments/pdf.js'
import { AgentAttachmentError } from './agent/attachments/types.js'
import type { AgentAttachmentLimits, AttachmentScope } from './agent/attachments/types.js'
import { createImageReviewTurn } from './agent/image-review.js'
import { AgentModelInterruption, withModelResponseRecovery } from './agent/llm/model-recovery.js'
import { clearAgentTurnInterruption, getAgentTurnStatus, getRecoverableModelInterruption, isRecoverableModelInterruption, withAgentTurnStatus, withoutDiscardedModelAttempts } from './agent/model-interruption.js'
import type { AgentModelInterruptionCode } from './agent/model-interruption.js'
import type { AgentLlmEnvConfig, AgentLlmProvider, AgentModelSelection } from './agent/llm/types.js'
import { buildAgentSystemPrompt, buildContentLanguageDirective, contextSectionHeader } from './agent/prompt.js'
import { offeredProductionShotImageRevisions } from './agent/production-shot-image.js'
import { injectAgentReferences, isAutoStoryboardRequest } from './agent/references.js'
import { loadAgentSkillDocument } from './agent/skills.js'
import type { AgentCreativeSkillPaths, AgentPluginCapabilities } from './agent/skills.js'
import { ScriptCommandError } from './agent/script-commands.js'
import { createScriptRunner } from './agent/script-runner.js'
import { attachScriptTaskToTranscript, createScriptTaskTurn } from './agent/script-task.js'
import { buildBudgetContinuationDirective } from './agent/budget-continuation.js'
import {
  DEFAULT_AGENT_STEP_BUDGETS,
  resolveAgentTaskKind,
} from './agent/step-budgets.js'
import type { AgentStepBudgets } from './agent/step-budgets.js'
import { pick } from './i18n/localized.js'
import { createTodoListTool } from './agent/todo-list.js'
import { withStoryboardLightingReview } from './agent/storyboard-lighting-review.js'
import { apiValue } from './agent/tools/api.js'
import type { AgentApi } from './agent/tools/api.js'
import { createCameraPreviewTurn } from './agent/tools/camera-preview.js'
import { createAssetImageTurn } from './agent/tools/asset-images.js'
import { cameraStudioDirective } from './agent/tools/camera-studio.js'
import { buildAgentTools } from './agent/tools/registry.js'
import type { AssetCatalog } from './agent/tools/registry.js'
import type { AgentLocale } from './i18n/locale.js'
import { AGENT_PROFILE_PREFERENCE_KEY, parseAgentProfile } from './profile.js'
import { serialByKey } from './serial-by-key.js'
import type { createSteerInbox } from './steer-inbox.js'

export type AgentSessionScope = AttachmentScope

export interface AgentTranscriptStore {
  getMessages(dramaId: string, userId: string, sessionId: string): Promise<UIMessage[] | null>
  putMessages(dramaId: string, userId: string, sessionId: string, messages: UIMessage[]): Promise<boolean>
  updateAssistantMessage?(dramaId: string, userId: string, sessionId: string, message: UIMessage): Promise<boolean>
}

export type AgentRuntimeOptions = {
  providers: () => AgentLlmEnvConfig | Promise<AgentLlmEnvConfig>
  skillsDir?: URL
  creativeSkills?: AgentCreativeSkillPaths
  loadPlugins?: () => Promise<AgentPluginCapabilities>
  /** Per-task model-step budgets; omitted tasks use {@link DEFAULT_AGENT_STEP_BUDGETS}. */
  stepBudgets?: Partial<AgentStepBudgets>
  attachmentLimits?: Partial<Pick<AgentAttachmentLimits, 'maxBytes' | 'maxPerMessage' | 'textInlineMaxBytes'>>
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
  retryModelTimeout?: boolean
  continueTurn?: boolean
  continueAfterMessageId?: string | null
  context?: string
  signal?: AbortSignal
  /** Model selected by the authenticated host for this request. */
  modelProvider?: AgentLlmProvider
  modelSelection?: AgentModelSelection | null
  /** Supplied by the host for an authorized chat request. */
  cameraStudio?: CameraAgentCapability
  cameraStudioEditorOnly?: boolean
  /** Resume unfinished work after the previous turn exhausted its task budget. */
  budgetContinuation?: boolean
  steerInbox?: ReturnType<typeof createSteerInbox>
}

export class AgentRequestError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message)
    this.name = 'AgentRequestError'
  }
}

export const agentModelUnavailable = () =>
  new AgentRequestError(400, 'AGENT_MODEL_UNAVAILABLE', 'the selected Agent model is unavailable')

function combineImageMessages(...messages: (UserModelMessage | undefined)[]): UserModelMessage | undefined {
  const content = messages.flatMap((message) => {
    if (!message) return []
    return typeof message.content === 'string'
      ? [{ type: 'text' as const, text: message.content }]
      : message.content
  })
  return content.length > 0 ? { role: 'user', content } : undefined
}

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
const MODEL_FIRST_OUTPUT_TIMEOUT_MS = 90_000
const MODEL_OUTPUT_IDLE_TIMEOUT_MS = 60_000
const MODEL_RESPONSE_RETRIES = 10
const TRANSCRIPT_SAVE_ERROR = { type: 'error', errorText: 'AGENT_TRANSCRIPT_SAVE_FAILED' } as const

function stepCheckpoint() {
  let release!: () => void
  const saved = new Promise<void>((resolve) => { release = resolve })
  return { saved, release }
}

function interruptSavedScriptTask(message: UIMessage) {
  const index = message.parts.findIndex((part) => parseScriptTaskPart(part)?.data.status === 'running')
  const task = parseScriptTaskPart(message.parts[index])
  if (!task) return undefined
  const { currentTool: _currentTool, ...data } = task.data
  const parts = message.parts.slice()
  parts[index] = { ...task, data: { ...data, status: 'incomplete', activeCount: 0 } }
  return { ...message, parts }
}

function isDurableWrite(name: string, definition: ToolSet[string] | undefined) {
  return definition?.metadata?.impact === 'write' && name !== 'get_job_status'
}

function successfulWrite(output: unknown) {
  return !(output && typeof output === 'object' &&
    (('error' in output && output.error) || ('status' in output && output.status === 'confirmation_required')))
}

function normalizeWriteInput(name: string, input: unknown) {
  if (name === 'create_video_job' && input && typeof input === 'object') {
    const { referenceAssetIds = [], keyframeAssetIds = [], ...rest } = input as Record<string, unknown>
    return { ...rest, referenceAssetIds, keyframeAssetIds }
  }
  return input
}

function guardWriteTools(tools: ToolSet, reply: UIMessage | undefined, signal: AbortSignal, reused: Set<string>): ToolSet {
  const completed = (reply?.parts ?? []).flatMap((part) => {
    if (!isToolUIPart(part) || part.state !== 'output-available' || part.preliminary || part.providerExecuted) return []
    if (!successfulWrite(part.output)) return []
    const name = getToolName(part)
    return [{
      toolCallId: part.toolCallId,
      name,
      input: normalizeWriteInput(name, part.input),
      output: part.output,
      used: false,
    }]
  })
  return Object.fromEntries(Object.entries(tools).map(([name, definition]) => {
    const { execute } = definition
    if (!execute || !isDurableWrite(name, definition)) return [name, definition]
    const saved = completed.filter((part) => part.name === name)
    const wrapped: typeof definition = {
      ...definition,
      execute(input, options) {
        signal.throwIfAborted()
        const normalized = normalizeWriteInput(name, input)
        const matches = (part: (typeof saved)[number]) => isDeepStrictEqual(part.input, normalized)
        const previous = saved.find((part) => part.toolCallId === options.toolCallId && matches(part)) ??
          saved.find((part) => !part.used && matches(part))
        if (!previous) return execute(input, options)
        previous.used = true
        reused.add(options.toolCallId)
        return previous.output
      },
    }
    return [name, wrapped]
  }))
}

function attachAgentBudgetToTranscript(
  messages: UIMessage[],
  responseId: string,
  budget: AgentBudget | undefined,
) {
  if (!budget) return messages
  return messages.map((message) => message.id !== responseId || message.parts.some((part) => parseAgentBudgetPart(part))
    ? message
    : {
        ...message,
        parts: [...message.parts, { type: 'data-agent-budget' as const, data: budget }],
      })
}

/** The host resolves and authorizes the scope before invoking the runtime. */
export function createAgentRuntime(options: AgentRuntimeOptions) {
  const { providers, skillsDir, creativeSkills, ocr } = options
  const bindScriptTools = createScriptRunner()
  const writeSession = serialByKey()
  const scopeKey = ({ dramaId, userId, sessionId }: AgentSessionScope) => JSON.stringify([dramaId, userId, sessionId])

  async function createTools(
    input: AgentExecutionContext & {
      storyboardReview?: { provider: AgentLlmProvider; modelId: string | undefined; signal: AbortSignal }
      importAttachmentReads?: ReturnType<typeof createScriptTaskTurn>['importAttachmentReads']
      cameraStudioEditorOnly?: boolean
      readAssetImages?: boolean
      offeredImageRevisions?: ReadonlySet<string>
      plugins?: AgentPluginCapabilities
    },
    agentMessageId: string,
    instruction?: string,
    cameraStudio?: CameraAgentExecutor,
    onPdfProgress?: (progress: PdfProgress) => void,
  ) {
    const { scope, agentApi, listAssets, locale, contentLanguage } = input
    const plugins = input.plugins ?? await options.loadPlugins?.()
    const medium = await agentApi.getDramaMedium()
    const execute = bindScriptTools({
      dramaId: scope.dramaId,
      agentApi,
      listAssets,
      locale,
      agentMessageId,
      ...(instruction ? { instruction } : {}),
      ...(input.offeredImageRevisions ? { offeredImageRevisions: input.offeredImageRevisions } : {}),
      onHistoryError: input.onHistoryError ?? ((error) => console.error('[agent] script history commit failed:', error)),
    })
    return buildAgentTools({
      agentApi,
      listAssets,
      locale,
      sessionId: scope.sessionId,
      interactive: medium.ok && medium.value === 'interactive',
      ...(input.storyboardReview && { autoStoryboard: true }),
      ...(contentLanguage ? { contentLanguage } : {}),
      ...(skillsDir ? { agentSkillsDir: skillsDir } : {}),
      ...(creativeSkills ? { creativeSkills } : {}),
      ...(plugins ? { plugins } : {}),
      ...(ocr ? {
        attachmentContext: {
          sessionId: scope.sessionId, ocr, ...(onPdfProgress ? { onPdfProgress } : {}),
          ...(input.importAttachmentReads ? { importAttachmentReads: input.importAttachmentReads } : {}),
        },
      } : {}),
      ...(cameraStudio ? { cameraStudio } : {}),
      ...(input.cameraStudioEditorOnly ? { cameraStudioEditorOnly: true } : {}),
      ...(input.readAssetImages ? { readAssetImages: true } : {}),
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
      const continuing = input.continueTurn || input.retryModelTimeout
      const lastResponse = branch >= 0 && branch + 1 === transcript.length - 1 ? transcript[branch + 1] : undefined
      const resumedResponse = continuing && (
        getRecoverableModelInterruption(lastResponse) || (input.continueTurn && getAgentTurnStatus(lastResponse))
      ) ? lastResponse : undefined
      if (continuing && branch >= 0 && branch !== transcript.length - 1 && !resumedResponse) {
        throw invalidMessage('the requested reply can no longer be continued')
      }
      if (input.retryModelTimeout && branch < 0) {
        throw invalidMessage('the requested reply can no longer be continued')
      }
      const anchor = input.continueAfterMessageId
      if ((anchor !== undefined || (input.continueTurn && branch < 0)) && anchor !== (transcript.at(-1)?.id ?? null)) {
        throw invalidMessage('the conversation has changed since the request was interrupted')
      }
      const requestMessage = continuing && branch >= 0 ? transcript[branch]! : userMessage
      if (input.continueTurn && branch >= 0 && (
        !isDeepStrictEqual(userMessage.parts, requestMessage.parts) ||
        !isDeepStrictEqual(userMessage.metadata, requestMessage.metadata)
      )) {
        throw invalidMessage('the requested user message has been replaced')
      }
      const requestTurn = [...(branch < 0 ? transcript : transcript.slice(0, branch)), requestMessage]
      const turn = resumedResponse ? [...requestTurn, clearAgentTurnInterruption(resumedResponse)] : requestTurn
      const nativeFileMediaTypes = provider.nativeFileMediaTypesForModel
        ? await provider.nativeFileMediaTypesForModel(modelId ?? provider.capabilities.models[0], input.signal)
        : provider.capabilities.nativeFileMediaTypes ?? []
      if (input.signal?.aborted) return
      const attachedSourceIds: string[] = []
      let messages
      try {
        const resolved = await resolveAgentAttachmentMessages(injectAgentReferences(turn), {
          agentApi,
          scope,
          limits: {
            maxPerMessage: options.attachmentLimits?.maxPerMessage ?? 4,
            textInlineMaxBytes: options.attachmentLimits?.textInlineMaxBytes ?? 32 * 1024,
          },
          nativeFileMediaTypes,
          currentMessageId: requestMessage.id,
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

      const agentMessageId = resumedResponse?.id ?? createId('message')
      const instruction = requestMessage.parts.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n').trim()
      const cameraPreview = cameraStudio && createCameraPreviewTurn(cameraStudio, locale, nativeFileMediaTypes)
      const imageMediaTypes = nativeFileMediaTypes.filter((type) => type.startsWith('image/'))
      const assetImage = imageMediaTypes.length > 0
        ? createAssetImageTurn(agentApi, locale, {
            supportedMediaTypes: imageMediaTypes,
            maxBytes: options.attachmentLimits?.maxBytes,
          })
        : undefined
      let reportPdfProgress: ((progress: PdfProgress) => void) | undefined
      const previousResponse = requestTurn.at(-2)
      const previousBudget = input.budgetContinuation && previousResponse?.role === 'assistant'
        ? previousResponse.parts.map(parseAgentBudgetPart).find((budget) => budget !== undefined)
        : undefined
      const autoStoryboard = previousBudget?.task === 'storyboard' || isAutoStoryboardRequest(requestMessage.parts)
      const controller = new AbortController()
      const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal
      let checkpoint = sessions.updateAssistantMessage ? stepCheckpoint() : undefined
      if (checkpoint) signal.addEventListener('abort', () => checkpoint?.release(), { once: true })
      let lastCheckpoint = resumedResponse
      const steered: { afterStep: number; message: UIMessage }[] = []
      let saveFailed = false
      function transcriptWithSteering(messages: UIMessage[], response: UIMessage): UIMessage[] {
        if (!steered.length) return [...messages.slice(0, -1), response]
        const result = [...messages.slice(0, -1)]
        let parts: UIMessage['parts'] = []
        let step = 0
        let sequence = 0
        const appendAssistant = () => {
          if (!parts.length) return
          result.push({ ...response, id: sequence === 0 ? response.id : `${response.id}-steer-${sequence}`, parts })
          parts = []
          sequence++
        }
        for (const part of response.parts) {
          if (part.type === 'step-start') {
            for (const item of steered.filter(({ afterStep }) => afterStep === step)) {
              appendAssistant()
              result.push(item.message)
            }
            step++
          }
          parts.push(part)
        }
        for (const item of steered.filter(({ afterStep }) => afterStep >= step)) {
          appendAssistant()
          result.push(item.message)
        }
        appendAssistant()
        return result
      }
      async function persist(messages: UIMessage[]) {
        const response = withoutDiscardedModelAttempts(messages.at(-1)!)
        if (!steered.length && lastCheckpoint && isDeepStrictEqual(lastCheckpoint, response)) return
        const saved = !steered.length && lastCheckpoint && sessions.updateAssistantMessage
          ? await sessions.updateAssistantMessage(dramaId, userId, sessionId, response)
          : await sessions.putMessages(dramaId, userId, sessionId, transcriptWithSteering(messages, response))
        if (!saved) throw new Error('Agent transcript is no longer available at the loaded version')
        if (sessions.updateAssistantMessage) lastCheckpoint = response
      }
      function failSave(error: unknown) {
        saveFailed = true
        console.error('[agent] transcript commit failed:', sessionId, error instanceof Error ? error.cause ?? error : error)
        controller.abort()
      }
      let modelInterruption: AgentModelInterruptionCode | undefined
      const scriptTask = createScriptTaskTurn(locale, attachedSourceIds, resumedResponse?.parts)
      const taskKind = previousBudget?.task ?? resolveAgentTaskKind({
        cameraStudio: Boolean(cameraStudio),
        autoStoryboard,
      })
      const stepLimit = options.stepBudgets?.[taskKind] ?? DEFAULT_AGENT_STEP_BUDGETS[taskKind]
      const resumedSteps = resumedResponse?.parts.filter(({ type }) => type === 'step-start').length ?? 0
      let budgetHit: AgentBudget | undefined
      const plugins = await options.loadPlugins?.()
      const registeredTools = {
        ...await createTools({
          ...input,
          ...(plugins ? { plugins } : {}),
          offeredImageRevisions: offeredProductionShotImageRevisions(previousResponse),
          importAttachmentReads: scriptTask.importAttachmentReads,
          ...(autoStoryboard && { storyboardReview: { provider, modelId, signal } }),
          ...(assetImage && { readAssetImages: true }),
        }, agentMessageId, instruction, cameraStudio, (progress) => reportPdfProgress?.(progress)),
        ...(cameraPreview && { preview_camera_studio_frames: cameraPreview.tool }),
        ...(assetImage && { read_asset_image: assetImage.tool }),
        [WORK_HEADING_TOOL]: tool({
          description: pick({
            'zh-CN': '为接下来的一组相关操作写一个面向用户的折叠标题。用对话语言写清动作和具体对象，例如「核对渡口两条路线的触发条件」。在第一项实际操作前或同批最先调用，每组命名一次。刚用 Todo 或剧本任务说明本组目标时直接沿用。简单问答跳过。标题只描述公开的工作目标，省略工具名、步骤计数、内部推理和完成声明。',
            en: 'Label the next group of related actions with a short public objective in the conversation language, e.g. “Check the conditions for both ferry routes”. Call once per group, first alongside its first action. Reuse a todo or script task that already labels this group. Skip for plain answers. Give the action and subject. Omit tool names, counts, private reasoning and claims of completion.',
          }, locale),
          inputSchema: workHeadingSchema,
          execute: ({ title }) => ({ title }),
        }),
        [SCRIPT_TASK_CONTROL_TOOL]: scriptTask.tool,
        ...(checkpoint && { [TODO_LIST_TOOL]: createTodoListTool(locale, [
          ...(previousBudget ? previousResponse?.parts ?? [] : []),
          ...resumedResponse?.parts ?? [],
        ]) }),
      }
      const reusedWrites = new Set<string>()
      const tools = guardWriteTools(registeredTools, resumedResponse, signal, reusedWrites)
      if (signal.aborted) return
      if (checkpoint && !lastCheckpoint) {
        try {
          await persist([...requestTurn, withAgentTurnStatus({ id: agentMessageId, role: 'assistant', parts: [] }, 'running')])
        } catch (error) {
          failSave(error)
        }
      }
      let lastSavedStep = lastCheckpoint
      const pendingSteerReceipts: { finish: (accepted: boolean) => void }[] = []
      const stepReceipts: UIMessage['parts'] = []
      const activeWrites = new Map<string, ReturnType<typeof stepCheckpoint>>()
      const serializeReceipts = serialByKey()
      const waitForWrites = () => Promise.all(Array.from(activeWrites.values(), ({ saved }) => saved))
      // Keep the operation guide in the system prompt. User-editable craft guidance is read via the skill tool.
      const storyboardDocuments: [string, string][] = [['storyboarding', 'SKILL.md']]
      if (!creativeSkills?.editableDir && !plugins?.skills.some(({ id }) => id === 'storyboard-craft')) {
        storyboardDocuments.push(['storyboard-craft', 'SKILL.md'], ['storyboard-craft', 'references/lighting.md'])
      }
      const storyboardGuides = autoStoryboard
        ? storyboardDocuments.map(([skillId, path]) => {
            const doc = loadAgentSkillDocument(skillId, path, skillsDir, locale, creativeSkills, plugins?.skills)
            return `## ${doc.skillId}/${doc.path} (v${doc.version})\n\n${doc.content}`
          })
        : []
      const model = withModelResponseRecovery(provider.model(modelId, scope), MODEL_OUTPUT_IDLE_TIMEOUT_MS, MODEL_FIRST_OUTPUT_TIMEOUT_MS)
      let previousImageMessage: ModelMessage | undefined
      const streamModel = (
        modelMessages: ModelMessage[],
        previousSteps: number,
        rememberPrepared: (messages: ModelMessage[], responseCount: number) => void,
      ) => streamText({
        model,
        ...(provider.providerOptions ? { providerOptions: provider.providerOptions } : {}),
        system: [
          buildAgentSystemPrompt(skillsDir, locale, profile.name, creativeSkills, plugins?.skills),
          pick({
            'zh-CN': '连续几项操作服务同一个目标时，沿用当前这组操作的 Todo 或剧本任务标题，或在第一项操作的同一批调用中先用 describe_work 命名。发送正文或附件后，若再开始一组操作，请用新标题或新的 Todo 快照标明目标。',
            en: 'For related actions, use the todo or script-task title for the current group, or call describe_work first alongside the first action. After sending text or an attachment, label the next group with a fresh heading or todo snapshot.',
          }, locale),
          pick({
            'zh-CN': '仅当用户要求在聊天中查看图片时，在回复中用 Markdown 图片语法展示：先确定用户所指的镜头或图片资产，再用 list_assets 按资产 ID 获取地址，原样使用返回的 url，例如 ![分镜图](返回的地址)。不得编造地址或将 read_asset_image 的结果当作用户可见图片。图片尚未生成时说明任务状态；生成成功但未回填时说明实际状态。用户没有要求查看时，不主动在聊天中插入图片。',
            en: 'Only when the user asks to see an image in chat, display it with Markdown image syntax: identify the shot or image asset, use list_assets with its asset ID, and use the returned url exactly, for example ![Storyboard](returned URL). Do not invent URLs or treat read_asset_image output as an image visible to the user. Report the job status if generation is pending, and report the actual application status if generated but not backfilled. Do not insert images in chat unprompted.',
          }, locale),
          ...storyboardGuides,
          ...(context ? [`## ${contextSectionHeader(locale)}\n\n${context}`] : []),
          ...(contentLanguage ? [buildContentLanguageDirective(locale, contentLanguage)] : []),
          ...(cameraStudio ? [cameraStudioDirective(locale, Boolean(cameraPreview), input.cameraStudioEditorOnly)] : []),
          ...(previousBudget ? [buildBudgetContinuationDirective(locale)] : []),
          ...(resumedSteps > 0 ? [
            'Continue the current request from the saved assistant steps and tool results. Keep work that already succeeded. Do not rerun completed tool calls for the same work.',
          ] : []),
        ].join('\n\n'),
        messages: modelMessages,
        tools,
        ...((cameraPreview || assetImage) && { include: { requestBody: false, requestMessages: false } }),
        prepareStep: async ({ messages: currentMessages, initialMessages, responseMessages, steps }) => {
          const pending = input.steerInbox?.take() ?? []
          const additions: ModelMessage[] = []
          const accepted: typeof pending = []
          try {
            for (const entry of pending) {
              const { message } = entry
              if (turn.some((item) => item.id === message.id) || message.id === agentMessageId) {
                entry.finish(false)
                continue
              }
              try {
                const resolved = await resolveAgentAttachmentMessages(injectAgentReferences([message]), {
                  agentApi, scope,
                  limits: {
                    maxPerMessage: options.attachmentLimits?.maxPerMessage ?? 4,
                    textInlineMaxBytes: options.attachmentLimits?.textInlineMaxBytes ?? 32 * 1024,
                  },
                  nativeFileMediaTypes,
                  currentMessageId: message.id,
                })
                additions.push(...await convertToModelMessages(resolved))
                steered.push({ afterStep: previousSteps + steps.length, message })
                accepted.push(entry)
              } catch {
                entry.finish(false)
              }
            }
            if (accepted.length && lastSavedStep) {
              await persist([...requestTurn, lastSavedStep])
              for (const entry of accepted) entry.finish(true)
            } else {
              pendingSteerReceipts.push(...accepted)
            }
          } catch (error) {
            for (const entry of accepted) entry.finish(false)
            throw error
          }
          const baseMessages = previousImageMessage
            ? currentMessages.filter((message) => message !== previousImageMessage)
            : currentMessages
          previousImageMessage = undefined
          if (cameraPreview || assetImage) {
            const images = combineImageMessages(cameraPreview?.modelMessage(), assetImage?.modelMessage())
            if (images) {
              assetImage?.clear()
              const base = input.steerInbox ? baseMessages : [...initialMessages, ...responseMessages]
              const prepared = [...base, ...additions]
              previousImageMessage = images
              rememberPrepared(prepared, responseMessages.length)
              return { messages: [...prepared, images] }
            }
          }
          const prepared = [...baseMessages, ...additions]
          rememberPrepared(prepared, responseMessages.length)
          if (additions.length) return { messages: prepared }
        },
        stopWhen: ({ steps }) => {
          if (stepLimit === 0 || previousSteps + steps.length < stepLimit) return false
          if (steps.at(-1)?.toolCalls.length) {
            budgetHit = { task: taskKind, usedSteps: previousSteps + steps.length, maxSteps: stepLimit }
          }
          return true
        },
        abortSignal: signal,
        maxRetries: 0,
        streamRetries: MODEL_RESPONSE_RETRIES,
        ...(checkpoint && {
          onToolExecutionStart: ({ toolCall }) => {
            if (isDurableWrite(toolCall.toolName, tools[toolCall.toolName])) {
              activeWrites.set(toolCall.toolCallId, stepCheckpoint())
            }
          },
          onToolExecutionEnd: async ({ toolCall, toolOutput }) => {
            const { toolCallId, toolName, input, toolMetadata } = toolCall
            const write = activeWrites.get(toolCallId)
            if (!write) return
            try {
              if (toolOutput.type === 'tool-result' && successfulWrite(toolOutput.output) && !reusedWrites.has(toolCallId)) {
                await serializeReceipts(agentMessageId, async () => {
                  if (saveFailed || !lastSavedStep) return
                  stepReceipts.push({
                    type: `tool-${toolName}`, state: 'output-available', toolCallId, input, output: toolOutput.output,
                    ...(toolMetadata && { toolMetadata }),
                  })
                  await persist([...requestTurn, withAgentTurnStatus({
                    ...lastSavedStep,
                    parts: [...lastSavedStep.parts, { type: 'step-start' }, ...stepReceipts],
                  }, 'running')])
                })
              }
            } catch (error) {
              failSave(error)
            } finally {
              write.release()
              activeWrites.delete(toolCallId)
            }
          },
          onStepEnd: async () => {
            if (signal.aborted) return
            await checkpoint?.saved
            if (!signal.aborted) checkpoint = stepCheckpoint()
          },
        }),
        onError: ({ error }) => {
          if (!(error instanceof AgentModelInterruption) && !signal.aborted) {
            console.error('[agent] chat stream error:',
              previousImageMessage || cameraPreview?.hasFrames || assetImage?.hasImages
                ? (error instanceof Error ? error.name : 'Image input request failed') : error)
          }
        },
      })
      let completedMessages: UIMessage[] | undefined
      let interrupted = false
      let abortForwarded = false
      let finish: Extract<UIMessageChunk, { type: 'finish' }> | undefined
      type ModelPart = TextStreamPart<ToolSet>
      const imageReview = createImageReviewTurn(agentApi, dramaId, locale)
      async function* modelParts(initialMessages: ModelMessage[]): AsyncGenerator<ModelPart> {
        let modelMessages = initialMessages
        let usedSteps = resumedSteps
        let started = false
        while (!signal.aborted) {
          let preparedMessages = modelMessages
          let preparedResponseCount = 0
          const result = streamModel(modelMessages, usedSteps, (prepared, responseCount) => {
            preparedMessages = prepared
            preparedResponseCount = responseCount
          })
          const continuation = async () => [
            ...preparedMessages,
            ...(await result.response).messages.slice(preparedResponseCount),
          ]
          let segmentFinish: Extract<ModelPart, { type: 'finish' }> | undefined
          for await (const part of result.stream) {
            if (part.type === 'finish') {
              segmentFinish = part
              continue
            }
            if (part.type === 'start') {
              if (started) continue
              started = true
            }
            if (part.type === 'finish-step') usedSteps++
            yield part
          }
          if (!segmentFinish) return

          const jobs = segmentFinish.finishReason === 'stop' && !interrupted && !signal.aborted && !budgetHit
            ? imageReview.pendingJobs(lastCheckpoint) : []
          if (jobs.length > 0 && stepLimit !== 0 && usedSteps >= stepLimit) {
            budgetHit = { task: taskKind, usedSteps, maxSteps: stepLimit }
          }
          if (!jobs.length || budgetHit) {
            if (!budgetHit && !interrupted && !signal.aborted && input.steerInbox && !input.steerInbox.closeIfEmpty()) {
              modelMessages = await continuation()
              continue
            }
            yield segmentFinish
            return
          }
          const review = await imageReview.wait(jobs, signal)
          if (!review || signal.aborted) {
            yield { type: 'abort' }
            return
          }
          modelMessages = [...await continuation(), { role: 'user', content: review }]
        }
      }
      const modelSource: ReadableStream<ModelPart> = NodeReadableStream.from(modelParts(messages))
      const modelStream = modelSource.pipeThrough(new TransformStream<ModelPart, ModelPart>({
        transform(part, output) {
          if (part.type === 'error' && part.error instanceof AgentModelInterruption) modelInterruption = part.error.code
          if (checkpoint && part.type === 'finish-step' && part.finishReason === 'error') {
            checkpoint?.release()
            return
          }
          output.enqueue(part)
        },
      }))
      const stream = toUIMessageStream({
        stream: modelStream,
        tools,
        originalMessages: turn,
        generateMessageId: () => agentMessageId,
        onError: (error) => {
          if (error instanceof AgentModelInterruption) return error.code
          return error instanceof ScriptCommandError ? error.message : 'An error occurred.'
        },
        onEnd: ({ messages, outcome, finishReason, isAborted }) => {
          if (signal.aborted || isAborted || outcome.status !== 'completed' || finishReason === 'error') return
          completedMessages = messages
        },
      }).pipeThrough(new TransformStream<UIMessageChunk, UIMessageChunk>({
        transform(chunk, output) {
          if (saveFailed) return
          if (chunk.type === 'finish') {
            finish = chunk
            if (budgetHit) output.enqueue({ type: 'data-agent-budget', data: budgetHit })
          } else {
            if (chunk.type === 'error' || chunk.type === 'abort') {
              interrupted = true
              for (const part of scriptTask.interrupt()) output.enqueue(part)
            }
            if (chunk.type === 'error' && isRecoverableModelInterruption(chunk.errorText)) return
            if (checkpoint && chunk.type === 'error' && input.signal?.aborted) return
            if (chunk.type === 'abort') abortForwarded = true
            const stepBoundary = checkpoint !== undefined && chunk.type === 'finish-step'
            if (stepBoundary && interrupted) {
              checkpoint?.release()
              return
            }
            const activity = scriptTask.observe(chunk)
            for (const part of activity) if (part.type === 'data-script-task-tool' || stepBoundary) output.enqueue(part)
            output.enqueue(chunk)
            if (!stepBoundary) for (const part of activity) if (part.type === 'data-script-task') output.enqueue(part)
          }
        },
        flush(output) {
          for (const part of scriptTask.interrupt()) output.enqueue(part)
        },
      }))
      const uiStream = createUIMessageStream({
        execute({ writer }) {
          reportPdfProgress = (progress) => {
            if (!signal.aborted) writer.write({ type: 'data-pdf-progress', data: progress, transient: true })
          }
          writer.merge(stream)
        },
        ...(checkpoint && {
          originalMessages: turn,
          generateId: () => agentMessageId,
          async onStepEnd({ messages }) {
            try {
              if (!saveFailed) await persist([...messages.slice(0, -1), withAgentTurnStatus(messages.at(-1)!, 'running')])
              lastSavedStep = lastCheckpoint
              stepReceipts.length = 0
            } catch (error) {
              failSave(error)
            } finally {
              checkpoint?.release()
            }
          },
        }),
        onError: () => {
          interrupted = true
          return 'An error occurred.'
        },
      })
      try {
        await consume(uiStream.pipeThrough(new TransformStream<UIMessageChunk, UIMessageChunk>({
          transform(chunk, output) {
            if (!saveFailed) output.enqueue(chunk)
          },
          async flush(output) {
            await waitForWrites()
            if (completedMessages && finish && !signal.aborted && !modelInterruption) {
              try {
                await persist(attachAgentBudgetToTranscript(
                  attachScriptTaskToTranscript(completedMessages, agentMessageId, scriptTask.transcriptParts()),
                  agentMessageId,
                  budgetHit,
                ))
                for (const receipt of pendingSteerReceipts) receipt.finish(true)
                output.enqueue(finish)
                return
              } catch (error) {
                failSave(error)
              }
            } else if (!saveFailed) {
              const stopped = input.signal?.aborted === true
              if (lastCheckpoint || modelInterruption) {
                const response = lastCheckpoint ?? { id: agentMessageId, role: 'assistant', parts: [] }
                const incomplete = withAgentTurnStatus(
                  interruptSavedScriptTask(response) ?? response,
                  stopped ? 'stopped' : 'error',
                  stopped ? undefined : modelInterruption,
                )
                try {
                  await persist([...requestTurn, incomplete])
                } catch (error) {
                  failSave(error)
                }
              }
            }
            if (saveFailed) output.enqueue(TRANSCRIPT_SAVE_ERROR)
            else if (modelInterruption && !input.signal?.aborted) output.enqueue({ type: 'error', errorText: modelInterruption })
            else if (checkpoint && input.signal?.aborted && !abortForwarded) output.enqueue({ type: 'abort' })
            else if (!interrupted && !signal.aborted) output.enqueue({ type: 'error', errorText: 'An error occurred.' })
          },
        })))
      } finally {
        input.steerInbox?.close()
        controller.abort()
        await waitForWrites()
        cameraPreview?.clear()
        assetImage?.clear()
      }
    })
  }

  return { runChat, withSessionWrite, createTools }
}
