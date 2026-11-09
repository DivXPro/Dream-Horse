import { generateText, stepCountIs, tool } from 'ai'
import type { Tool } from 'ai'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { AgentLlmEnvConfig } from '../agent/llm/types.js'
import type { Db } from '../db/index.js'
import { characters, locations, props } from '../db/schema.js'
import type { ObjectStorage } from '../storage/types.js'
import { mergeAgentReferences } from '../imagegen/agent-references.js'
import type { CollectedReference } from '../imagegen/agent-references.js'
import { VideoGenError } from './errors.js'
import type { VideoGenEnvConfig } from './index.js'
import { VideoGenService } from './service.js'
import type { JobDto } from './service.js'

const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const
const NOTE_MAX = 200

const PLANNER_SYSTEM = [
  '你是视频外观参考规划器。根据本次整卷提示词与镜头时间轴,判断明确提到了哪些已登记的角色、场地、道具,然后调用 submit_video_job。',
  '规则:',
  '- 先调用 list_characters / list_locations / list_props 查看实体(可只查相关类别)。',
  '- 只选提示词或时间轴明确出现、或指代能唯一对应的实体;没有把握就不选。',
  '- 不存在的实体不要编造;实体缺少图片时仍提交,由系统记录缺少参考图。',
  '- 不要改写提示词、时间轴、首帧、尾帧或关键帧;一次任务只调用一次 submit_video_job。',
].join('\n')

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

