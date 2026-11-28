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
import { readDefaultLooks } from '../entities/looks.js'
import type { ObjectStorage } from '../storage/types.js'
import { mergeAgentReferences } from '../imagegen/agent-references.js'
import type { CollectedReference } from '../imagegen/agent-references.js'
import { VideoGenError } from './errors.js'
import type { VideoGenEnvConfig } from './index.js'
import { proModelForProvider, VideoGenService } from './service.js'
import type { JobDto } from './service.js'
import { isDramaContentLanguage } from '@dreamloom/script-core'
import {
  PROMPT_LANGUAGE_NAMES,
  STORYBOARD_PROMPT_TEXT,
  composePromptLanguage,
} from '@dreamloom/agent-runtime/i18n/content-prompt'

const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const
const NOTE_MAX = 200



const PLANNER_SYSTEM: LocalizedText = {
  'zh-CN': [
    '你是视频外观参考规划器。根据本次整卷提示词与镜头时间轴,判断明确提到了哪些已登记的角色、布景、道具,然后调用 submit_video_job。',
    '规则:',
    '- 先调用 list_characters / list_sets / list_props 查看实体(可只查相关类别)。',
    '- 只选提示词或时间轴明确出现、或指代能唯一对应的实体;没有把握就不选。',
    '- 不存在的实体不要编造;实体缺少图片时仍提交,由系统记录缺少参考图。',
    '- 把用户提示词规范化为一段连贯的创作提示词:保留角色姓名、外观/造型要点、运镜与时间轴顺序;不新增剧本外事件。',
    '- 保留原提示词或时间轴明确指定的美术风格。没有指定时省略风格描述,不要自行添加或推断画风、渲染媒介、调色或风格参考。',
    '- 为引用的素材写明用途与作用范围;提交相关实体 id、造型意图和素材用途。',
    '- 不要改写时间轴、首帧、尾帧或关键帧;不要输出 Provider JSON 或模型参数;一次任务只调用一次 submit_video_job。',
  ].join('\n'),
  en: [
    'You are a video appearance-reference planner. Based on this roll\'s prompt and the shot timeline, decide which registered characters, sets, and props are explicitly referenced, then call submit_video_job.',
    'Rules:',
    '- First call list_characters / list_sets / list_props to inspect the registered entities (you may query only the categories you judge relevant).',
    '- Select only entities explicitly mentioned in the prompt or timeline, or referents that map uniquely to one entity; when unsure, leave them out.',
    '- Never invent entities that do not exist; if an entity has no image, still submit — the system records the missing reference.',
    '- Normalize the user prompt into one coherent creative prompt: keep character names, appearance/styling, camera movement and timeline order; never add events outside the script.',
    '- Preserve visual style explicitly specified in the source prompt or timeline. If no style is specified, omit style directions and do not add or infer an aesthetic, rendering medium, color grade, or style reference.',
    '- State a purpose and scope for each referenced material; submit entity ids, look intent and material usages.',
    '- Do not rewrite the timeline, first frame, last frame, or keyframes; never output provider JSON or model settings; call submit_video_job exactly once per task.',
  ].join('\n'),
}

const SUBMIT_DESCRIPTION: LocalizedText = {
  'zh-CN': '提交视频任务:选择相关实体、给出规范化创作提示词、造型意图与素材用途;adaptive 请求另选画幅。其他参数由系统注入。',
  en: 'Submit the video job: select entities, provide the normalized creative prompt, look intent and material usages; for adaptive requests also choose the aspect ratio. Other parameters are injected by the system.',
}

const READ_TOOL_DESCRIPTIONS = {
  list_characters: {
    'zh-CN': '列出剧目角色(id、名字、形象描述)',
    en: 'List the characters of this production (id, name, appearance description).',
  },
  list_sets: {
    'zh-CN': '列出剧目布景(id、名字、描述)',
    en: 'List the sets of this production (id, name, description).',
  },
  list_props: {
    'zh-CN': '列出剧目道具(id、名字、描述)',
    en: 'List the props of this production (id, name, description).',
  },
} satisfies Record<string, LocalizedText>

