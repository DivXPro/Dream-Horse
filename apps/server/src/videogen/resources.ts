import { and, desc, eq } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { assets, videoProviderResources } from '../db/schema.js'
import type { VideoGenEnvConfig } from './index.js'
import { VideoGenError, isVideoGenError } from './errors.js'
import { VIDEO_GEN_PROVIDER_IDS } from './types.js'
import type { VideoGenResourceKind, VideoGenResourceStatus } from './types.js'

type ResourceRow = typeof videoProviderResources.$inferSelect

export type VideoResourceDto = {
  id: string
  workspaceId: string
  provider: string
  kind: VideoGenResourceKind
  name: string
  description: string | null
  status: VideoGenResourceStatus
  externalId: string | null
  characterId: string | null
  sourceAssetIds: string[]
  error: { code: string; message: string } | null
  createdAt: number
  updatedAt: number
}

function toDto(row: ResourceRow): VideoResourceDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    provider: row.provider,
    kind: row.kind,
    name: row.name,
    description: row.description ?? null,
    status: row.status,
    externalId: row.externalId ?? null,
    characterId: row.characterId ?? null,
    sourceAssetIds: (row.sourceAssetIdsJson as string[] | null) ?? [],
    error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? '' } : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

const NAME_MAX = 20
const DESCRIPTION_MAX = 100
const ID_MAX = 100
const IMAGES_MAX = 4

function requireString(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    throw new VideoGenError('INVALID_REQUEST', `${field} must be a non-empty string of at most ${max} chars`)
  }
  return value.trim()
}

function optionalString(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined
  return requireString(value, field, max)
}

function idArray(value: unknown, field: string, min: number, max: number): string[] {
  if (
    !Array.isArray(value) ||
    value.length < min ||
    value.length > max ||
    value.some((item) => typeof item !== 'string' || item.length === 0 || item.length > ID_MAX)
  ) {
    throw new VideoGenError('INVALID_REQUEST', `${field} must be an array of ${min}..${max} asset id strings`)
  }
  return [...new Set(value as string[])]
}

/**
 * Subject/voice resource lifecycle (Kling elements/voices, future providers).
 *
 * Creation returns a provider task id; reads lazily poll `processing` rows once,
 * mirroring the video job pattern. Provider-specific limits (e.g. Kling's
 * 1 frontal + 1–3 refer images) are enforced by the adapter; this service
 * enforces generic shape, workspace ownership and mime types.
 */
export class VideoGenResourceService {
  constructor(private deps: { db: Db; config: VideoGenEnvConfig }) {}

