import { and, desc, eq } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { assets, videoGenJobs } from '../db/schema.js'
import { storeAsset } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import { isVideoGenError, VideoGenError } from './errors.js'
import type { VideoGenEnvConfig } from './index.js'
import type {
  VideoGenMode,
  VideoGenRequest,
  VideoGenResolution,
  VideoGenResult,
} from './types.js'

type JobRow = typeof videoGenJobs.$inferSelect

/** Wire shape of a job as returned to clients. */
export type JobDto = {
  id: string
  workspaceId: string
  provider: string
  model: string | null
  status: string
  request: unknown
  assetIds: string[] | null
  error: { code: string; message: string } | null
  createdAt: number
  updatedAt: number
}

function toDto(row: JobRow): JobDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    provider: row.provider,
    model: row.model,
    status: row.status,
    request: row.requestJson,
    assetIds: (row.assetIdsJson as string[] | null) ?? null,
    error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? '' } : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** Normalized request fields persisted on the job row (frame bytes stay out). */
type PersistedRequest = Omit<VideoGenRequest, 'firstFrame' | 'lastFrame' | 'frameUrls'> & {
  shotId?: string
  firstFrameAssetId?: string
  lastFrameAssetId?: string
}

const MODES: VideoGenMode[] = ['text_to_video', 'image_to_video']
const RESOLUTIONS: VideoGenResolution[] = ['480p', '720p', '1080p', '4k']

/**
 * Video-generation job lifecycle.
 *
 * v1 has NO background poller (same trade-off as the image-gen service):
 * async jobs only advance when read (lazy poll inside {@link syncJobIfNeeded}).
 * Video tasks run 1–5 minutes at providers, so a job nobody reads stays
 * `running` — acceptable for a desktop-adjacent local server; revisit with a
 * timer or SSE when the UI needs push progress.
 */
export class VideoGenService {
  constructor(
    private deps: { db: Db; storage: ObjectStorage; config: VideoGenEnvConfig },
  ) {}

  private providerFor(name: string | undefined) {
    const id = name ?? this.deps.config.defaultProvider
    if (!id) throw new VideoGenError('PROVIDER_NOT_CONFIGURED', 'no video-gen provider is configured (no API keys set)')
    const provider = this.deps.config.providers.get(id)
    if (!provider) {
      if (['seedance', 'kling-video', 'veo', 'minimax-video'].includes(id)) {
        throw new VideoGenError('PROVIDER_NOT_CONFIGURED', `provider "${id}" is not configured (missing API key)`)
      }
      throw new VideoGenError('INVALID_REQUEST', `unknown provider "${id}"`)
    }
    return provider
  }

