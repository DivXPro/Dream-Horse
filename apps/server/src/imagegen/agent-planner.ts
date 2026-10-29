import { generateText, stepCountIs, tool } from 'ai'
import type { Tool } from 'ai'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { AgentLlmEnvConfig } from '../agent/llm/types.js'
import type { Db } from '../db/index.js'
import { characters, locations, props } from '../db/schema.js'
import type { EventBus } from '../realtime/event-bus.js'
import { isAssetType } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import { ImageGenError } from './errors.js'
import type { ImageGenEnvConfig } from './index.js'
import { ImageGenService } from './service.js'
import type { JobDto } from './service.js'
import { mergeAgentReferences } from './agent-references.js'
import type { CollectedReference } from './agent-references.js'

const PLANNER_SYSTEM = [
  '你是生图参考图规划器。用户要生成一张图,提示词由用户给定,你的唯一任务是判断提示词中提到了哪些已登记的角色、场地、道具,然后调用 submit_image_job 提交生图。',
  '规则:',
  '- 先调用 list_characters / list_locations / list_props 查看已登记的实体(可只查你判断相关的类别)。',
  '- 只选提示词中明确出现、或指代能唯一对应的实体;没有把握就不选,宁缺毋滥。',
  '- 提示词提到的实体不存在时,不要编造,直接不选。',
  '- 不要改写用户提示词,不要调用 submit_image_job 之外的任何写操作;一次任务只调用一次 submit_image_job。',
  '- submit 后用一句话说明选了哪些实体、为什么。',
].join('\n')

/**
 * provider 明确不支持参考图时,机械模式也不能带 referenceAssetIds/mask——
 * service 会按 provider 能力直接拒绝。这里把参考参数降级掉,保证「能出图
 * 就先出图」;其余入口参数原样保留。
 */
