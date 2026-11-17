import { and, desc, eq, or } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { assets, characters, videoProviderResources } from '../db/schema.js'
import { storeAsset } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import type { VideoGenEnvConfig } from './index.js'
import { VideoGenError, isVideoGenError } from './errors.js'
import { VIDEO_GEN_PROVIDER_IDS } from './types.js'
import type { VideoGenPresetVoicePage, VideoGenResourceKind, VideoGenResourceStatus } from './types.js'

type ResourceRow = typeof videoProviderResources.$inferSelect

export type VideoResourceDto = {
  id: string
  dramaId: string
  provider: string
  kind: VideoGenResourceKind
  name: string
  description: string | null
  status: VideoGenResourceStatus
  externalId: string | null
  origin: 'custom' | 'provider_preset'
  sampleAssetId: string | null
  isDefault: boolean
  characterId: string | null
  sourceAssetIds: string[]
  error: { code: string; message: string } | null
  createdAt: number
  updatedAt: number
}

function toDto(row: ResourceRow, defaultVoiceResourceId: string | null = null): VideoResourceDto {
  return {
    id: row.id,
    dramaId: row.dramaId,
    provider: row.provider,
    kind: row.kind,
    name: row.name,
    description: row.description ?? null,
    status: row.status,
    externalId: row.externalId ?? null,
    origin: row.origin,
    sampleAssetId: row.sampleAssetId ?? null,
    isDefault: row.kind === 'voice' && row.id === defaultVoiceResourceId,
    characterId: row.characterId ?? null,
    sourceAssetIds: (row.sourceAssetIdsJson as string[] | null) ?? [],
    error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? '' } : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

const NAME_MAX = 20
const PRESET_VOICE_NAME_MAX = 100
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
 * enforces generic shape, drama ownership and mime types.
 */
export class VideoGenResourceService {
  constructor(private deps: { db: Db; storage: ObjectStorage; config: VideoGenEnvConfig }) {}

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

  private async loadAsset(dramaId: string, assetId: string, kind: 'image' | 'video' | 'audio') {
    const rows = await this.deps.db
      .select()
      .from(assets)
      .where(and(eq(assets.id, assetId), eq(assets.dramaId, dramaId)))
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

  private assetUrl(dramaId: string, assetId: string): string {
    const base = this.deps.config.publicBaseUrl
    if (!base) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        'video resources require reachable asset URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server',
      )
    }
    return `${base}/api/dramas/${encodeURIComponent(dramaId)}/assets/${assetId}`
  }

  async createSubject(dramaId: string, body: unknown): Promise<VideoResourceDto> {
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
      await this.loadAsset(dramaId, videoAssetId, 'video')
      videoUrl = this.assetUrl(dramaId, videoAssetId)
    } else {
      for (const assetId of imageAssetIds) await this.loadAsset(dramaId, assetId, 'image')
      const urls = imageAssetIds.map((assetId) => this.assetUrl(dramaId, assetId))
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
      dramaId,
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
    return toDto((await this.getRow(dramaId, id))!)
  }

  async createVoice(dramaId: string, body: unknown): Promise<VideoResourceDto> {
    const b = (body ?? {}) as Record<string, unknown>
    if (typeof b !== 'object' || b === null) throw new VideoGenError('INVALID_REQUEST', 'body must be an object')
    const { provider, resources } = this.providerFor(typeof b['provider'] === 'string' ? b['provider'] : undefined)
    const name = requireString(b['name'], 'name', NAME_MAX)
    const description = requireString(b['description'], 'description', DESCRIPTION_MAX)
    const characterId = optionalString(b['characterId'], 'characterId', ID_MAX)
    const audioAssetId = requireString(b['audioAssetId'], 'audioAssetId', ID_MAX)
    await this.loadAsset(dramaId, audioAssetId, 'audio')
    const audioUrl = this.assetUrl(dramaId, audioAssetId)

    const { providerTaskId } = await resources.createVoice({ name, audioUrl })
    const now = Date.now()
    const id = createId('vres')
    await this.deps.db.insert(videoProviderResources).values({
      id,
      dramaId,
      provider: provider.id,
      kind: 'voice',
      name,
      description,
      status: 'processing',
      providerTaskId,
      origin: 'custom',
      sampleAssetId: audioAssetId,
      ...(characterId ? { characterId } : {}),
      sourceAssetIdsJson: [audioAssetId],
      createdAt: now,
      updatedAt: now,
    })
    return toDto((await this.getRow(dramaId, id))!)
  }

  async listPresetVoices(
    providerName: string,
    input: { pageNum?: number; pageSize?: number },
  ): Promise<VideoGenPresetVoicePage> {
    const { resources } = this.providerFor(providerName)
    if (!resources.listPresetVoices) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${providerName}" does not expose a preset voice library`)
    }
    return resources.listPresetVoices({
      pageNum: input.pageNum ?? 1,
      pageSize: input.pageSize ?? 20,
    })
  }

  async selectPresetVoice(dramaId: string, providerName: string, body: unknown): Promise<VideoResourceDto> {
    const { provider, resources } = this.providerFor(providerName)
    if (!resources.downloadPresetVoice) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${providerName}" does not support preset voice caching`)
    }
    const b = (body ?? {}) as Record<string, unknown>
    const externalId = requireString(b['voiceId'], 'voiceId', ID_MAX)
    // Kling preset names are not limited to the 20-char custom-voice limit.
    const name = requireString(b['name'], 'name', PRESET_VOICE_NAME_MAX)
    const previewUrl = optionalString(b['previewUrl'], 'previewUrl', 4096)
    const characterId = requireString(b['characterId'], 'characterId', ID_MAX)
    const character = (
      await this.deps.db.select().from(characters).where(
        and(eq(characters.id, characterId), eq(characters.dramaId, dramaId)),
      )
    )[0]
    if (!character) throw new VideoGenError('INVALID_REQUEST', `character not found: ${characterId}`)

    const existing = (
      await this.deps.db.select().from(videoProviderResources).where(
        and(
          eq(videoProviderResources.dramaId, dramaId),
          eq(videoProviderResources.provider, provider.id),
          eq(videoProviderResources.kind, 'voice'),
          eq(videoProviderResources.origin, 'provider_preset'),
          eq(videoProviderResources.externalId, externalId),
        ),
      )
    )[0]
    if (existing?.sampleAssetId && existing.status === 'succeeded') {
      const cachedSample = await this.deps.storage.get(existing.sampleAssetId)
      if (cachedSample) {
        await this.bindVoice(dramaId, characterId, existing.id)
        return toDto((await this.getRow(dramaId, existing.id))!, existing.id)
      }
    }

    // A preset without a preview can still be used natively by Kling; it just
    // has no local sample for Seedance until one is generated later.
    let assetId: string | null = null
    if (previewUrl) {
      const { data, mimeType } = await resources.downloadPresetVoice(previewUrl)
      assetId = (await storeAsset(
        { db: this.deps.db, storage: this.deps.storage },
        { dramaId, type: 'reference_audio', buffer: data, mimeType },
      )).assetId
    }
    const now = Date.now()
    const id = existing?.id ?? createId('vres')
    await this.deps.db.insert(videoProviderResources).values({
      id,
      dramaId,
      provider: provider.id,
      kind: 'voice',
      origin: 'provider_preset',
      name,
      status: 'succeeded',
      externalId,
      sampleAssetId: assetId,
      sourceAssetIdsJson: assetId ? [assetId] : [],
      createdAt: now,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: videoProviderResources.id,
      set: {
        name,
        status: 'succeeded',
        externalId,
        sampleAssetId: assetId,
        sourceAssetIdsJson: assetId ? [assetId] : [],
        errorCode: null,
        errorMessage: null,
        updatedAt: now,
      },
    })
    if (existing?.sampleAssetId) {
      await this.deps.db.update(videoProviderResources).set({ sampleAssetId: null })
        .where(eq(videoProviderResources.id, existing.id))
      await this.deps.db.delete(assets).where(and(eq(assets.id, existing.sampleAssetId), eq(assets.dramaId, dramaId)))
      await this.deps.storage.delete(existing.sampleAssetId).catch(() => undefined)
    }
    await this.bindVoice(dramaId, characterId, id)
    return toDto((await this.getRow(dramaId, id))!, id)
  }

  async bindVoice(dramaId: string, characterId: string, resourceId: string): Promise<void> {
    const row = await this.getRow(dramaId, resourceId)
    if (!row || row.kind !== 'voice' || !row.externalId || row.status !== 'succeeded') {
      throw new VideoGenError('INVALID_REQUEST', 'only a ready voice resource can be bound to a character')
    }
    const updated = await this.deps.db.update(characters).set({
      voiceResourceId: resourceId,
      updatedAt: Date.now(),
    }).where(and(eq(characters.id, characterId), eq(characters.dramaId, dramaId))).returning({ id: characters.id })
    if (updated.length === 0) throw new VideoGenError('INVALID_REQUEST', `character not found: ${characterId}`)
  }

  async unbindVoice(dramaId: string, characterId: string, resourceId: string): Promise<void> {
    const updated = await this.deps.db.update(characters).set({
      voiceResourceId: null,
      updatedAt: Date.now(),
    }).where(and(
      eq(characters.id, characterId),
      eq(characters.dramaId, dramaId),
      eq(characters.voiceResourceId, resourceId),
    )).returning({ id: characters.id })
    if (updated.length > 0) return

    const character = (await this.deps.db
      .select({ id: characters.id })
      .from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.dramaId, dramaId))))[0]
    if (!character) throw new VideoGenError('INVALID_REQUEST', `character not found: ${characterId}`)
  }

  async list(
    dramaId: string,
    filters: { kind?: string; characterId?: string } = {},
  ): Promise<VideoResourceDto[]> {
    const kind = filters.kind
    if (kind !== undefined && kind !== 'subject' && kind !== 'voice') {
      throw new VideoGenError('INVALID_REQUEST', 'kind must be "subject" or "voice"')
    }
    const character = filters.characterId
      ? (await this.deps.db.select({ voiceResourceId: characters.voiceResourceId }).from(characters)
          .where(and(eq(characters.id, filters.characterId), eq(characters.dramaId, dramaId))))[0]
      : undefined
    const rows = await this.deps.db
      .select()
      .from(videoProviderResources)
      .where(
        and(
          eq(videoProviderResources.dramaId, dramaId),
          ...(kind ? [eq(videoProviderResources.kind, kind)] : []),
          ...(filters.characterId
            ? [or(
                eq(videoProviderResources.characterId, filters.characterId),
                ...(character?.voiceResourceId
                  ? [eq(videoProviderResources.id, character.voiceResourceId)]
                  : []),
              )!]
            : []),
        ),
      )
      .orderBy(desc(videoProviderResources.createdAt))
    const defaultVoiceIds = new Map(
      (await this.deps.db.select({ id: characters.id, voiceResourceId: characters.voiceResourceId })
        .from(characters).where(eq(characters.dramaId, dramaId)))
        .map((character) => [character.id, character.voiceResourceId]),
    )
    return Promise.all(rows.map(async (row) => {
      const synced = await this.sync(row)
      if (
        synced.kind === 'voice' && synced.origin === 'custom' && synced.characterId &&
        row.status === 'processing' && synced.status === 'succeeded' && synced.externalId &&
        defaultVoiceIds.get(synced.characterId) !== synced.id
      ) {
        await this.bindVoice(dramaId, synced.characterId, synced.id)
        defaultVoiceIds.set(synced.characterId, synced.id)
      }
      return toDto(
        synced,
        synced.characterId
          ? defaultVoiceIds.get(synced.characterId) ?? null
          : character?.voiceResourceId === synced.id
            ? synced.id
            : null,
      )
    }))
  }

  async get(dramaId: string, id: string): Promise<VideoResourceDto | null> {
    const row = await this.getRow(dramaId, id)
    if (!row) return null
    const bound = row.kind === 'voice'
      ? (await this.deps.db.select({ id: characters.id }).from(characters)
          .where(and(eq(characters.voiceResourceId, row.id), eq(characters.dramaId, dramaId))))[0]
      : undefined
    return toDto(await this.sync(row), bound ? row.id : null)
  }

  async delete(dramaId: string, id: string): Promise<boolean> {
    const row = await this.getRow(dramaId, id)
    if (!row) return false
    if (row.kind === 'voice') {
      const referenced = (await this.deps.db.select({ id: characters.id }).from(characters)
        .where(and(eq(characters.voiceResourceId, row.id), eq(characters.dramaId, dramaId)))).length > 0
      if (referenced) {
        await this.deps.db.update(characters).set({ voiceResourceId: null, updatedAt: Date.now() })
          .where(and(eq(characters.voiceResourceId, row.id), eq(characters.dramaId, dramaId)))
      }
    }
    const provider = this.deps.config.providers.get(row.provider)
    if (row.externalId && provider?.resources?.deleteResource) {
      // best-effort: a provider-side failure must not block local cleanup.
      await provider.resources.deleteResource(row.kind, row.externalId).catch(() => undefined)
    }
    await this.deps.db.delete(videoProviderResources).where(eq(videoProviderResources.id, row.id))
    return true
  }

  private async getRow(dramaId: string, id: string): Promise<ResourceRow | undefined> {
    return (
      await this.deps.db
        .select()
        .from(videoProviderResources)
        .where(and(eq(videoProviderResources.id, id), eq(videoProviderResources.dramaId, dramaId)))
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