  async createJob(workspaceId: string, body: unknown): Promise<JobDto> {
    const b = body as Record<string, unknown>
    if (typeof b !== 'object' || b === null) throw new VideoGenError('INVALID_REQUEST', 'job body must be an object')
    if (typeof b['prompt'] !== 'string' || b['prompt'].length < 1 || b['prompt'].length > 2500) {
      throw new VideoGenError('INVALID_REQUEST', 'prompt is required (1..2500 chars)')
    }

    const mode = (b['mode'] ?? 'text_to_video') as VideoGenMode
    if (!MODES.includes(mode)) throw new VideoGenError('INVALID_REQUEST', `mode must be one of ${MODES.join(', ')}`)

    const aspectRatio = typeof b['aspectRatio'] === 'string' ? (b['aspectRatio'] as string) : '16:9'
    if (!/^\d+:\d+$/.test(aspectRatio)) throw new VideoGenError('INVALID_REQUEST', 'aspectRatio must look like "16:9"')

    const resolution = (b['resolution'] ?? '720p') as VideoGenResolution
    if (!RESOLUTIONS.includes(resolution)) {
      throw new VideoGenError('INVALID_REQUEST', `resolution must be one of ${RESOLUTIONS.join(', ')}`)
    }
    const durationSec = typeof b['durationSec'] === 'number' ? b['durationSec'] : 5
    if (durationSec < 1 || durationSec > 60) throw new VideoGenError('INVALID_REQUEST', 'durationSec must be within 1..60')

    const shotId = typeof b['shotId'] === 'string' ? (b['shotId'] as string) : undefined
    const firstFrameAssetId = typeof b['firstFrameAssetId'] === 'string' ? (b['firstFrameAssetId'] as string) : undefined
    const lastFrameAssetId = typeof b['lastFrameAssetId'] === 'string' ? (b['lastFrameAssetId'] as string) : undefined
    const seed = typeof b['seed'] === 'number' ? (b['seed'] as number) : undefined
    const options = (typeof b['options'] === 'object' && b['options'] !== null ? b['options'] : {}) as VideoGenRequest['options']

    const provider = this.providerFor(typeof b['provider'] === 'string' ? b['provider'] : undefined)
    const model = typeof b['model'] === 'string' ? b['model'] : undefined

    if (!provider.capabilities.modes.includes(mode)) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" does not support mode "${mode}"`)
    }
    const frameCount = (firstFrameAssetId ? 1 : 0) + (lastFrameAssetId ? 1 : 0)
    if (frameCount > provider.capabilities.maxFrames) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" accepts at most ${provider.capabilities.maxFrames} reference frames`)
    }
    if (lastFrameAssetId && !provider.capabilities.supports.lastFrame) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" does not support a last frame`)
    }
    if (frameCount > 0 && mode === 'text_to_video') {
      throw new VideoGenError('INVALID_REQUEST', 'reference frames require mode "image_to_video"')
    }

    // Resolve frame assets: row gives the true mimeType + existence check,
    // storage gives the bytes. URLs are built for URL-only providers.
    const resolveFrame = async (assetId: string) => {
      const row = (await this.deps.db.select().from(assets).where(eq(assets.id, assetId)))[0]
      if (!row) throw new VideoGenError('INVALID_REQUEST', `frame asset not found: ${assetId}`)
      const data = await this.deps.storage.get(assetId)
      if (data === null) throw new VideoGenError('INVALID_REQUEST', `frame asset file missing: ${assetId}`)
      return { mimeType: row.mimeType, data }
    }
    const firstFrame = firstFrameAssetId ? await resolveFrame(firstFrameAssetId) : undefined
    const lastFrame = lastFrameAssetId ? await resolveFrame(lastFrameAssetId) : undefined

    const assetUrl = (assetId: string) =>
      `${this.deps.config.publicBaseUrl}/api/workspaces/${encodeURIComponent(workspaceId)}/assets/${assetId}`
    const frameUrls = this.deps.config.publicBaseUrl
      ? {
          ...(firstFrameAssetId ? { first: assetUrl(firstFrameAssetId) } : {}),
          ...(lastFrameAssetId ? { last: assetUrl(lastFrameAssetId) } : {}),
        }
      : undefined

    const persisted: PersistedRequest = {
      ...(model ? { model } : {}),
      prompt: b['prompt'] as string,
      mode,
      aspectRatio,
      durationSec,
      resolution,
      ...(shotId ? { shotId } : {}),
      ...(firstFrameAssetId ? { firstFrameAssetId } : {}),
      ...(lastFrameAssetId ? { lastFrameAssetId } : {}),
      ...(seed !== undefined ? { seed } : {}),
      options,
    }

    const request: VideoGenRequest = {
      ...(model ? { model } : {}),
      prompt: b['prompt'] as string,
      mode,
      aspectRatio,
      durationSec,
      resolution,
      ...(firstFrame ? { firstFrame } : {}),
      ...(lastFrame ? { lastFrame } : {}),
      ...(seed !== undefined ? { seed } : {}),
      options,
      ...(frameUrls ? { frameUrls } : {}),
    }

    const now = Date.now()
    const jobId = createId('vidjob')
    await this.deps.db.insert(videoGenJobs).values({
      id: jobId,
      workspaceId,
      provider: provider.id,
      model: model ?? null,
      status: 'running',
      requestJson: persisted,
      createdAt: now,
      updatedAt: now,
    })

    try {
      const result = await provider.generate(request)
      if (result.kind === 'pending') {
        await this.deps.db
          .update(videoGenJobs)
          .set({ providerTaskId: result.providerTaskId, updatedAt: Date.now() })
          .where(eq(videoGenJobs.id, jobId))
      } else {
        await this.finalizeJob(jobId, result)
      }
    } catch (err) {
      const code = isVideoGenError(err) ? err.code : 'PROVIDER_ERROR'
      await this.deps.db
        .update(videoGenJobs)
        .set({ status: 'failed', errorCode: code, errorMessage: err instanceof Error ? err.message : String(err), updatedAt: Date.now() })
        .where(and(eq(videoGenJobs.id, jobId), eq(videoGenJobs.status, 'running')))
    }
    return toDto((await this.getRow(workspaceId, jobId))!)
  }

  /** Read one job, advancing an async job one poll step if still running. */
  async getJob(workspaceId: string, jobId: string): Promise<JobDto | null> {
    const row = await this.getRow(workspaceId, jobId)
    if (!row) return null
    return toDto(await this.syncJobIfNeeded(row))
  }

  /** Recent jobs for a workspace; running jobs get a lazy poll each. */
  async listJobs(workspaceId: string, limit: number): Promise<JobDto[]> {
    const rows = await this.deps.db
      .select()
      .from(videoGenJobs)
      .where(eq(videoGenJobs.workspaceId, workspaceId))
      .orderBy(desc(videoGenJobs.createdAt))
      .limit(limit)
    const synced = await Promise.all(rows.map((row) => this.syncJobIfNeeded(row)))
    return synced.map(toDto)
  }

  /**
   * Poll the provider once for a running job. Transitions are guarded by
   * UPDATE … WHERE status='running' so concurrent reads cannot finalize
   * twice (better-sqlite3 writes are synchronous, but an await on the
   * provider poll interleaves requests).
   */
  private async syncJobIfNeeded(row: JobRow): Promise<JobRow> {
    if (row.status !== 'running' || !row.providerTaskId) return row
    const provider = this.deps.config.providers.get(row.provider)
    if (!provider) return row
    let result: VideoGenResult
    try {
      result = await provider.checkTask(row.providerTaskId)
    } catch (err) {
      const code = isVideoGenError(err) ? err.code : 'PROVIDER_ERROR'
      await this.deps.db
        .update(videoGenJobs)
        .set({ status: 'failed', errorCode: code, errorMessage: err instanceof Error ? err.message : String(err), updatedAt: Date.now() })
        .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'running')))
      return (await this.getRow(row.workspaceId, row.id)) ?? row
    }
    if (result.kind === 'completed') {
      await this.finalizeJob(row.id, result)
      return (await this.getRow(row.workspaceId, row.id)) ?? row
    }
    return row
  }

  /** Terminal path: provider videos → object storage + assets rows → job succeeded. */
  private async finalizeJob(jobId: string, result: { kind: 'completed'; videos: { data: Buffer; mimeType: string }[] }): Promise<void> {
    const row = (await this.deps.db.select().from(videoGenJobs).where(eq(videoGenJobs.id, jobId)))[0]
    if (!row || row.status !== 'running') return
    const assetIds: string[] = []
    for (const video of result.videos) {
      // mp4 bytes aren't decodable by image-size; storeAsset records null dims.
      const { assetId } = await storeAsset(
        { db: this.deps.db, storage: this.deps.storage },
        { workspaceId: row.workspaceId, type: 'shot_video', buffer: video.data, mimeType: video.mimeType },
      )
      assetIds.push(assetId)
    }
    await this.deps.db
      .update(videoGenJobs)
      .set({ status: 'succeeded', assetIdsJson: assetIds, updatedAt: Date.now() })
      .where(and(eq(videoGenJobs.id, jobId), eq(videoGenJobs.status, 'running')))
  }

  private async getRow(workspaceId: string, jobId: string): Promise<JobRow | undefined> {
    return (
      await this.deps.db
        .select()
        .from(videoGenJobs)
        .where(and(eq(videoGenJobs.id, jobId), eq(videoGenJobs.workspaceId, workspaceId)))
    )[0]
  }
}