function withoutReferences(body: Record<string, unknown>): Record<string, unknown> {
  const next = { ...body }
  delete next['referenceAssetIds']
  delete next['maskAssetId']
  if (next['mode'] === 'image_to_image' || next['mode'] === 'edit') next['mode'] = 'text_to_image'
  return next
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
      planTimeoutMs?: number
    },
  ) {
    this.imageService = new ImageGenService({
      db: deps.db,
      storage: deps.storage,
      config: deps.imageGen,
      ...(deps.events ? { events: deps.events } : {}),
    })
    this.planTimeoutMs = deps.planTimeoutMs ?? 60_000
  }

  /** 规划失败/超时的统一出口:带审计 note 走机械模式,能出图先出图。 */
  private async directCreate(workspaceId: string, body: Record<string, unknown>, note?: string) {
    const withNote = note ? { ...body, brief: { ...((body['brief'] as object | undefined) ?? {}), note } } : body
    return this.imageService.createJob(workspaceId, withNote)
  }

  private resolveImageProvider(body: Record<string, unknown>) {
    const id = typeof body['provider'] === 'string' ? (body['provider'] as string) : this.deps.imageGen.defaultProvider
    return id ? (this.deps.imageGen.providers.get(id) ?? null) : null
  }

  async createAgentJob(workspaceId: string, body: unknown): Promise<JobDto> {
    const b = body as Record<string, unknown>
    if (typeof b !== 'object' || b === null) {
      throw new ImageGenError('INVALID_REQUEST', 'job body must be an object')
    }
    const prompt = b['prompt']
    if (typeof prompt !== 'string' || prompt.length < 1 || prompt.length > 4000) {
      throw new ImageGenError('INVALID_REQUEST', 'prompt is required (1..4000 chars)')
    }
    if (!isAssetType(b['targetAssetType'])) {
      throw new ImageGenError('INVALID_REQUEST', 'targetAssetType must be a valid asset type')
    }

    const provider = this.resolveImageProvider(b)
    // provider 解析失败交给 service 抛同款错误(可能是未配置,应暴露而非降级)。
    if (!provider) return this.directCreate(workspaceId, b)

    // Provider 不支持参考图:规划毫无意义,直接机械模式,省一次 LLM 调用。
    if (!provider.capabilities.modes.includes('image_to_image') || provider.capabilities.maxReferences === 0) {
      return this.directCreate(
        workspaceId,
        withoutReferences(b),
        `(规划跳过:provider ${provider.id} 不支持参考图)`,
      )
    }

    const llmProviderId = this.deps.llm.defaultProvider
    const llmProvider = llmProviderId ? this.deps.llm.providers.get(llmProviderId) : undefined
    if (!llmProvider) {
      return this.directCreate(workspaceId, b, '(规划降级:未配置 Agent LLM)')
    }

    const anchorAssetIds = Array.isArray(b['referenceAssetIds']) ? (b['referenceAssetIds'] as string[]) : []
    const anchorLabels = (b['brief'] as { references?: string[] } | undefined)?.references ?? []
    const maxReferences = provider.capabilities.maxReferences
    const db = this.deps.db
    let submitted: JobDto | null = null

    const submitTool = tool({
      description:
        '提交生图任务。入参是提示词中相关实体的 id;prompt/尺寸/回填绑定等由系统按原请求注入,不要关心。' +
        '未登记的实体不要编造。一次任务只能调用一次本工具。',
      inputSchema: z.object({
        characterIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        locationIds: z.array(z.string().min(1).max(100)).max(4).optional(),
        propIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        note: z.string().max(200).optional().describe('你对本次选择的简要说明(≤200字)'),
      }),
      execute: async (input) => {
        if (submitted) throw new Error('submit_image_job 只能调用一次')
        const collected: CollectedReference[] = []
        for (const id of input.characterIds ?? []) {
          const row = (
            await db
              .select()
              .from(characters)
              .where(and(eq(characters.id, id), eq(characters.workspaceId, workspaceId)))
          )[0]
          if (!row) throw new Error(`character not found: ${id}(先用 list_characters 确认 id)`)
          if (row.avatarAssetId) collected.push({ assetId: row.avatarAssetId, label: `角色「${row.name}」形象图` })
          if (row.stylingAssetId) collected.push({ assetId: row.stylingAssetId, label: `角色「${row.name}」定妆照` })
        }
        for (const id of input.locationIds ?? []) {
          const row = (
            await db.select().from(locations).where(and(eq(locations.id, id), eq(locations.workspaceId, workspaceId)))
          )[0]
          if (!row) throw new Error(`location not found: ${id}(先用 list_locations 确认 id)`)
          if (row.imageAssetId) collected.push({ assetId: row.imageAssetId, label: `场地「${row.name}」堪景图` })
        }
        for (const id of input.propIds ?? []) {
          const row = (await db.select().from(props).where(and(eq(props.id, id), eq(props.workspaceId, workspaceId))))[0]
          if (!row) throw new Error(`prop not found: ${id}(先用 list_props 确认 id)`)
          if (row.imageAssetId) collected.push({ assetId: row.imageAssetId, label: `道具「${row.name}」设定图` })
        }
        const merged = mergeAgentReferences({ anchorAssetIds, anchorLabels, collected, maxReferences })
        const priorBrief = (b['brief'] as Record<string, unknown> | undefined) ?? {}
        submitted = await this.imageService.createJob(workspaceId, {
          ...b,
          referenceAssetIds: merged.referenceAssetIds,
          // 零参考的 image_to_image 对部分 provider(MiniMax)非法;空选择时
          // 一律回到纯文生图,不继承入口自带的 i2i/edit 模式。
          mode: merged.referenceAssetIds.length > 0 ? 'image_to_image' : 'text_to_image',
          brief: {
            ...priorBrief,
            ...(merged.referenceLabels.length > 0 ? { references: merged.referenceLabels } : {}),
            ...(input.note ? { note: input.note } : {}),
          },
        })
        return { jobId: submitted.id, status: submitted.status }
      },
    })

    const readTools: Record<string, Tool> = {
      list_characters: tool({
        description: '列出工作区已登记的角色(返回 id、名字、形象描述)',
        inputSchema: z.object({}),
        execute: async () => ({
          characters: (
            await db
              .select({ id: characters.id, name: characters.name, appearance: characters.appearance })
              .from(characters)
              .where(eq(characters.workspaceId, workspaceId))
          ).map((c) => ({ ...c, appearance: c.appearance ?? undefined })),
        }),
      }),
      list_locations: tool({
        description: '列出工作区已登记的场地(返回 id、名字、描述)',
        inputSchema: z.object({}),
        execute: async () => ({
          locations: (
            await db
              .select({ id: locations.id, name: locations.name, description: locations.description })
              .from(locations)
              .where(eq(locations.workspaceId, workspaceId))
          ).map((l) => ({ ...l, description: l.description ?? undefined })),
        }),
      }),
      list_props: tool({
        description: '列出工作区已登记的道具(返回 id、名字、描述)',
        inputSchema: z.object({}),
        execute: async () => ({
          props: (
            await db
              .select({ id: props.id, name: props.name, description: props.description })
              .from(props)
              .where(eq(props.workspaceId, workspaceId))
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
        reject(new Error(`规划超时(${this.planTimeoutMs}ms)`))
      }, this.planTimeoutMs)
    })
    const planning = generateText({
      model: llmProvider.model(),
      system: PLANNER_SYSTEM,
      prompt: `要生成的画面提示词:\n${prompt}`,
      tools: { ...readTools, submit_image_job: submitTool },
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
        return this.directCreate(workspaceId, b, '(规划降级:Agent 未提交生图请求)')
      }
      return submitted
    } catch (err) {
      console.error('[imagegen] agent planning failed, falling back to direct submit:', err)
      return this.directCreate(
        workspaceId,
        b,
        `(规划降级:规划失败 ${err instanceof Error ? err.message : String(err)})`,
      )
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}