/** 系统提示里按请求状态追加的行(对话模型面向,双语)。 */
const plannerLines = {
  adaptive: (ratios: string, locale: AgentLocale): string =>
    locale !== 'zh-CN'
      ? `The aspect ratio is adaptive: choose one of ${ratios} in submit_video_job.aspectRatio.`
      : `当前画幅为 adaptive:在 submit_video_job.aspectRatio 选择 ${ratios}。`,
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
    'zh-CN': '仅 adaptive 请求需要:按整卷内容选择画幅',
    en: 'Only needed for adaptive requests: choose the aspect ratio based on the roll content.',
  },
  note: {
    'zh-CN': '本次选择说明(≤200字)',
    en: 'A brief note on your selection (≤200 characters).',
  },
  prompt: {
    'zh-CN': '规范化创作提示词(≤1500字,不写模型参数)',
    en: 'Normalized creative prompt (≤1500 chars, no model settings).',
  },
} satisfies Record<string, LocalizedText>

/** 规划降级/能力说明写入 brief.note 的双语模板(同时回显给用户)。 */
const planNotes = {
  noLlm: (locale: AgentLocale) => pick({
    'zh-CN': '(规划降级:未配置 Agent LLM)',
    en: '(planning fallback: Agent LLM not configured)',
  }, locale),
  notSubmitted: (locale: AgentLocale) => pick({
    'zh-CN': '(规划降级:Agent 未提交视频请求)',
    en: '(planning fallback: the agent did not submit a video request)',
  }, locale),
  planFailed: (locale: AgentLocale, message: string) => locale !== 'zh-CN'
    ? `(planning fallback: planning failed: ${message})`
    : `(规划降级:规划失败 ${message})`,
  timeout: (locale: AgentLocale, ms: number) => locale !== 'zh-CN'
    ? `planning timed out (${ms}ms)`
    : `规划超时(${ms}ms)`,
  noReferences: (locale: AgentLocale, providerId: string) => locale !== 'zh-CN'
    ? `provider ${providerId} does not support reference images, continued without them`
    : `provider ${providerId} 不支持参考图,已继续生成`,
  noMixedReferences: (locale: AgentLocale, providerId: string) => locale !== 'zh-CN'
    ? `provider ${providerId} cannot mix appearance references with first/last frames or keyframes; kept the frames and continued`
    : `provider ${providerId} 不能混用外观参考与首帧/关键帧,已保留帧并继续生成`,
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
    'zh-CN': 'submit_video_job 只能调用一次',
    en: 'submit_video_job can only be called once',
  }, locale),
  entityNotFound: (kind: 'character' | 'set' | 'prop', id: string, locale: AgentLocale) => locale !== 'zh-CN'
    ? `${kind} not found: ${id} (confirm the id with list_${kind}s)`
    : `${kind} not found: ${id}(先用 list_${kind}s 确认 id)`,
}

type Body = Record<string, unknown>

function bodyKeyframes(body: Body): string[] {
  if (Array.isArray(body['keyframeAssetIds'])) return body['keyframeAssetIds'] as string[]
  if (Array.isArray(body['timeline'])) {
    return (body['timeline'] as { keyframeAssetId?: string }[])
      .map((entry) => entry.keyframeAssetId)
      .filter((id): id is string => typeof id === 'string')
  }
  return []
}

function hasFrames(body: Body): boolean {
  return (
    typeof body['firstFrameAssetId'] === 'string' ||
    typeof body['lastFrameAssetId'] === 'string' ||
    bodyKeyframes(body).length > 0
  )
}

