import { and, desc, eq } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { imageGenJobs, assets } from '../db/schema.js'
import type { AssetType } from '../storage/assets.js'
import { isAssetType, storeAsset } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import { ImageGenError, isImageGenError } from './errors.js'
import type { ImageGenEnvConfig } from './index.js'
import type { ImageGenMode, ImageGenRequest, ImageGenResult } from './types.js'

type JobRow = typeof imageGenJobs.$inferSelect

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

/** Normalized request fields persisted on the job row (reference bytes stay out). */
type PersistedRequest = Omit<ImageGenRequest, 'references' | 'mask' | 'referenceUrls'> & {
  targetAssetType: AssetType
  referenceAssetIds: string[]
  maskAssetId?: string
}

const MODES: ImageGenMode[] = ['text_to_image', 'image_to_image', 'edit']

/**
 * Image-generation job lifecycle.
 *
 * v1 has NO background poller: async jobs (Kling) only advance when a job is
 * read (lazy poll inside {@link syncJobIfNeeded}). A job nobody reads stays
 * `running` — acceptable for a desktop-adjacent local server; revisit with a
 * timer or SSE when the UI needs push progress.
 */
export class ImageGenService {
  constructor(
    private deps: { db: Db; storage: ObjectStorage; config: ImageGenEnvConfig },
  ) {}

  private providerFor(name: string | undefined) {
    const id = name ?? this.deps.config.defaultProvider
    if (!id) throw new ImageGenError('PROVIDER_NOT_CONFIGURED', 'no image-gen provider is configured (no API keys set)')
    const provider = this.deps.config.providers.get(id)
    if (!provider) {
      if (['openai', 'seedream', 'imagen', 'kling', 'minimax'].includes(id)) {
        throw new ImageGenError('PROVIDER_NOT_CONFIGURED', `provider "${id}" is not configured (missing API key)`)
      }
      throw new ImageGenError('INVALID_REQUEST', `unknown provider "${id}"`)
    }
    return provider
  }

