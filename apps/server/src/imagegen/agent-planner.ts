import { generateText, stepCountIs, tool } from 'ai'
import type { Tool } from 'ai'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { AgentLlmEnvConfig } from '@dreamloom/agent-runtime'
import type { AgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { pick } from '@dreamloom/agent-runtime/i18n/localized'
import type { LocalizedText } from '@dreamloom/agent-runtime/i18n/localized'
import type { Db } from '../db/index.js'
import { characters, sets, props } from '../db/schema.js'
import type { EventBus } from '../realtime/event-bus.js'
import { isAssetType } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import { ImageGenError } from './errors.js'
import type { ImageGenEnvConfig } from './index.js'
import { ImageGenService } from './service.js'
import type { JobDto } from './service.js'
import { mergeAgentReferences } from './agent-references.js'
import type { CollectedReference } from './agent-references.js'
import { readDefaultLooks } from '../entities/looks.js'
import { isDramaContentLanguage, preferredCharacterCostume, stripCharacterPresentationLine } from '@dreamloom/script-core'
import { STORYBOARD_PROMPT_TEXT, composePromptLanguage } from '@dreamloom/agent-runtime/i18n/content-prompt'

const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const



function imageSizeForAspectRatio(value: (typeof ASPECT_RATIOS)[number]) {
  switch (value) {
    case '9:16': return { width: 1080, height: 1920 }
    case '1:1': return { width: 1024, height: 1024 }
    case '4:3': return { width: 1440, height: 1080 }
    case '3:4': return { width: 1080, height: 1440 }
    case '16:9': return { width: 1920, height: 1080 }
  }
}

/** 规划器面向对话模型的文案双语表(zh-CN 为迁移前原文,逐字保留)。 */
const PLANNER_SYSTEM: LocalizedText = {
  'zh-CN': [
    '你是生图参考图规划器。用户要生成一张图,提示词由用户给定,你的唯一任务是判断提示词中提到了哪些已登记的角色、布景、道具,然后调用 submit_image_job 提交生图。',
    '规则:',
    '- 先调用 list_characters / list_sets / list_props 查看已登记的实体(可只查你判断相关的类别)。',
    '- 只选提示词中明确出现、或指代能唯一对应的实体;没有把握就不选,宁缺毋滥。',
    '- 提示词提到的实体不存在时,不要编造,直接不选。',
    '- 不要改写用户提示词,不要调用 submit_image_job 之外的任何写操作;一次任务只调用一次 submit_image_job。',
    '- submit 后用一句话说明选了哪些实体、为什么。',
  ].join('\n'),
  en: [
    "You are an image reference planner. The user is generating an image from a prompt they provided; your only job is to decide which registered characters, sets, and props the prompt mentions, then call submit_image_job to submit the job.",
    'Rules:',
    '- First call list_characters / list_sets / list_props to inspect the registered entities (you may query only the categories you judge relevant).',
    '- Select only entities explicitly mentioned in the prompt, or referents that map uniquely to one entity; when unsure, leave them out.',
    '- If an entity mentioned in the prompt does not exist, do not invent it — simply skip it.',
    '- Do not rewrite the user prompt, and do not perform any write operation other than submit_image_job; call submit_image_job exactly once per task.',
    '- After submitting, explain in one sentence which entities you selected and why.',
  ].join('\n'),
}

const SUBMIT_DESCRIPTION: LocalizedText = {
  'zh-CN': '提交生图任务。入参是提示词中相关实体的 id;prompt/尺寸/回填绑定等由系统按原请求注入,不要关心。未登记的实体不要编造。一次任务只能调用一次本工具。',
  en: 'Submit the image job. The inputs are the ids of entities relevant to the prompt; the prompt, size, and backfill binding are injected by the system from the original request — ignore them. Never invent unregistered entities. Call this tool exactly once per task.',
}

const READ_TOOL_DESCRIPTIONS = {
  list_characters: {
    'zh-CN': '列出剧目已登记的角色(返回 id、名字、形象描述)',
    en: 'List the registered characters of this production (returns id, name, appearance description).',
  },
  list_sets: {
    'zh-CN': '列出剧目已登记的布景(返回 id、名字、描述)',
    en: 'List the registered sets of this production (returns id, name, description).',
  },
  list_props: {
    'zh-CN': '列出剧目已登记的道具(返回 id、名字、描述)',
    en: 'List the registered props of this production (returns id, name, description).',
  },
} satisfies Record<string, LocalizedText>

/** 系统提示里按请求状态追加的行(对话模型面向,双语)。 */
const plannerLines = {
  adaptive: (locale: AgentLocale): string =>
    locale !== 'zh-CN'
      ? 'The aspect ratio is adaptive: pick one of 16:9/9:16/1:1/4:3/3:4 in submit_image_job.aspectRatio based on the image content.'
      : '当前画幅为 adaptive:根据画面内容在 submit_image_job.aspectRatio 选择 16:9/9:16/1:1/4:3/3:4。',
  manual: (locale: AgentLocale): string =>
    locale !== 'zh-CN'
      ? 'References are locked: do not select or modify entity references; only plan the aspect ratio if needed.'
      : '参考资源已锁定:不要选择或修改实体参考,只按需规划画幅。',
  anchor: (labels: string, locale: AgentLocale): string =>
    locale !== 'zh-CN'
      ? `The user has explicitly added these reference assets: ${labels}. They already apply — do not re-select the corresponding entities; only add entities the prompt does not yet cover.`
      : `用户已显性添加以下参考资源:${labels}。它们已生效,不要重复选择对应实体;你只补充提示词中尚未覆盖的实体。`,
}

/** 提交工具入参的 schema 描述(随工具描述暴露给模型)。 */
const SUBMIT_INPUT_DESCRIPTIONS = {
  aspectRatio: {
    'zh-CN': '仅 adaptive 请求需要:按提示词选择画幅',
    en: 'Only needed for adaptive requests: choose the aspect ratio based on the prompt.',
  },
  note: {
    'zh-CN': '你对本次选择的简要说明(≤200字)',
    en: 'A brief note explaining your selection (≤200 characters).',
  },
} satisfies Record<string, LocalizedText>

/** 规划降级/能力说明写入 brief.note 的双语模板(同时回显给用户)。 */
const planNotes = {
  noLlm: (locale: AgentLocale) => pick({
    'zh-CN': '(规划降级:未配置 Agent LLM)',
    en: '(planning fallback: Agent LLM not configured)',
  }, locale),
  notSubmitted: (locale: AgentLocale) => pick({
    'zh-CN': '(规划降级:Agent 未提交生图请求)',
    en: '(planning fallback: the agent did not submit an image request)',
  }, locale),
  planFailed: (locale: AgentLocale, message: string) => locale !== 'zh-CN'
    ? `(planning fallback: planning failed: ${message})`
    : `(规划降级:规划失败 ${message})`,
  timeout: (locale: AgentLocale, ms: number) => locale !== 'zh-CN'
    ? `planning timed out (${ms}ms)`
    : `规划超时(${ms}ms)`,
  providerNoReferences: (locale: AgentLocale, providerId: string) => locale !== 'zh-CN'
    ? `provider ${providerId} does not support reference images`
    : `provider ${providerId} 不支持参考图`,
  providerNoReferencesFallback: (locale: AgentLocale, providerId: string) => locale !== 'zh-CN'
    ? `(planning fallback: provider ${providerId} does not support reference images)`
    : `(规划降级:provider ${providerId} 不支持参考图)`,
  missingReferences: (locale: AgentLocale, missing: string[]) => locale !== 'zh-CN'
    ? `missing reference images: ${missing.join(', ')}`
    : `缺少参考图:${missing.join('、')}`,
}

/** brief.note 中面向用户的缺图实体标签;存储用参考标签仍保持中文。 */
function missingEntityLabel(kind: 'character' | 'set' | 'prop', name: string, locale: AgentLocale): string {
  if (locale !== 'zh-CN') {
    const labels = { character: 'Character', set: 'Set', prop: 'Prop' } as const
    return `${labels[kind]} "${name}"`
  }
  const labels = { character: '角色', set: '布景', prop: '道具' } as const
  return `${labels[kind]}「${name}」`
}

/** 工具内抛回给模型的错误(双语;zh-CN 为迁移前原文)。 */
const toolErrors = {
  submitOnce: (locale: AgentLocale) => pick({
    'zh-CN': 'submit_image_job 只能调用一次',
    en: 'submit_image_job can only be called once',
  }, locale),
  entityNotFound: (kind: 'character' | 'set' | 'prop', id: string, locale: AgentLocale) => locale !== 'zh-CN'
    ? `${kind} not found: ${id} (confirm the id with list_${kind}s)`
    : `${kind} not found: ${id}(先用 list_${kind}s 确认 id)`,
}

/**
 * provider 明确不支持参考图时,机械模式也不能带 referenceAssetIds/mask——
 * service 会按 provider 能力直接拒绝。这里把参考参数降级掉,保证「能出图
 * 就先出图」;其余入口参数原样保留。
 */
function withoutReferences(body: Record<string, unknown>): Record<string, unknown> {
  const priorBrief = (body['brief'] as Record<string, unknown> | undefined) ?? {}
  const next: Record<string, unknown> = {
    ...body,
    referenceAssetIds: [],
    brief: { ...priorBrief, references: [] },
  }
  delete next['maskAssetId']
  if (next['mode'] === 'image_to_image' || next['mode'] === 'edit') next['mode'] = 'text_to_image'
  return next
}

/**
 * 重抽实体自己的图片时，不要把它当前槽位的旧图再当参考：模型会沿着上一版
 * 继续画，已删除的服化道/陈设会被原样保留。布景主图还会跳过由旧主图派生
 * 的俯视图；三视图则保留定妆照锚点。
 */
function selfImageSlotsToSkip(
  body: Record<string, unknown>,
  entity: 'character' | 'set' | 'prop',
  entityId: string,
): Set<'avatar' | 'reference' | 'three_view' | 'image' | 'topView'> {
  const skipped = new Set<'avatar' | 'reference' | 'three_view' | 'image' | 'topView'>()
  const binding = body['binding']
  if (typeof binding !== 'object' || binding === null) return skipped
  const b = binding as Record<string, unknown>
  if (b['entity'] !== entity || b['entityId'] !== entityId) return skipped
  if (entity === 'character') {
    if (b['field'] === 'avatarAssetId') {
      skipped.add('avatar')
      skipped.add('reference')
      skipped.add('three_view')
    } else if (b['field'] === 'lookAsset') {
      skipped.add('three_view')
      if (b['lookAssetRole'] === 'reference') skipped.add('reference')
    }
  } else if (entity === 'set') {
    if (b['field'] === 'imageAssetId') {
      skipped.add('image')
      // 俯视图由旧主图派生，主图重抽后绑定会清空它，不能再作为新主图依据。
      skipped.add('topView')
    } else if (b['field'] === 'topViewAssetId') {
      skipped.add('topView')
    }
  } else if (b['field'] === 'imageAssetId') {
    skipped.add('image')
  }
  return skipped
}

/** 规划信息追加在入口提示之后;截断尾部以保留多视角等前置强制说明。 */
function withBriefNote(body: Record<string, unknown>, note?: string): Record<string, unknown> {
  if (!note) return body
  const priorBrief = (body['brief'] as Record<string, unknown> | undefined) ?? {}
  const priorNote = typeof priorBrief['note'] === 'string' ? priorBrief['note'] : undefined
  return {
    ...body,
    brief: {
      ...priorBrief,
      note: (priorNote ? `${priorNote};${note}` : note).slice(0, 200),
    },
  }
}

/**
 * Agent 生图规划器:run-once、不落会话。给模型三个只读实体工具 + 一个参数
 * 受限的 submit_image_job(只能选实体 id,入口参数由服务端注入),最终写仍走
 * ImageGenService.createJob。任何规划失败都降级为机械模式,把原因写进
 * brief.note,保证用户无感拿到图。
 */
export class AgentImagePlanner {
  private imageService: ImageGenService
  private planTimeoutMs: number

  constructor(
    private deps: {
      db: Db
      storage: ObjectStorage
      imageGen: ImageGenEnvConfig
      llm: AgentLlmEnvConfig
      events?: EventBus
      userId?: string
      planTimeoutMs?: number
    },
  ) {
    this.imageService = new ImageGenService({
      db: deps.db,
      storage: deps.storage,
      config: deps.imageGen,
      ...(deps.events ? { events: deps.events } : {}),
      ...(deps.userId !== undefined ? { userId: deps.userId } : {}),
    })
    this.planTimeoutMs = deps.planTimeoutMs ?? 60_000
  }

  /** 规划失败/超时的统一出口:带审计 note 走机械模式,能出图先出图。 */
  private async directCreate(dramaId: string, body: Record<string, unknown>, note: string | undefined, locale: AgentLocale) {
    const { provider, capabilities } = this.imageService.resolveModel(body)
    const unsupportedReferences =
      !capabilities.modes.includes('image_to_image') || capabilities.maxReferences === 0
    const capabilityNote = unsupportedReferences
      ? planNotes.providerNoReferencesFallback(locale, provider.id)
      : undefined
    const sanitized = unsupportedReferences ? withoutReferences(body) : body
    const combinedNote = [note, capabilityNote].filter(Boolean).join(';') || undefined
    return this.imageService.createJob(dramaId, withBriefNote(sanitized, combinedNote))
  }

  async createAgentJob(dramaId: string, body: unknown, locale: AgentLocale = 'zh-CN'): Promise<JobDto> {
    if (typeof body !== 'object' || body === null) {
      throw new ImageGenError('INVALID_REQUEST', 'job body must be an object')
    }
    const input = body as Record<string, unknown>
    const prompt = input['prompt']
    if (typeof prompt !== 'string' || prompt.length < 1 || prompt.length > 4000) {
      throw new ImageGenError('INVALID_REQUEST', 'prompt is required (1..4000 chars)')
    }
    const contentLanguage = isDramaContentLanguage(input['contentLanguage']) ? input['contentLanguage'] : undefined
    const referenceText = STORYBOARD_PROMPT_TEXT[composePromptLanguage(contentLanguage)]
    if (!isAssetType(input['targetAssetType'])) {
      throw new ImageGenError('INVALID_REQUEST', 'targetAssetType must be a valid asset type')
    }

    const { provider, model, capabilities } = this.imageService.resolveModel(input)
    const b: Record<string, unknown> = { ...input, provider: provider.id, ...(model ? { model } : {}) }
    const adaptiveAspectRatio = b['aspectRatio'] === 'adaptive'
    const referenceMode = b['referenceMode'] === 'manual' ? 'manual' : 'agent'
    // 固定画幅且 provider 不支持参考图时无需 LLM;adaptive 仍需规划画幅。
    if (
      !adaptiveAspectRatio &&
      (!capabilities.modes.includes('image_to_image') || capabilities.maxReferences === 0)
    ) {
      return this.directCreate(dramaId, b, undefined, locale)
    }

    const llmProviderId = this.deps.llm.defaultProvider
    const llmProvider = llmProviderId ? this.deps.llm.providers.get(llmProviderId) : undefined
    if (!llmProvider) {
      return this.directCreate(dramaId, b, planNotes.noLlm(locale), locale)
    }

    const anchorAssetIds = Array.isArray(b['referenceAssetIds']) ? (b['referenceAssetIds'] as string[]) : []
    const anchorLabels = (b['brief'] as { references?: string[] } | undefined)?.references ?? []
    const maxReferences = capabilities.maxReferences
    const db = this.deps.db
    let submitted: JobDto | null = null
    let submission: Promise<JobDto> | null = null

    const submitTool = tool({
      description: pick(SUBMIT_DESCRIPTION, locale),
      inputSchema: z.object({
        characterIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        setIds: z.array(z.string().min(1).max(100)).max(4).optional(),
        locationIds: z.array(z.string().min(1).max(100)).max(4).optional(),
        propIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        aspectRatio: z.enum(ASPECT_RATIOS).optional().describe(pick(SUBMIT_INPUT_DESCRIPTIONS.aspectRatio, locale)),
        note: z.string().max(200).optional().describe(pick(SUBMIT_INPUT_DESCRIPTIONS.note, locale)),
      }),
      execute: async (input) => {
        if (submission) throw new Error(toolErrors.submitOnce(locale))
        const collected: CollectedReference[] = []
        const missing: string[] = []
        if (referenceMode === 'agent') {
        const characterIds = input.characterIds ?? []
        const defaultLooks = await readDefaultLooks(db, dramaId, characterIds)
        for (const id of characterIds) {
          const row = (
            await db
              .select()
              .from(characters)
              .where(and(eq(characters.id, id), eq(characters.dramaId, dramaId)))
          )[0]
          if (!row) throw new Error(toolErrors.entityNotFound('character', id, locale))
          const skipped = selfImageSlotsToSkip(b, 'character', id)
          const lookAssets = defaultLooks.get(id)?.assets
          const costume = preferredCharacterCostume(lookAssets?.filter(({ role }) => role !== 'frontal' && !skipped.has(role)))
          if (row.avatarAssetId && !skipped.has('avatar')) {
            collected.push({ assetId: row.avatarAssetId, label: referenceText.avatar(row.name) })
          }
          if (costume) {
            const label = costume.role === 'three_view' ? referenceText.threeView : referenceText.styling
            collected.push({ assetId: costume.assetId, label: label(row.name) })
          }
          if (!row.avatarAssetId && !preferredCharacterCostume(lookAssets)) missing.push(missingEntityLabel('character', row.name, locale))
        }
        for (const id of [...(input.setIds ?? []), ...(input.locationIds ?? [])]) {
          const row = (
            await db.select().from(sets).where(and(eq(sets.id, id), eq(sets.dramaId, dramaId)))
          )[0]
          if (!row) throw new Error(toolErrors.entityNotFound('set', id, locale))
          const skipped = selfImageSlotsToSkip(b, 'set', id)
          if (row.imageAssetId && !skipped.has('image')) {
            collected.push({ assetId: row.imageAssetId, label: referenceText.set(row.name) })
          }
          if (row.topViewAssetId && !skipped.has('topView')) {
            collected.push({ assetId: row.topViewAssetId, label: referenceText.topViewSimple(row.name) })
          }
          if (!row.imageAssetId) missing.push(missingEntityLabel('set', row.name, locale))
        }
        for (const id of input.propIds ?? []) {
          const row = (await db.select().from(props).where(and(eq(props.id, id), eq(props.dramaId, dramaId))))[0]
          if (!row) throw new Error(toolErrors.entityNotFound('prop', id, locale))
          const skipped = selfImageSlotsToSkip(b, 'prop', id)
          if (row.imageAssetId && !skipped.has('image')) {
            collected.push({ assetId: row.imageAssetId, label: referenceText.prop(row.name) })
          }
          if (!row.imageAssetId) missing.push(missingEntityLabel('prop', row.name, locale))
        }
        }
        const merged = referenceMode === 'manual'
          ? mergeAgentReferences({ anchorAssetIds, anchorLabels, collected: [], maxReferences })
          : mergeAgentReferences({ anchorAssetIds, anchorLabels, collected, maxReferences })
        const priorBrief = (b['brief'] as Record<string, unknown> | undefined) ?? {}
        const capabilityNote = !capabilities.modes.includes('image_to_image') || capabilities.maxReferences === 0
          ? planNotes.providerNoReferences(locale, provider.id)
          : undefined
        const selectionNote = [
          input.note,
          ...(missing.length > 0 ? [planNotes.missingReferences(locale, missing)] : []),
          capabilityNote,
        ].filter(Boolean).join(';').slice(0, 200) || undefined
        const jobBody = {
          ...b,
          ...(adaptiveAspectRatio && input.aspectRatio
            ? { size: imageSizeForAspectRatio(input.aspectRatio) }
            : {}),
          referenceAssetIds: merged.referenceAssetIds,
          // 零参考的 image_to_image 对部分 provider(MiniMax)非法;空选择时
          // 一律回到纯文生图,不继承入口自带的 i2i/edit 模式。
          mode: merged.referenceAssetIds.length > 0 ? 'image_to_image' : 'text_to_image',
          brief: {
            ...priorBrief,
            references: merged.referenceLabels,
          },
        }
        submission = this.imageService.createJob(dramaId, withBriefNote(jobBody, selectionNote))
        submitted = await submission
        return { jobId: submitted.id, status: submitted.status }
      },
    })

    const readTools: Record<string, Tool> = {
      list_characters: tool({
        description: pick(READ_TOOL_DESCRIPTIONS.list_characters, locale),
        inputSchema: z.object({}),
        execute: async () => ({
          characters: (
            await db
              .select({ id: characters.id, name: characters.name, appearance: characters.appearance })
              .from(characters)
              .where(eq(characters.dramaId, dramaId))
          ).map((c) => ({
            ...c,
            appearance: stripCharacterPresentationLine(c.appearance),
          })),
        }),
      }),
      list_sets: tool({
        description: pick(READ_TOOL_DESCRIPTIONS.list_sets, locale),
        inputSchema: z.object({}),
        execute: async () => ({
          sets: (
            await db
              .select({ id: sets.id, name: sets.name, description: sets.description })
              .from(sets)
              .where(eq(sets.dramaId, dramaId))
          ).map((l) => ({ ...l, description: l.description ?? undefined })),
        }),
      }),
      list_props: tool({
        description: pick(READ_TOOL_DESCRIPTIONS.list_props, locale),
        inputSchema: z.object({}),
        execute: async () => ({
          props: (
            await db
              .select({ id: props.id, name: props.name, description: props.description })
              .from(props)
              .where(eq(props.dramaId, dramaId))
          ).map((p) => ({ ...p, description: p.description ?? undefined })),
        }),
      }),
    }

    // planTimeoutMs 双保险:传 abortSignal 给 provider,同时本地竞速——provider
    // 不响应 abort 时也能按时降级,不把入口请求挂死。
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new Error(planNotes.timeout(locale, this.planTimeoutMs)))
      }, this.planTimeoutMs)
    })
    const planning = generateText({
      model: llmProvider.model(),
      system: [
        pick(PLANNER_SYSTEM, locale),
        ...(adaptiveAspectRatio ? [plannerLines.adaptive(locale)] : []),
        ...(referenceMode === 'manual' ? [plannerLines.manual(locale)] : []),
        // 显性参考(画布卡片 + 手动资源)已作为锚点注入:Agent 只补充未覆盖实体。
        ...(referenceMode === 'agent' && anchorLabels.length > 0
          ? [plannerLines.anchor(anchorLabels.join(locale !== 'zh-CN' ? ', ' : '、'), locale)]
          : []),
      ].join('\n'),
      prompt: `${locale !== 'zh-CN' ? 'Prompt for the image to generate:' : '要生成的画面提示词:'}\n${prompt}`,
      tools: { ...(referenceMode === 'agent' ? readTools : {}), submit_image_job: submitTool },
      stopWhen: stepCountIs(4),
      maxRetries: 1,
      abortSignal: controller.signal,
    })
    // 超时后底层调用可能稍后才 reject;提前挂 catch,避免未处理的拒绝。
    planning.catch(() => undefined)

    try {
      const result = await Promise.race([planning, timeout])
      const call = result.steps.flatMap((s) => s.toolCalls).find((tc) => tc.toolName === 'submit_image_job')
      if (!call || !submitted) {
        if (submission) return submission
        return this.directCreate(dramaId, b, planNotes.notSubmitted(locale), locale)
      }
      return submitted
    } catch (err) {
      // 工具可能已成功创建,或 provider 提交仍在进行;不得为同一次点击重复出图。
      if (submission) return submission
      console.error('[imagegen] agent planning failed, falling back to direct submit:', err)
      return this.directCreate(
        dramaId,
        b,
        planNotes.planFailed(locale, err instanceof Error ? err.message : String(err)),
        locale,
      )
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}