function storyboardAnchors(body: Body, assetIds: string[], labels: string[]) {
  const storyboard = new Set(Array.isArray(body['storyboardAssetIds']) ? body['storyboardAssetIds'] : [])
  const kept = assetIds.flatMap((id, index) => storyboard.has(id) ? [] : [{ id, label: labels[index] ?? '' }])
  return { anchorAssetIds: kept.map((item) => item.id), anchorLabels: kept.map((item) => item.label), storyboard }
}

/** brief 在视频接口有必填结构;规划 note/labels 不能留下非法的半截 brief。 */
function withBrief(
  body: Body,
  update: {
    references?: string[]
    note?: string
    materialUsages?: {
      assetId?: string | undefined
      characterId?: string | undefined
      purpose: string
      scope: string
    }[]
  },
): Body {
  const prior = (typeof body['brief'] === 'object' && body['brief'] !== null ? body['brief'] : {}) as Body
  const priorNote = typeof prior['note'] === 'string' ? prior['note'] : undefined
  const note = update.note
    ? (priorNote ? `${priorNote};${update.note}` : update.note).slice(0, NOTE_MAX)
    : priorNote
  return {
    ...body,
    brief: {
      shotDescription: prior['shotDescription'] ?? body['prompt'],
      camera: prior['camera'] ?? {},
      characters: prior['characters'] ?? [],
      set: prior['set'] ?? null,
      ...prior,
      ...(update.references ? { references: update.references } : {}),
      ...(update.materialUsages
        ? {
            materialUsages: [
              ...(Array.isArray(prior['materialUsages']) ? (prior['materialUsages'] as unknown[]) : []),
              ...update.materialUsages,
            ].slice(0, 16),
          }
        : {}),
      ...(note ? { note } : {}),
    },
  }
}

/**
 * 视频 Agent 只规划外观参考与 adaptive 画幅。完整普通创建 body 原样透传,
 * 最终写仍由 VideoGenService 校验、组装时间轴并提交 provider。
 */
export class AgentVideoPlanner {
  private videoService: VideoGenService
  private planTimeoutMs: number

  constructor(
    private deps: {
      db: Db
      storage: ObjectStorage
      videoGen: VideoGenEnvConfig
      llm: AgentLlmEnvConfig
      planTimeoutMs?: number
    },
  ) {
    this.videoService = new VideoGenService({ db: deps.db, storage: deps.storage, config: deps.videoGen })
    this.planTimeoutMs = deps.planTimeoutMs ?? 60_000
  }

  private resolveVideoProvider(body: Body) {
    const id = typeof body['provider'] === 'string' ? body['provider'] : this.deps.videoGen.defaultProvider
    return id ? (this.deps.videoGen.providers.get(id) ?? null) : null
  }

  private capabilitiesFor(body: Body) {
    const provider = this.resolveVideoProvider(body)
    if (!provider) return undefined
    const model = typeof body['model'] === 'string'
      ? body['model']
      : (body['productionLevel'] === 'ultra' ? proModelForProvider(provider.id) : undefined) ?? provider.defaultModel
    return provider.capabilitiesFor?.(model) ?? provider.capabilities
  }

  private referenceCap(body: Body): number {
    const caps = this.capabilitiesFor(body)
    if (!caps) return 0
    const maxReferences = caps.maxReferenceImages ?? 0
    // 与 service 的实际关键帧解析一致:显式 keyframes 优先,否则取 timeline。
    const keyframeCount = Math.min(bodyKeyframes(body).length, caps.maxKeyframes ?? 0)
    const hasStoryboard = Array.isArray(body['storyboardAssetIds']) && body['storyboardAssetIds'].some(Boolean)
    const cap = Math.min(maxReferences, (caps.maxTotalImages ?? Infinity) - keyframeCount)
    return Math.max(0, hasStoryboard ? Math.min(cap, caps.maxTotalReferences ?? Infinity, 16) - 1 : cap)
  }