  async createJob(workspaceId: string, body: unknown): Promise<JobDto> {
    const b = body as Record<string, unknown>
    if (typeof b !== 'object' || b === null) throw new ImageGenError('INVALID_REQUEST', 'job body must be an object')
    if (typeof b['prompt'] !== 'string' || b['prompt'].length < 1 || b['prompt'].length > 4000) {
      throw new ImageGenError('INVALID_REQUEST', 'prompt is required (1..4000 chars)')
    }
    if (!isAssetType(b['targetAssetType'])) {
      throw new ImageGenError('INVALID_REQUEST', 'targetAssetType must be character_avatar, character_styling, location_image or storyboard_shot')
    }
    const targetAssetType = b['targetAssetType'] as AssetType

    const mode = (b['mode'] ?? 'text_to_image') as ImageGenMode
    if (!MODES.includes(mode)) throw new ImageGenError('INVALID_REQUEST', `mode must be one of ${MODES.join(', ')}`)

    const sizeRaw = b['size'] as { width?: number; height?: number } | undefined
    const width = typeof sizeRaw?.width === 'number' ? sizeRaw.width : 1024
    const height = typeof sizeRaw?.height === 'number' ? sizeRaw.height : 1024
    if (width < 256 || width > 4096 || height < 256 || height > 4096) {
      throw new ImageGenError('INVALID_REQUEST', 'size.width/height must be within 256..4096')
    }

    const referenceAssetIds = Array.isArray(b['referenceAssetIds'])
      ? (b['referenceAssetIds'] as unknown[])
      : []
    if (referenceAssetIds.some((x) => typeof x !== 'string')) {
      throw new ImageGenError('INVALID_REQUEST', 'referenceAssetIds must be an array of asset id strings')
    }
    const maskAssetId = typeof b['maskAssetId'] === 'string' ? b['maskAssetId'] : undefined
    const n = typeof b['n'] === 'number' ? Math.min(Math.max(Math.floor(b['n']), 1), 10) : 1
    const seed = typeof b['seed'] === 'number' ? b['seed'] : undefined
    const quality = typeof b['quality'] === 'string' ? (b['quality'] as ImageGenRequest['quality']) : undefined
    const negativePrompt = typeof b['negativePrompt'] === 'string' ? b['negativePrompt'] : undefined
    const options = (typeof b['options'] === 'object' && b['options'] !== null ? b['options'] : {}) as ImageGenRequest['options']

    const provider = this.providerFor(typeof b['provider'] === 'string' ? b['provider'] : undefined)
    const model = typeof b['model'] === 'string' ? b['model'] : undefined

    if (!provider.capabilities.modes.includes(mode)) {
      throw new ImageGenError('INVALID_REQUEST', `provider "${provider.id}" does not support mode "${mode}"`)
    }
    if (referenceAssetIds.length > provider.capabilities.maxReferences) {
      throw new ImageGenError('INVALID_REQUEST', `provider "${provider.id}" accepts at most ${provider.capabilities.maxReferences} reference images`)
    }
    if (maskAssetId && !provider.capabilities.supports.mask) {
      throw new ImageGenError('INVALID_REQUEST', `provider "${provider.id}" does not support masks`)
    }

    // Resolve reference assets: row gives the true mimeType + existence
    // check, storage gives the bytes. URLs are built for URL-only providers.
    const references: { mimeType: string; data: Buffer }[] = []
    for (const assetId of referenceAssetIds) {
      const row = (await this.deps.db.select().from(assets).where(eq(assets.id, assetId as string)))[0]
      if (!row) throw new ImageGenError('INVALID_REQUEST', `reference asset not found: ${assetId}`)
      const data = await this.deps.storage.get(assetId as string)
      if (data === null) throw new ImageGenError('INVALID_REQUEST', `reference asset file missing: ${assetId}`)
      references.push({ mimeType: row.mimeType, data })
    }
    let mask: { mimeType: string; data: Buffer } | undefined
    if (maskAssetId) {
      const row = (await this.deps.db.select().from(assets).where(eq(assets.id, maskAssetId)))[0]
      if (!row) throw new ImageGenError('INVALID_REQUEST', `mask asset not found: ${maskAssetId}`)
      const data = await this.deps.storage.get(maskAssetId)
      if (data === null) throw new ImageGenError('INVALID_REQUEST', `mask asset file missing: ${maskAssetId}`)
      mask = { mimeType: row.mimeType, data }
    }
    const referenceUrls = this.deps.config.publicBaseUrl
      ? referenceAssetIds.map((id) => `${this.deps.config.publicBaseUrl}/api/workspaces/${encodeURIComponent(workspaceId)}/assets/${id}`)
      : undefined

    const persisted: PersistedRequest = {
      ...(model ? { model } : {}),
      prompt: b['prompt'] as string,
      ...(negativePrompt ? { negativePrompt } : {}),
      mode,
      size: { width, height },
      targetAssetType,
      referenceAssetIds: referenceAssetIds as string[],
      ...(maskAssetId ? { maskAssetId } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(quality ? { quality } : {}),
      n,
      options,
    }

    const request: ImageGenRequest = {
      ...(model ? { model } : {}),
      prompt: b['prompt'] as string,
      ...(negativePrompt ? { negativePrompt } : {}),
      mode,
      size: { width, height },
      references,
      ...(mask ? { mask } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(quality ? { quality } : {}),
      n,
      options,
      ...(referenceUrls ? { referenceUrls } : {}),
    }

    const now = Date.now()
    const jobId = createId('imgjob')
    await this.deps.db.insert(imageGenJobs).values({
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
          .update(imageGenJobs)
          .set({ providerTaskId: result.providerTaskId, updatedAt: Date.now() })
          .where(eq(imageGenJobs.id, jobId))
      } else {
        await this.finalizeJob(jobId, result)
      }
    } catch (err) {
      const code = isImageGenError(err) ? err.code : 'PROVIDER_ERROR'
      await this.deps.db
        .update(imageGenJobs)
        .set({ status: 'failed', errorCode: code, errorMessage: err instanceof Error ? err.message : String(err), updatedAt: Date.now() })
        .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.status, 'running')))
    }
    return toDto((await this.getRow(workspaceId, jobId))!)
  }

  /** Read one job, advancing an async job one poll step if still running. */
  async getJob(workspaceId: string, jobId: string): Promise<JobDto | null> {
    const row = await this.getRow(workspaceId, jobId)
    if (!row) return null
    return toDto(await this.syncJobIfNeeded(row))
  }

  /** Recent jobs for a workspace; running async jobs get a lazy poll each. */
  async listJobs(workspaceId: string, limit: number): Promise<JobDto[]> {
    const rows = await this.deps.db
      .select()
      .from(imageGenJobs)
      .where(eq(imageGenJobs.workspaceId, workspaceId))
      .orderBy(desc(imageGenJobs.createdAt))
      .limit(limit)
    const synced = await Promise.all(rows.map((row) => this.syncJobIfNeeded(row)))
    return synced.map(toDto)
  }

  /**
   * Poll the provider once for a running async job. Transitions are guarded
   * by UPDATE … WHERE status='running' so concurrent reads cannot finalize
   * twice (better-sqlite3 writes are synchronous, but an await on the
   * provider poll interleaves requests).
   */
  private async syncJobIfNeeded(row: JobRow): Promise<JobRow> {
    if (row.status !== 'running' || !row.providerTaskId) return row
    const provider = this.deps.config.providers.get(row.provider)
    if (!provider?.checkTask) return row
    let result: ImageGenResult
    try {
      result = await provider.checkTask(row.providerTaskId)
    } catch (err) {
      const code = isImageGenError(err) ? err.code : 'PROVIDER_ERROR'
      await this.deps.db
        .update(imageGenJobs)
        .set({ status: 'failed', errorCode: code, errorMessage: err instanceof Error ? err.message : String(err), updatedAt: Date.now() })
        .where(and(eq(imageGenJobs.id, row.id), eq(imageGenJobs.status, 'running')))
      return (await this.getRow(row.workspaceId, row.id)) ?? row
    }
    if (result.kind === 'completed') {
      await this.finalizeJob(row.id, result)
      return (await this.getRow(row.workspaceId, row.id)) ?? row
    }
    return row
  }

  /** Terminal path: provider images → object storage + assets rows → job succeeded. */
  private async finalizeJob(jobId: string, result: { kind: 'completed'; images: { data: Buffer; mimeType: string }[] }): Promise<void> {
    const row = (await this.deps.db.select().from(imageGenJobs).where(eq(imageGenJobs.id, jobId)))[0]
    if (!row || row.status !== 'running') return
    const targetType = (row.requestJson as PersistedRequest).targetAssetType as AssetType
    const assetIds: string[] = []
    for (const image of result.images) {
      const { assetId } = await storeAsset(
        { db: this.deps.db, storage: this.deps.storage },
        { workspaceId: row.workspaceId, type: targetType, buffer: image.data, mimeType: image.mimeType },
      )
      assetIds.push(assetId)
    }
    await this.deps.db
      .update(imageGenJobs)
      .set({ status: 'succeeded', assetIdsJson: assetIds, updatedAt: Date.now() })
      .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.status, 'running')))
  }

  private async getRow(workspaceId: string, jobId: string): Promise<JobRow | undefined> {
    return (
      await this.deps.db
        .select()
        .from(imageGenJobs)
        .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.workspaceId, workspaceId)))
    )[0]
  }
}
