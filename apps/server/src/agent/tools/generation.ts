import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { ImageGenService } from '../../imagegen/service.js'
import { VideoGenService } from '../../videogen/service.js'
import type { AgentToolContext } from './registry.js'

const imageTargetEnum = z.enum(['character_avatar', 'character_styling', 'location_image', 'storyboard_shot'])

export function generationTools(ctx: AgentToolContext): Record<string, Tool> {
  const imageService = new ImageGenService({ db: ctx.db, storage: ctx.storage, config: ctx.imageGen })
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

    create_image_job: tool({
      description: '发起生图任务(异步 job)。prompt 必填;targetAssetType 决定产出资产类型;refId 用于按人物/场地/场景索引任务。',
      inputSchema: z.object({
        prompt: z.string().min(1).max(4000),
        targetAssetType: imageTargetEnum,
        provider: z.string().optional(),
        model: z.string().optional(),
        refId: z.string().max(100).optional(),
        width: z.number().int().min(256).max(4096).optional(),
        height: z.number().int().min(256).max(4096).optional(),
      }),
      execute: async (input) => {
        const job = await imageService.createJob(ctx.workspaceId, {
          prompt: input.prompt,
          targetAssetType: input.targetAssetType,
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          ...(input.refId ? { refId: input.refId } : {}),
          size: { width: input.width ?? 1024, height: input.height ?? 1024 },
        })
        return { jobId: job.id, status: job.status, assetIds: job.assetIds }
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