  private supportedConcreteAspectRatio(body: Body, preferred?: string): string | undefined {
    const caps = this.capabilitiesFor(body)
    if (!caps) return undefined
    if (preferred && ASPECT_RATIOS.includes(preferred as (typeof ASPECT_RATIOS)[number]) &&
      caps.aspectRatios.includes(preferred as (typeof ASPECT_RATIOS)[number])) {
      return preferred
    }
    return ASPECT_RATIOS.find((ratio) => caps.aspectRatios.includes(ratio))
  }

  /** adaptive 是规划意图;不原生支持它的 provider 必须收到具体安全画幅。 */
  private withAdaptiveFallback(body: Body): Body {
    if (body['aspectRatio'] !== 'adaptive') return body
    const caps = this.capabilitiesFor(body)
    if (!caps || caps.aspectRatios.includes('adaptive')) return body
    const fallback = this.supportedConcreteAspectRatio(body)
    return fallback ? { ...body, aspectRatio: fallback } : body
  }

  private capabilityNote(body: Body, locale: AgentLocale): string | undefined {
    const provider = this.resolveVideoProvider(body)
    const caps = this.capabilitiesFor(body)
    if (!provider || !caps) return undefined
    if ((caps.maxReferenceImages ?? 0) === 0) {
      return planNotes.noReferences(locale, provider.id)
    }
    if (hasFrames(body) && caps.supports.mixedReferences !== true) {
      return planNotes.noMixedReferences(locale, provider.id)
    }
    return undefined
  }

  /** 规划失败/能力降级的统一出口:保留安全锚点,禁止 service 再自动拼接。 */
  private async directCreate(dramaId: string, body: Body, note: string | undefined, locale: AgentLocale): Promise<JobDto> {
    const resolvedBody = this.withAdaptiveFallback(body)
    const provider = this.resolveVideoProvider(resolvedBody)
    // 让 service 抛原始 provider 未配置/未知错误,不把配置问题吞成降级。
    if (!provider) return this.videoService.createJob(dramaId, { ...resolvedBody, autoReferences: false })

    const capabilityNote = this.capabilityNote(resolvedBody, locale)
    const anchorAssetIds = Array.isArray(resolvedBody['referenceImageAssetIds'])
      ? (resolvedBody['referenceImageAssetIds'] as string[])
      : []
    const priorBrief = (typeof resolvedBody['brief'] === 'object' && resolvedBody['brief'] !== null ? resolvedBody['brief'] : {}) as Body
    const anchorLabels = Array.isArray(priorBrief['references']) ? (priorBrief['references'] as string[]) : []
    const anchors = storyboardAnchors(resolvedBody, anchorAssetIds, anchorLabels)
    const merged = mergeAgentReferences({
      anchorAssetIds: capabilityNote ? [] : anchors.anchorAssetIds,
      anchorLabels: anchors.anchorLabels,
      collected: [],
      maxReferences: capabilityNote ? 0 : this.referenceCap(resolvedBody),
    })
    const combinedNote = [note, capabilityNote].filter(Boolean).join(';') || undefined
    return this.videoService.createJob(dramaId, {
      ...withBrief(resolvedBody, { references: merged.referenceLabels, ...(combinedNote ? { note: combinedNote } : {}) }),
      referenceImageAssetIds: merged.referenceAssetIds,
      autoReferences: false,
    })
  }