/** brief 在视频接口有必填结构;规划 note/labels 不能留下非法的半截 brief。 */
function withBrief(
  body: Body,
  update: { references?: string[]; note?: string },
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
      location: prior['location'] ?? null,
      ...prior,
      ...(update.references ? { references: update.references } : {}),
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

  private referenceCap(body: Body): number {
    const provider = this.resolveVideoProvider(body)
    if (!provider) return 0
    const caps = provider.capabilities
    const maxReferences = caps.maxReferenceImages ?? 0
    if (caps.maxTotalImages === undefined) return maxReferences
    // 与 service 的实际关键帧解析一致:显式 keyframes 优先,否则取 timeline。
    const keyframeCount = Math.min(bodyKeyframes(body).length, caps.maxKeyframes ?? 0)
    return Math.max(0, Math.min(maxReferences, caps.maxTotalImages - keyframeCount))
  }

  private supportedConcreteAspectRatio(body: Body, preferred?: string): string | undefined {
    const provider = this.resolveVideoProvider(body)
    if (!provider) return undefined
    if (preferred && ASPECT_RATIOS.includes(preferred as (typeof ASPECT_RATIOS)[number]) &&
      provider.capabilities.aspectRatios.includes(preferred as (typeof ASPECT_RATIOS)[number])) {
      return preferred
    }
    return ASPECT_RATIOS.find((ratio) => provider.capabilities.aspectRatios.includes(ratio))
  }

  /** adaptive 是规划意图;不原生支持它的 provider 必须收到具体安全画幅。 */
  private withAdaptiveFallback(body: Body): Body {
    if (body['aspectRatio'] !== 'adaptive') return body
    const provider = this.resolveVideoProvider(body)
    if (!provider || provider.capabilities.aspectRatios.includes('adaptive')) return body
    const fallback = this.supportedConcreteAspectRatio(body)
    return fallback ? { ...body, aspectRatio: fallback } : body
  }

  private capabilityNote(body: Body): string | undefined {
    const provider = this.resolveVideoProvider(body)
    if (!provider) return undefined
    if ((provider.capabilities.maxReferenceImages ?? 0) === 0) {
      return `provider ${provider.id} 不支持参考图,已继续生成`
    }
    if (hasFrames(body) && provider.capabilities.supports.mixedReferences !== true) {
      return `provider ${provider.id} 不能混用外观参考与首帧/关键帧,已保留帧并继续生成`
    }
    return undefined
  }

  /** 规划失败/能力降级的统一出口:保留安全锚点,禁止 service 再自动拼接。 */
  private async directCreate(dramaId: string, body: Body, note?: string): Promise<JobDto> {
    const resolvedBody = this.withAdaptiveFallback(body)
    const provider = this.resolveVideoProvider(resolvedBody)
    // 让 service 抛原始 provider 未配置/未知错误,不把配置问题吞成降级。
    if (!provider) return this.videoService.createJob(dramaId, { ...resolvedBody, autoReferences: false })

    const capabilityNote = this.capabilityNote(resolvedBody)
    const anchorAssetIds = Array.isArray(resolvedBody['referenceImageAssetIds'])
      ? (resolvedBody['referenceImageAssetIds'] as string[])
      : []
    const priorBrief = (typeof resolvedBody['brief'] === 'object' && resolvedBody['brief'] !== null ? resolvedBody['brief'] : {}) as Body
    const anchorLabels = Array.isArray(priorBrief['references']) ? (priorBrief['references'] as string[]) : []
    const merged = mergeAgentReferences({
      anchorAssetIds: capabilityNote ? [] : anchorAssetIds,
      anchorLabels,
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

  async createAgentJob(dramaId: string, body: unknown): Promise<JobDto> {
    if (typeof body !== 'object' || body === null) {
      throw new VideoGenError('INVALID_REQUEST', 'job body must be an object')
    }
    const b = body as Body
    const prompt = b['prompt']
    if (typeof prompt !== 'string' || prompt.length < 1 || prompt.length > 2500) {
      throw new VideoGenError('INVALID_REQUEST', 'prompt is required (1..2500 chars)')
    }

    const provider = this.resolveVideoProvider(b)
    if (!provider) return this.directCreate(dramaId, b)
    const adaptiveAspectRatio = b['aspectRatio'] === 'adaptive'
    const referenceMode = b['referenceMode'] === 'manual' ? 'manual' : 'agent'
    const supportedAspectRatios = ASPECT_RATIOS.filter((ratio) => provider.capabilities.aspectRatios.includes(ratio))

    // 固定画幅且外观参考必然被能力降级时,无需花费一次 LLM 规划。
    if (!adaptiveAspectRatio && this.capabilityNote(b)) return this.directCreate(dramaId, b)

    const llmProviderId = this.deps.llm.defaultProvider
    const llmProvider = llmProviderId ? this.deps.llm.providers.get(llmProviderId) : undefined
    if (!llmProvider) return this.directCreate(dramaId, b, '(规划降级:未配置 Agent LLM)')

    const db = this.deps.db
    // 显性锚点(画布卡片 + 手动资源)的标签,用于让 Agent 只补充未覆盖实体。
    const anchorLabels = Array.isArray((b['brief'] as Body | undefined)?.['references'])
      ? ((b['brief'] as Body)['references'] as string[])
      : []
    let submitted: JobDto | null = null
    let submission: Promise<JobDto> | null = null
    const submitTool = tool({
      description: '提交视频任务。只需选择相关实体 id;adaptive 请求另选画幅。其他参数由系统按原请求注入。',
      inputSchema: z.object({
        characterIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        locationIds: z.array(z.string().min(1).max(100)).max(4).optional(),
        propIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        aspectRatio: z.enum(ASPECT_RATIOS).optional().describe('仅 adaptive 请求需要:按整卷内容选择画幅'),
        note: z.string().max(NOTE_MAX).optional().describe('本次选择说明(≤200字)'),
      }),
      execute: async (input) => {
        if (submission) throw new Error('submit_video_job 只能调用一次')
        const collected: CollectedReference[] = []
        const missing: string[] = []
        if (referenceMode === 'agent') {
          for (const id of input.characterIds ?? []) {
            const row = (
              await db.select().from(characters).where(and(eq(characters.id, id), eq(characters.dramaId, dramaId)))
            )[0]
            if (!row) throw new Error(`character not found: ${id}(先用 list_characters 确认 id)`)
            if (row.avatarAssetId) collected.push({ assetId: row.avatarAssetId, label: `角色「${row.name}」形象图` })
            if (row.stylingAssetId) collected.push({ assetId: row.stylingAssetId, label: `角色「${row.name}」定妆照` })
            if (!row.avatarAssetId && !row.stylingAssetId) missing.push(`角色「${row.name}」`)
          }
          for (const id of input.locationIds ?? []) {
            const row = (
              await db.select().from(locations).where(and(eq(locations.id, id), eq(locations.dramaId, dramaId)))
            )[0]
            if (!row) throw new Error(`location not found: ${id}(先用 list_locations 确认 id)`)
            if (row.imageAssetId) collected.push({ assetId: row.imageAssetId, label: `场地「${row.name}」堪景图` })
            if (!row.imageAssetId) missing.push(`场地「${row.name}」`)
          }
          for (const id of input.propIds ?? []) {
            const row = (await db.select().from(props).where(and(eq(props.id, id), eq(props.dramaId, dramaId))))[0]
            if (!row) throw new Error(`prop not found: ${id}(先用 list_props 确认 id)`)
            if (row.imageAssetId) collected.push({ assetId: row.imageAssetId, label: `道具「${row.name}」设定图` })
            if (!row.imageAssetId) missing.push(`道具「${row.name}」`)
          }
        }

        const capabilityNote = this.capabilityNote(b)
        const anchorAssetIds = Array.isArray(b['referenceImageAssetIds'])
          ? (b['referenceImageAssetIds'] as string[])
          : []
        const priorBrief = (typeof b['brief'] === 'object' && b['brief'] !== null ? b['brief'] : {}) as Body
        const anchorLabels = Array.isArray(priorBrief['references']) ? (priorBrief['references'] as string[]) : []
        const merged = mergeAgentReferences({
          anchorAssetIds: capabilityNote ? [] : anchorAssetIds,
          anchorLabels,
          collected: capabilityNote ? [] : collected,
          maxReferences: capabilityNote ? 0 : this.referenceCap(b),
        })
        const selectionNote = [
          input.note,
          ...(missing.length > 0 ? [`缺少参考图:${missing.join('、')}`] : []),
          capabilityNote,
        ].filter(Boolean).join(';') || undefined
        submission = this.videoService.createJob(dramaId, {
          ...withBrief(b, {
            references: merged.referenceLabels,
            ...(selectionNote ? { note: selectionNote } : {}),
          }),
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
        description: '列出剧目角色(id、名字、形象描述)',
        inputSchema: z.object({}),
        execute: async () => ({
          characters: (
            await db.select({ id: characters.id, name: characters.name, appearance: characters.appearance })
              .from(characters).where(eq(characters.dramaId, dramaId))
          ).map((character) => ({ ...character, appearance: character.appearance ?? undefined })),
        }),
      }),
      list_locations: tool({
        description: '列出剧目场地(id、名字、描述)',
        inputSchema: z.object({}),
        execute: async () => ({
          locations: (
            await db.select({ id: locations.id, name: locations.name, description: locations.description })
              .from(locations).where(eq(locations.dramaId, dramaId))
          ).map((location) => ({ ...location, description: location.description ?? undefined })),
        }),
      }),
      list_props: tool({
        description: '列出剧目道具(id、名字、描述)',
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
        reject(new Error(`规划超时(${this.planTimeoutMs}ms)`))
      }, this.planTimeoutMs)
    })
    const planning = generateText({
      model: llmProvider.model(),
      system: [
        PLANNER_SYSTEM,
        ...(adaptiveAspectRatio ? [`当前画幅为 adaptive:在 submit_video_job.aspectRatio 选择 ${supportedAspectRatios.join('/')}。`] : []),
        ...(referenceMode === 'manual' ? ['参考资源已锁定:不要选择或修改实体参考,只按需规划画幅。'] : []),
        // 显性参考已作为锚点注入:Agent 只补充画布/手动资源未覆盖的实体。
        ...(referenceMode === 'agent' && anchorLabels.length > 0
          ? [`用户已显性添加以下参考资源:${anchorLabels.join('、')}。它们已生效,不要重复选择对应实体;你只补充提示词中尚未覆盖的实体。`]
          : []),
      ].join('\n'),
      prompt: `本次整卷内容:\n${prompt}\n镜头时间轴:\n${JSON.stringify(timeline)}`,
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
        return this.directCreate(dramaId, b, '(规划降级:Agent 未提交视频请求)')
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
        `(规划降级:规划失败 ${err instanceof Error ? err.message : String(err)})`,
      )
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}
