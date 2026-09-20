import { tool } from 'ai'
import type { Tool } from 'ai'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { characters, locations } from '../../db/schema.js'
import { ImageGenService } from '../../imagegen/service.js'
import { VideoGenService } from '../../videogen/service.js'
import type { AgentToolContext } from './registry.js'

const sizeInput = {
  width: z.number().int().min(256).max(4096).optional(),
  height: z.number().int().min(256).max(4096).optional(),
}

export function generationTools(ctx: AgentToolContext): Record<string, Tool> {
  const imageService = new ImageGenService({
    db: ctx.db,
    storage: ctx.storage,
    config: ctx.imageGen,
    ...(ctx.events ? { events: ctx.events } : {}),
  })
  const videoService = new VideoGenService({ db: ctx.db, storage: ctx.storage, config: ctx.videoGen })

  return {
    list_image_providers: tool({
      description: '列出已配置的生图 provider 及其能力(模式/尺寸/参考图上限)',
      inputSchema: z.object({}),
      execute: async () => ({
        providers: [...ctx.imageGen.providers.values()].map((p) => ({ id: p.id, capabilities: p.capabilities })),
        defaultProvider: ctx.imageGen.defaultProvider ?? null,
      }),
    }),

    // 实体形象图只许走业务工具(生图 + 服务端自动回填字段);裸 create_image_job
    // 已被本工具取代——只生成文件不回填,会产生无人引用的孤儿资产。
    generate_character_image: tool({
      description:
        '为角色生成或重新生成形象图(slot=avatar)或定妆照/三视图(slot=styling)。' +
        '任务完成后服务端自动替换角色的对应图片字段并回收旧图,无需再调用任何回填/更新工具。' +
        'styling 以既有形象图为参考(image-to-image),需角色已有形象图。',
      inputSchema: z.object({
        characterId: z.string().min(1).max(100),
        slot: z.enum(['avatar', 'styling']),
        prompt: z.string().min(1).max(4000),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const row = (
          await ctx.db
            .select({ id: characters.id, avatarAssetId: characters.avatarAssetId })
            .from(characters)
            .where(and(eq(characters.id, input.characterId), eq(characters.workspaceId, ctx.workspaceId)))
        )[0]
        if (!row) throw new Error(`character not found: ${input.characterId}(先用 list_characters 确认 id)`)
        const isAvatar = input.slot === 'avatar'
        if (!isAvatar && !row.avatarAssetId) {
          throw new Error(`character ${input.characterId} 还没有形象图,请先生成或设置 avatar 再生成定妆照`)
        }
        const job = await imageService.createJob(ctx.workspaceId, {
          prompt: input.prompt,
          targetAssetType: isAvatar ? 'character_avatar' : 'character_styling',
          mode: isAvatar ? 'text_to_image' : 'image_to_image',
          ...(isAvatar ? {} : { referenceAssetIds: [row.avatarAssetId] }),
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          refId: isAvatar ? input.characterId : `${input.characterId}:styling`,
          binding: {
            entity: 'character',
            entityId: input.characterId,
            field: isAvatar ? 'avatarAssetId' : 'stylingAssetId',
          },
          size: { width: input.width ?? 1024, height: input.height ?? 1024 },
        })
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded'
            ? '图片已生成并自动替换到角色字段'
            : '任务已提交,完成后服务端自动替换角色图片字段,无需再操作',
        }
      },
    }),

    generate_location_image: tool({
      description:
        '为场地生成或重新生成场景图。任务完成后服务端自动替换场地的 imageAssetId 并回收旧图,无需再调用任何回填/更新工具。',
      inputSchema: z.object({
        locationId: z.string().min(1).max(100),
        prompt: z.string().min(1).max(4000),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const row = (
          await ctx.db
            .select({ id: locations.id })
            .from(locations)
            .where(and(eq(locations.id, input.locationId), eq(locations.workspaceId, ctx.workspaceId)))
        )[0]
        if (!row) throw new Error(`location not found: ${input.locationId}(先用 list_locations 确认 id)`)
        const job = await imageService.createJob(ctx.workspaceId, {
          prompt: input.prompt,
          targetAssetType: 'location_image',
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          refId: input.locationId,
          binding: { entity: 'location', entityId: input.locationId, field: 'imageAssetId' },
          size: { width: input.width ?? 1024, height: input.height ?? 1024 },
        })
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded'
            ? '图片已生成并自动替换到场地字段'
            : '任务已提交,完成后服务端自动替换场地图片字段,无需再操作',
        }
      },
    }),

    list_video_providers: tool({
      description: '列出已配置的生视频 provider 及其能力',
      inputSchema: z.object({}),
      execute: async () => ({
        providers: [...ctx.videoGen.providers.values()].map((p) => ({ id: p.id, capabilities: p.capabilities })),
        defaultProvider: ctx.videoGen.defaultProvider ?? null,
      }),
    }),

    create_video_job: tool({
      description: '发起视频生成任务(异步 job)。以参考资产(如分镜图)为输入;refId 通常为 sceneId。',
      inputSchema: z.object({
        prompt: z.string().min(1).max(2500),
        provider: z.string().optional(),
        model: z.string().optional(),
        refId: z.string().max(100).optional(),
        referenceAssetIds: z.array(z.string()).max(4).optional(),
        durationSeconds: z.number().min(1).max(60).optional(),
      }),
      execute: async (input) => {
        // VideoGenService body vocabulary (see videogen/service.ts): duration
        // is `durationSec`, and reference inputs are the first/last frame
        // asset ids (mode flips to image_to_video when frames are present).
        const frames = input.referenceAssetIds ?? []
        if (frames.length > 2) {
          throw new Error('referenceAssetIds supports at most 2 entries (first/last frame)')
        }
        const job = await videoService.createJob(ctx.workspaceId, {
          prompt: input.prompt,
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          ...(input.refId ? { sceneId: input.refId } : {}),
          ...(frames.length > 0 ? { mode: 'image_to_video' } : {}),
          ...(frames[0] ? { firstFrameAssetId: frames[0] } : {}),
          ...(frames[1] ? { lastFrameAssetId: frames[1] } : {}),
          ...(input.durationSeconds !== undefined ? { durationSec: input.durationSeconds } : {}),
        })
        return { jobId: job.id, status: job.status, assetIds: job.assetIds }
      },
    }),

    get_job_status: tool({
      description: '查询生图/生视频任务状态与结果资产(读时推进异步任务)',
      inputSchema: z.object({ kind: z.enum(['image', 'video']), jobId: z.string() }),
      execute: async ({ kind, jobId }) => {
        const job = kind === 'image'
          ? await imageService.getJob(ctx.workspaceId, jobId)
          : await videoService.getJob(ctx.workspaceId, jobId)
        if (!job) return { found: false }
        return { found: true, status: job.status, assetIds: job.assetIds, error: job.error }
      },
    }),
  }
}