  private providerFor(name: string | undefined) {
    const id = name ?? this.deps.config.defaultProvider
    if (!id) {
      throw new VideoGenError('PROVIDER_NOT_CONFIGURED', 'no video-gen provider is configured (no API keys set)')
    }
    const provider = this.deps.config.providers.get(id)
    if (!provider) {
      if ((VIDEO_GEN_PROVIDER_IDS as readonly string[]).includes(id)) {
        throw new VideoGenError('PROVIDER_NOT_CONFIGURED', `provider "${id}" is not configured (missing API key)`)
      }
      throw new VideoGenError('INVALID_REQUEST', `unknown provider "${id}"`)
    }
    if (!provider.resources) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${id}" does not support subject/voice resources`)
    }
    return { provider, resources: provider.resources }
  }

  private async loadAsset(workspaceId: string, assetId: string, kind: 'image' | 'video' | 'audio') {
    const rows = await this.deps.db
      .select()
      .from(assets)
      .where(and(eq(assets.id, assetId), eq(assets.workspaceId, workspaceId)))
    const row = rows[0]
    if (!row) throw new VideoGenError('INVALID_REQUEST', `asset not found: ${assetId}`)
    if (!row.mimeType.startsWith(`${kind}/`)) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        `asset ${assetId} is not ${kind === 'image' ? 'an image' : kind === 'video' ? 'a video' : 'an audio'} (${row.mimeType})`,
      )
    }
    return row
  }

  private assetUrl(workspaceId: string, assetId: string): string {
    const base = this.deps.config.publicBaseUrl
    if (!base) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        'video resources require reachable asset URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server',
      )
    }
    return `${base}/api/workspaces/${encodeURIComponent(workspaceId)}/assets/${assetId}`
  }

  async createSubject(workspaceId: string, body: unknown): Promise<VideoResourceDto> {
    const b = (body ?? {}) as Record<string, unknown>
    if (typeof b !== 'object' || b === null) throw new VideoGenError('INVALID_REQUEST', 'body must be an object')
    const { provider, resources } = this.providerFor(typeof b['provider'] === 'string' ? b['provider'] : undefined)
    const name = requireString(b['name'], 'name', NAME_MAX)
    const description = requireString(b['description'], 'description', DESCRIPTION_MAX)
    const characterId = optionalString(b['characterId'], 'characterId', ID_MAX)
    const voiceId = optionalString(b['voiceId'], 'voiceId', ID_MAX)
    const videoAssetId = optionalString(b['videoAssetId'], 'videoAssetId', ID_MAX)
    const rawImages = b['imageAssetIds']

    let imageAssetIds: string[] = []
    if (videoAssetId === undefined) {
      imageAssetIds = idArray(rawImages, 'imageAssetIds', 2, IMAGES_MAX)
      if (imageAssetIds.length < 2) {
        throw new VideoGenError('INVALID_REQUEST', 'imageAssetIds must contain at least 2 distinct images')
      }
    } else if (rawImages !== undefined) {
      throw new VideoGenError('INVALID_REQUEST', 'imageAssetIds and videoAssetId are mutually exclusive')
    }

    let imageUrls: { frontal: string; refer: string[] } | undefined
    let videoUrl: string | undefined
    if (videoAssetId !== undefined) {
      await this.loadAsset(workspaceId, videoAssetId, 'video')
      videoUrl = this.assetUrl(workspaceId, videoAssetId)
    } else {
      for (const assetId of imageAssetIds) await this.loadAsset(workspaceId, assetId, 'image')
      const urls = imageAssetIds.map((assetId) => this.assetUrl(workspaceId, assetId))
      imageUrls = { frontal: urls[0]!, refer: urls.slice(1) }
    }

    const { providerTaskId } = await resources.createSubject({
      name,
      description,
      ...(imageUrls ? { imageUrls } : {}),
      ...(videoUrl ? { videoUrl } : {}),
      ...(voiceId ? { voiceId } : {}),
    })
    const now = Date.now()
    const id = createId('vres')
    await this.deps.db.insert(videoProviderResources).values({
      id,
      workspaceId,
      provider: provider.id,
      kind: 'subject',
      name,
      description,
      status: 'processing',
      providerTaskId,
      ...(characterId ? { characterId } : {}),
      sourceAssetIdsJson: videoAssetId ? [videoAssetId] : imageAssetIds,
      createdAt: now,
      updatedAt: now,
    })
    return toDto((await this.getRow(workspaceId, id))!)
  }

  async createVoice(workspaceId: string, body: unknown): Promise<VideoResourceDto> {
    const b = (body ?? {}) as Record<string, unknown>
    if (typeof b !== 'object' || b === null) throw new VideoGenError('INVALID_REQUEST', 'body must be an object')
    const { provider, resources } = this.providerFor(typeof b['provider'] === 'string' ? b['provider'] : undefined)
    const name = requireString(b['name'], 'name', NAME_MAX)
    const characterId = optionalString(b['characterId'], 'characterId', ID_MAX)
    const audioAssetId = requireString(b['audioAssetId'], 'audioAssetId', ID_MAX)
    await this.loadAsset(workspaceId, audioAssetId, 'audio')
    const audioUrl = this.assetUrl(workspaceId, audioAssetId)

    const { providerTaskId } = await resources.createVoice({ name, audioUrl })
    const now = Date.now()
    const id = createId('vres')
    await this.deps.db.insert(videoProviderResources).values({
      id,
      workspaceId,
      provider: provider.id,
      kind: 'voice',
      name,
      status: 'processing',
      providerTaskId,
      ...(characterId ? { characterId } : {}),
      sourceAssetIdsJson: [audioAssetId],
      createdAt: now,
      updatedAt: now,
    })
    return toDto((await this.getRow(workspaceId, id))!)
  }

  async list(
    workspaceId: string,
    filters: { kind?: string; characterId?: string } = {},
  ): Promise<VideoResourceDto[]> {
    const kind = filters.kind
    if (kind !== undefined && kind !== 'subject' && kind !== 'voice') {
      throw new VideoGenError('INVALID_REQUEST', 'kind must be "subject" or "voice"')
    }
    const rows = await this.deps.db
      .select()
      .from(videoProviderResources)
      .where(
        and(
          eq(videoProviderResources.workspaceId, workspaceId),
          ...(kind ? [eq(videoProviderResources.kind, kind)] : []),
          ...(filters.characterId ? [eq(videoProviderResources.characterId, filters.characterId)] : []),
        ),
      )
      .orderBy(desc(videoProviderResources.createdAt))
    return Promise.all(rows.map(async (row) => toDto(await this.sync(row))))
  }

  async get(workspaceId: string, id: string): Promise<VideoResourceDto | null> {
    const row = await this.getRow(workspaceId, id)
    return row ? toDto(await this.sync(row)) : null
  }

  async delete(workspaceId: string, id: string): Promise<boolean> {
    const row = await this.getRow(workspaceId, id)
    if (!row) return false
    const provider = this.deps.config.providers.get(row.provider)
    if (row.externalId && provider?.resources?.deleteResource) {
      // best-effort: a provider-side failure must not block local cleanup.
      await provider.resources.deleteResource(row.kind, row.externalId).catch(() => undefined)
    }
    await this.deps.db.delete(videoProviderResources).where(eq(videoProviderResources.id, row.id))
    return true
  }

  private async getRow(workspaceId: string, id: string): Promise<ResourceRow | undefined> {
    return (
      await this.deps.db
        .select()
        .from(videoProviderResources)
        .where(and(eq(videoProviderResources.id, id), eq(videoProviderResources.workspaceId, workspaceId)))
    )[0]
  }

  /** Poll one processing resource once; terminal rows are returned untouched. */
  private async sync(row: ResourceRow): Promise<ResourceRow> {
    if (row.status !== 'processing' || !row.providerTaskId) return row
    const provider = this.deps.config.providers.get(row.provider)
    if (!provider?.resources) return row
    try {
      const check =
        row.kind === 'subject'
          ? await provider.resources.checkSubject(row.providerTaskId)
          : await provider.resources.checkVoice(row.providerTaskId)
      if (check.status === 'processing') return row
      await this.deps.db
        .update(videoProviderResources)
        .set({
          status: check.status,
          ...(check.externalId ? { externalId: check.externalId } : {}),
          ...(check.status === 'failed'
            ? { errorCode: 'PROVIDER_ERROR', errorMessage: check.message ?? 'resource task failed' }
            : {}),
          updatedAt: Date.now(),
        })
        .where(
          and(
            eq(videoProviderResources.id, row.id),
            eq(videoProviderResources.status, 'processing'),
          ),
        )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      await this.deps.db
        .update(videoProviderResources)
        .set({
          status: 'failed',
          errorCode: isVideoGenError(err) ? err.code : 'PROVIDER_ERROR',
          errorMessage: message,
          updatedAt: Date.now(),
        })
        .where(
          and(
            eq(videoProviderResources.id, row.id),
            eq(videoProviderResources.status, 'processing'),
          ),
        )
    }
    return (await this.deps.db.select().from(videoProviderResources).where(eq(videoProviderResources.id, row.id)))[0] ?? row
  }
}