  async createAgentJob(dramaId: string, body: unknown, locale: AgentLocale = 'zh-CN'): Promise<JobDto> {
    if (typeof body !== 'object' || body === null) {
      throw new VideoGenError('INVALID_REQUEST', 'job body must be an object')
    }
    const b = body as Body
    const prompt = b['prompt']
    if (typeof prompt !== 'string' || prompt.length < 1 || prompt.length > 2500) {
      throw new VideoGenError('INVALID_REQUEST', 'prompt is required (1..2500 chars)')
    }
    const contentLanguage = isDramaContentLanguage(b['contentLanguage']) ? b['contentLanguage'] : undefined
    const referenceText = STORYBOARD_PROMPT_TEXT[composePromptLanguage(contentLanguage)]

    const caps = this.capabilitiesFor(b)
    if (!caps) return this.directCreate(dramaId, b, undefined, locale)
    const adaptiveAspectRatio = b['aspectRatio'] === 'adaptive'
    const referenceMode = b['referenceMode'] === 'manual' ? 'manual' : 'agent'
    const supportedAspectRatios = ASPECT_RATIOS.filter((ratio) => caps.aspectRatios.includes(ratio))

    // 固定画幅且外观参考必然被能力降级时,无需花费一次 LLM 规划。
    if (!adaptiveAspectRatio && this.capabilityNote(b, locale)) return this.directCreate(dramaId, b, undefined, locale)

    const llmProviderId = this.deps.llm.defaultProvider
    const llmProvider = llmProviderId ? this.deps.llm.providers.get(llmProviderId) : undefined
    if (!llmProvider) return this.directCreate(dramaId, b, planNotes.noLlm(locale), locale)

    const db = this.deps.db
    // 显性锚点(画布卡片 + 手动资源)的标签,用于让 Agent 只补充未覆盖实体。
    const anchorLabels = Array.isArray((b['brief'] as Body | undefined)?.['references'])
      ? ((b['brief'] as Body)['references'] as string[])
      : []
    let submitted: JobDto | null = null
    let submission: Promise<JobDto> | null = null
    const submitTool = tool({
      description: pick(SUBMIT_DESCRIPTION, locale),
      inputSchema: z.object({
        characterIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        setIds: z.array(z.string().min(1).max(100)).max(4).optional(),
        locationIds: z.array(z.string().min(1).max(100)).max(4).optional(),
        propIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        prompt: z.string().min(1).max(1500).optional().describe(pick(SUBMIT_INPUT_DESCRIPTIONS.prompt, locale)),
        characterLooks: z
          .array(
            z.object({
              characterId: z.string().min(1).max(100),
              lookName: z.string().min(1).max(40).optional(),
            }),
          )
          .max(8)
          .optional(),
        materials: z
          .array(
            z.object({
              assetId: z.string().min(1).max(100).optional(),
              characterId: z.string().min(1).max(100).optional(),
              purpose: z.string().min(1).max(100),
              scope: z.string().min(1).max(100),
            }),
          )
          .max(16)
          .optional(),
        aspectRatio: z.enum(ASPECT_RATIOS).optional().describe(pick(SUBMIT_INPUT_DESCRIPTIONS.aspectRatio, locale)),
        note: z.string().max(NOTE_MAX).optional().describe(pick(SUBMIT_INPUT_DESCRIPTIONS.note, locale)),
      }),
      execute: async (input) => {
        if (submission) throw new Error(toolErrors.submitOnce(locale))
        const collected: CollectedReference[] = []
        const missing: string[] = []
        const selectedCharacters = new Map<string, Body>()
        if (referenceMode === 'agent') {
          const looks = await readDefaultLooks(db, dramaId, input.characterIds ?? [])
          for (const id of input.characterIds ?? []) {
            const row = (
              await db.select().from(characters).where(and(eq(characters.id, id), eq(characters.dramaId, dramaId)))
            )[0]
            if (!row) throw new Error(toolErrors.entityNotFound('character', id, locale))
            selectedCharacters.set(id, {
              characterId: id,
              name: row.name,
              ...(row.avatarAssetId ? { avatarAssetId: row.avatarAssetId } : {}),
            })
            const look = looks.get(id)
            const lookReferences = look?.assets.filter((asset) => asset.role === 'reference') ?? []
            const threeView = look?.assets.find((asset) => asset.role === 'three_view')
            if (row.avatarAssetId) collected.push({ assetId: row.avatarAssetId, label: referenceText.avatar(row.name) })
            for (const asset of lookReferences) {
              collected.push({ assetId: asset.assetId, label: referenceText.styling(row.name) })
            }
            if (threeView) {
              collected.push({ assetId: threeView.assetId, label: referenceText.threeView(row.name) })
            }
            if (!row.avatarAssetId && lookReferences.length === 0 && !threeView) {
              missing.push(missingEntityLabel('character', row.name, locale))
            }
          }
          for (const id of [...(input.setIds ?? []), ...(input.locationIds ?? [])]) {
            const row = (
              await db.select().from(sets).where(and(eq(sets.id, id), eq(sets.dramaId, dramaId)))
            )[0]
            if (!row) throw new Error(toolErrors.entityNotFound('set', id, locale))
            if (row.imageAssetId) collected.push({ assetId: row.imageAssetId, label: referenceText.set(row.name) })
            if (!row.imageAssetId) missing.push(missingEntityLabel('set', row.name, locale))
          }
          for (const id of input.propIds ?? []) {
            const row = (await db.select().from(props).where(and(eq(props.id, id), eq(props.dramaId, dramaId))))[0]
            if (!row) throw new Error(toolErrors.entityNotFound('prop', id, locale))
            if (row.imageAssetId) collected.push({ assetId: row.imageAssetId, label: referenceText.prop(row.name) })
            if (!row.imageAssetId) missing.push(missingEntityLabel('prop', row.name, locale))
          }
        }

        const capabilityNote = this.capabilityNote(b, locale)
        const anchorAssetIds = Array.isArray(b['referenceImageAssetIds'])
          ? (b['referenceImageAssetIds'] as string[])
          : []
        const priorBrief = (typeof b['brief'] === 'object' && b['brief'] !== null ? b['brief'] : {}) as Body
        const anchorLabels = Array.isArray(priorBrief['references']) ? (priorBrief['references'] as string[]) : []
        const anchors = storyboardAnchors(b, anchorAssetIds, anchorLabels)
        const merged = mergeAgentReferences({
          anchorAssetIds: capabilityNote ? [] : anchors.anchorAssetIds,
          anchorLabels: anchors.anchorLabels,
          collected: capabilityNote ? [] : collected.filter(({ assetId }) => !anchors.storyboard.has(assetId)),
          maxReferences: capabilityNote ? 0 : this.referenceCap(b),
        })
        const selectionNote = [
          input.note,
          ...(missing.length > 0 ? [planNotes.missingReferences(locale, missing)] : []),
          capabilityNote,
        ].filter(Boolean).join(';') || undefined
        const preparedBody = withBrief(b, {
          references: merged.referenceLabels,
          ...(input.materials ? { materialUsages: input.materials } : {}),
          ...(selectionNote ? { note: selectionNote } : {}),
        })
        const preparedBrief = (preparedBody['brief'] as Body | undefined) ?? {}
        const characterById = new Map<string, Body>()
        for (const character of (preparedBrief['characters'] as Body[] | undefined) ?? []) {
          if (typeof character['characterId'] === 'string') {
            characterById.set(character['characterId'], character)
          }
        }
        // Agent-selected characters may be absent from the original brief
        // (e.g. prompt-only requests). Add their authoritative ids before the
        // service resolves subjects; otherwise they would never be registered.
        for (const [characterId, character] of selectedCharacters) {
          const existing = characterById.get(characterId)
          characterById.set(characterId, { ...existing, ...character })
        }
        if (input.characterLooks) {
          for (const look of input.characterLooks) {
            const character = characterById.get(look.characterId)
            if (character && look.lookName) {
              characterById.set(look.characterId, { ...character, lookName: look.lookName })
            }
          }
        }
        const charactersWithLooks = characterById.size > 0 ? [...characterById.values()] : undefined
        submission = this.videoService.createJob(dramaId, {
          ...preparedBody,
          brief: { ...preparedBrief, ...(charactersWithLooks ? { characters: charactersWithLooks } : {}) },
          ...(input.prompt ? { normalizedPrompt: input.prompt } : {}),
          ...(adaptiveAspectRatio
            ? { aspectRatio: this.supportedConcreteAspectRatio(b, input.aspectRatio) ?? 'adaptive' }
            : {}),
          referenceImageAssetIds: merged.referenceAssetIds,
          autoReferences: false,
        })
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
            await db.select({ id: characters.id, name: characters.name, appearance: characters.appearance })
              .from(characters).where(eq(characters.dramaId, dramaId))
          ).map((character) => ({ ...character, appearance: character.appearance ?? undefined })),
        }),
      }),
      list_sets: tool({
        description: pick(READ_TOOL_DESCRIPTIONS.list_sets, locale),
        inputSchema: z.object({}),
        execute: async () => ({
          sets: (
            await db.select({ id: sets.id, name: sets.name, description: sets.description })
              .from(sets).where(eq(sets.dramaId, dramaId))
          ).map((set) => ({ ...set, description: set.description ?? undefined })),
        }),
      }),
      list_props: tool({
        description: pick(READ_TOOL_DESCRIPTIONS.list_props, locale),
        inputSchema: z.object({}),
        execute: async () => ({
          props: (
            await db.select({ id: props.id, name: props.name, description: props.description })
              .from(props).where(eq(props.dramaId, dramaId))
          ).map((prop) => ({ ...prop, description: prop.description ?? undefined })),
        }),
      }),
    }

    const timeline = Array.isArray(b['timeline'])
      ? b['timeline']
      : ((b['brief'] as { shots?: unknown[] } | undefined)?.shots ?? [])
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
        ...(contentLanguage && contentLanguage !== 'zh-CN'
          ? [locale !== 'zh-CN'
            ? `Write submit_video_job.prompt entirely in ${PROMPT_LANGUAGE_NAMES[contentLanguage]}, following the source screenplay. Keep registered entity names verbatim; preserve dialogue and do not translate the prompt into another language.`
            : `submit_video_job.prompt 必须完全使用${PROMPT_LANGUAGE_NAMES[contentLanguage]}并遵循原剧本语言；登记实体名保持原文，不得把创作提示词或对白翻译成其他语言。`]
          : []),
        ...(adaptiveAspectRatio ? [plannerLines.adaptive(supportedAspectRatios.join('/'), locale)] : []),
        ...(referenceMode === 'manual' ? [plannerLines.manual(locale)] : []),
        // 显性参考已作为锚点注入:Agent 只补充画布/手动资源未覆盖的实体。
        ...(referenceMode === 'agent' && anchorLabels.length > 0
          ? [plannerLines.anchor(anchorLabels.join(locale !== 'zh-CN' ? ', ' : '、'), locale)]
          : []),
      ].join('\n'),
      prompt: [
        locale !== 'zh-CN' ? 'Content of this roll:' : '本次整卷内容:',
        prompt,
        locale !== 'zh-CN' ? 'Shot timeline:' : '镜头时间轴:',
        JSON.stringify(timeline),
      ].join('\n'),
      tools: { ...(referenceMode === 'agent' ? readTools : {}), submit_video_job: submitTool },
      stopWhen: stepCountIs(4),
      maxRetries: 1,
      abortSignal: controller.signal,
    })
    planning.catch(() => undefined)

    try {
      const result = await Promise.race([planning, timeout])
      const call = result.steps.flatMap((step) => step.toolCalls).find((tc) => tc.toolName === 'submit_video_job')
      if (!call || !submitted) {
        if (submission) return submission
        return this.directCreate(dramaId, b, planNotes.notSubmitted(locale), locale)
      }
      return submitted
    } catch (err) {
      // 工具可能已成功创建,或 provider 提交仍在进行;两种情况下都只能等待原任务,
      // 不能在规划后续失败/超时时再降级创建第二个任务。
      if (submission) return submission
      console.error('[videogen] agent planning failed, falling back to direct submit:', err)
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
