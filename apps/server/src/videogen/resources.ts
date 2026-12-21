import { and, asc, desc, eq, isNull, lte, or } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { assets, characters, videoProviderResources } from '../db/schema.js'
import { readDefaultLook } from '../entities/looks.js'
import { storeAsset } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import type { VideoGenEnvConfig } from './index.js'
import { VideoGenError, isVideoGenError } from './errors.js'
import { computeSourceRevision, selectSubjectImages } from './subjects.js'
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
  lookId: string | null
  sourceRevision: string | null
  attemptCount: number
  nextAttemptAt: number | null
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
    lookId: row.lookId ?? null,
    sourceRevision: row.sourceRevision ?? null,
    attemptCount: row.attemptCount,
    nextAttemptAt: row.nextAttemptAt ?? null,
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
const FAILED_COOLDOWN_MS = 5 * 60_000
const SUBMIT_LEASE_MS = 2 * 60_000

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

/** Network hiccups / rate limits retry; 4xx content errors do not. */
function isTransientResourceError(err: unknown): boolean {
  const message = [
    err instanceof Error ? err.message : String(err),
    isVideoGenError(err) ? err.code : '',
  ].join(' ')
  return /(429|rate.?limit|too many requests|timeout|timed out|ECONN|ETIMEDOUT|fetch failed|network|socket hang up|\b5\d\d\b)/i.test(
    message,
  )
}

function retryDelayMs(attemptCount: number): number {
  const base = Math.min(60_000, 2_000 * 2 ** Math.max(0, attemptCount - 1))
  return base + Math.floor(Math.random() * 1_000)
}

export type SubjectReadyState = 'ready' | 'registering' | 'failed' | 'unavailable'

export type EnsuredSubject = {
  state: SubjectReadyState
  resourceId?: string
  externalId?: string
  sourceRevision?: string
  nextAttemptAt?: number
  reason?: string
}

export type CharacterSubjectState = {
  state: 'not_registered' | 'ready' | 'stale' | 'registering' | 'failed'
  provider: string | null
  lookId: string | null
  sourceRevision: string | null
  resourceId: string | null
  externalId: string | null
  nextAttemptAt: number | null
  error: { code: string; message: string } | null
  reason?: string
}

/**
 * Subject/voice resource lifecycle (Kling elements/voices, future providers).
 *
 * Saving characters/looks never calls this service. Video generation calls
 * {@link ensureSubject}: it only fingerprints and enqueues; the actual Provider
 * call runs from {@link advancePendingResources} or a lazy read. Status
 * transitions use conditional UPDATE … WHERE status=… so concurrent instances
 * cannot register the same version twice.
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

  /**
   * Idempotently resolve the subject for one character/look/material version.
   * Never calls the Provider; enqueues when no version exists yet.
   */
  async ensureSubject(input: {
    dramaId: string
    providerId: string
    characterId: string
    characterName: string
    lookId: string
    stylingNote?: string | null
    frontalAssetId: string
    referAssetIds: string[]
  }): Promise<EnsuredSubject> {
    const provider = this.deps.config.providers.get(input.providerId)
    if (!provider?.resources?.createSubject) {
      return { state: 'unavailable', reason: `provider "${input.providerId}" does not support subjects` }
    }
    const providerConfigHash = provider.configHash ?? provider.id
    const sourceRevision = computeSourceRevision(input)
    const find = async () =>
      (
        await this.deps.db
          .select()
          .from(videoProviderResources)
          .where(
            and(
              eq(videoProviderResources.dramaId, input.dramaId),
              eq(videoProviderResources.provider, input.providerId),
              eq(videoProviderResources.kind, 'subject'),
              eq(videoProviderResources.characterId, input.characterId),
              eq(videoProviderResources.lookId, input.lookId),
              eq(videoProviderResources.sourceRevision, sourceRevision),
              eq(videoProviderResources.providerConfigHash, providerConfigHash),
            ),
          )
      )[0]

    let row = await find()
    if (row) {
      if (row.status === 'failed' && (row.nextAttemptAt === null || row.nextAttemptAt <= Date.now())) {
        const now = Date.now()
        const retried = await this.deps.db
          .update(videoProviderResources)
          .set({
            status: 'queued',
            nextAttemptAt: now,
            errorCode: null,
            errorMessage: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(videoProviderResources.id, row.id),
              eq(videoProviderResources.status, 'failed'),
            ),
          )
          .returning({ id: videoProviderResources.id })
        if (retried.length > 0) {
          return { state: 'registering', resourceId: row.id, sourceRevision }
        }
        row = await find()
        if (!row) throw new VideoGenError('PROVIDER_ERROR', 'failed to requeue subject resource')
      }
      return this.stateFromRow(row, sourceRevision)
    }

    const now = Date.now()
    const id = createId('vres')
    try {
      await this.deps.db.insert(videoProviderResources).values({
        id,
        dramaId: input.dramaId,
        provider: input.providerId,
        kind: 'subject',
        name: input.characterName.slice(0, NAME_MAX),
        description: (input.stylingNote ?? `角色「${input.characterName}」主体`).slice(0, DESCRIPTION_MAX),
        status: 'queued',
        characterId: input.characterId,
        lookId: input.lookId,
        sourceRevision,
        providerConfigHash,
        attemptCount: 0,
        nextAttemptAt: now,
        sourceAssetIdsJson: [input.frontalAssetId, ...input.referAssetIds],
        createdAt: now,
        updatedAt: now,
      })
    } catch {
      // Concurrent request won the unique-key race; reuse its row.
      row = await find()
      if (!row) throw new VideoGenError('PROVIDER_ERROR', 'failed to create subject resource')
      return this.stateFromRow(row, sourceRevision)
    }
    return { state: 'registering', resourceId: id, sourceRevision }
  }

  private stateFromRow(row: ResourceRow, sourceRevision: string): EnsuredSubject {
    if (row.status === 'succeeded' && row.externalId) {
      return {
        state: 'ready',
        resourceId: row.id,
        externalId: row.externalId,
        sourceRevision,
      }
    }
    if (row.status === 'failed') {
      return {
        state: 'failed',
        resourceId: row.id,
        sourceRevision,
        ...(row.nextAttemptAt ? { nextAttemptAt: row.nextAttemptAt } : {}),
        reason: row.errorMessage ?? 'subject registration failed',
      }
    }
    return { state: 'registering', resourceId: row.id, sourceRevision }
  }

  /**
   * Derived UI state for a character's default look. No rows are created here:
   * "not registered" is computed from the current fingerprint.
   */
  async characterSubjectState(
    dramaId: string,
    opts: { characterId: string; providerId?: string },
  ): Promise<CharacterSubjectState> {
    const providerId = opts.providerId ?? this.deps.config.defaultProvider ?? null
    const provider = providerId ? this.deps.config.providers.get(providerId) : undefined
    const character = (
      await this.deps.db
        .select({ avatarAssetId: characters.avatarAssetId })
        .from(characters)
        .where(and(eq(characters.id, opts.characterId), eq(characters.dramaId, dramaId)))
    )[0]
    const look = await readDefaultLook(this.deps.db, dramaId, opts.characterId)
    const base: CharacterSubjectState = {
      state: 'not_registered',
      provider: providerId,
      lookId: look?.id ?? null,
      sourceRevision: null,
      resourceId: null,
      externalId: null,
      nextAttemptAt: null,
      error: null,
    }
    if (!character) return { ...base, reason: 'no_character' }
    if (!providerId || !provider?.resources?.createSubject) {
      return { ...base, reason: 'provider_unavailable' }
    }
    if (!look) return { ...base, reason: 'no_look' }
    const selection = selectSubjectImages({
      ...(character.avatarAssetId ? { avatarAssetId: character.avatarAssetId } : {}),
      lookAssets: look.assets,
    })
    if (!selection.ok) return { ...base, reason: selection.reason }
    const sourceRevision = computeSourceRevision(selection)
    const providerConfigHash = provider.configHash ?? provider.id
    const rows = await this.deps.db
      .select()
      .from(videoProviderResources)
      .where(
        and(
          eq(videoProviderResources.dramaId, dramaId),
          eq(videoProviderResources.provider, providerId),
          eq(videoProviderResources.kind, 'subject'),
          eq(videoProviderResources.characterId, opts.characterId),
          eq(videoProviderResources.lookId, look.id),
        ),
      )
      .orderBy(desc(videoProviderResources.createdAt))
    const current = rows.find(
      (row) => row.sourceRevision === sourceRevision && row.providerConfigHash === providerConfigHash,
    )
    const withBase = { ...base, sourceRevision }
    if (current) {
      if (current.status === 'succeeded' && current.externalId) {
        return {
          ...withBase,
          state: 'ready',
          resourceId: current.id,
          externalId: current.externalId,
        }
      }
      if (current.status === 'failed') {
        return {
          ...withBase,
          state: 'failed',
          resourceId: current.id,
          nextAttemptAt: current.nextAttemptAt ?? null,
          error: {
            code: current.errorCode ?? 'PROVIDER_ERROR',
            message: current.errorMessage ?? 'subject registration failed',
          },
        }
      }
      return { ...withBase, state: 'registering', resourceId: current.id }
    }
    const stale = rows.find((row) => row.status === 'succeeded' && row.externalId)
    if (stale) {
      return {
        ...withBase,
        state: 'stale',
        resourceId: stale.id,
        externalId: stale.externalId,
        lookId: stale.lookId ?? look.id,
      }
    }
    return withBase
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
      providerConfigHash: provider.configHash ?? provider.id,
      attemptCount: 1,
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
    const maxSampleBytes = provider.capabilities.voiceSampleMaxBytes
    if (maxSampleBytes !== undefined) {
      const sample = await this.deps.storage.get(audioAssetId)
      if (sample === null) throw new VideoGenError('INVALID_REQUEST', `audio asset file missing: ${audioAssetId}`)
      if (sample.length > maxSampleBytes) {
        throw new VideoGenError(
          'INVALID_REQUEST',
          `provider "${provider.id}" voice samples must not exceed ${Math.floor(maxSampleBytes / 1024 / 1024)} MB`,
        )
      }
    }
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
      providerConfigHash: provider.configHash ?? provider.id,
      attemptCount: 1,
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
    const conditions = [eq(videoProviderResources.dramaId, dramaId)]
    if (kind) conditions.push(eq(videoProviderResources.kind, kind))
    if (filters.characterId) {
      if (kind === 'subject') {
        conditions.push(eq(videoProviderResources.characterId, filters.characterId))
      } else if (kind !== 'voice') {
        // Combined view (subject history + usable voices): subjects belong to
        // the character, voices are a drama-level shared library.
        conditions.push(or(
          eq(videoProviderResources.characterId, filters.characterId),
          eq(videoProviderResources.kind, 'voice'),
        )!)
      }
    }
    const rows = await this.deps.db
      .select()
      .from(videoProviderResources)
      .where(and(...conditions))
      .orderBy(desc(videoProviderResources.createdAt))
    const defaultVoiceIds = new Map(
      (await this.deps.db.select({ id: characters.id, voiceResourceId: characters.voiceResourceId })
        .from(characters).where(eq(characters.dramaId, dramaId)))
        .map((character) => [character.id, character.voiceResourceId]),
    )
    const result: VideoResourceDto[] = []
    for (const row of rows) {
      const synced = await this.advanceResource(row)
      if (
        synced.kind === 'voice' && synced.origin === 'custom' && synced.characterId &&
        row.status === 'processing' && synced.status === 'succeeded' && synced.externalId &&
        defaultVoiceIds.get(synced.characterId) == null
      ) {
        await this.bindVoice(dramaId, synced.characterId, synced.id)
        defaultVoiceIds.set(synced.characterId, synced.id)
      }
      result.push(toDto(
        synced,
        filters.characterId
          ? defaultVoiceIds.get(filters.characterId) === synced.id ? synced.id : null
          : [...defaultVoiceIds.values()].includes(synced.id) ? synced.id : null,
      ))
    }
    return result
  }

  async get(dramaId: string, id: string): Promise<VideoResourceDto | null> {
    const row = await this.getRow(dramaId, id)
    if (!row) return null
    const synced = await this.advanceResource(row)
    const bound = row.kind === 'voice'
      ? (await this.deps.db.select({ id: characters.id }).from(characters)
          .where(and(eq(characters.voiceResourceId, row.id), eq(characters.dramaId, dramaId))))[0]
      : undefined
    return toDto(synced, bound ? row.id : null)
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

  /** Manual retry from the UI: clear the cooldown and enqueue again. */
  async retry(dramaId: string, id: string): Promise<VideoResourceDto | null> {
    const row = await this.getRow(dramaId, id)
    if (!row) return null
    if (row.status === 'failed') {
      await this.deps.db
        .update(videoProviderResources)
        .set({
          status: 'queued',
          nextAttemptAt: Date.now(),
          errorCode: null,
          errorMessage: null,
          updatedAt: Date.now(),
        })
        .where(
          and(
            eq(videoProviderResources.id, row.id),
            eq(videoProviderResources.dramaId, dramaId),
            eq(videoProviderResources.status, 'failed'),
          ),
        )
    }
    const next = await this.getRow(dramaId, id)
    return next ? toDto(await this.advanceResource(next)) : null
  }

  async advanceById(dramaId: string, id: string): Promise<ResourceRow | undefined> {
    const row = await this.getRow(dramaId, id)
    return row ? this.advanceResource(row) : undefined
  }

  /**
   * Sweep entrypoint: advance due queued rows and every processing row once.
   * Registered with createGenJobSweep alongside video job advancement.
   */
  async advancePendingResources(limit = 20): Promise<number> {
    const now = Date.now()
    const rows = await this.deps.db
      .select()
      .from(videoProviderResources)
      .where(
        or(
          and(
            eq(videoProviderResources.status, 'queued'),
            or(isNull(videoProviderResources.nextAttemptAt), lte(videoProviderResources.nextAttemptAt, now)),
          ),
          eq(videoProviderResources.status, 'processing'),
        ),
      )
      .orderBy(asc(videoProviderResources.updatedAt))
      .limit(limit)
    for (const row of rows) await this.advanceResource(row)
    return rows.length
  }

  private async getRow(dramaId: string, id: string): Promise<ResourceRow | undefined> {
    return (
      await this.deps.db
        .select()
        .from(videoProviderResources)
        .where(and(eq(videoProviderResources.id, id), eq(videoProviderResources.dramaId, dramaId)))
    )[0]
  }

  private async refetch(id: string): Promise<ResourceRow> {
    return (await this.deps.db.select().from(videoProviderResources).where(eq(videoProviderResources.id, id)))[0]!
  }

  /** Advance one queued/processing resource step; terminal rows are untouched. */
  private async advanceResource(row: ResourceRow): Promise<ResourceRow> {
    if (row.kind === 'voice') return this.advanceVoice(row)
    if (row.status === 'queued') return this.submitQueuedSubject(row)
    if (row.status !== 'processing') return row

    const provider = this.deps.config.providers.get(row.provider)
    if (!provider?.resources) return row

    // Crash between claim and provider submit: recycle after the submit lease.
    if (!row.providerTaskId) {
      if (Date.now() - row.updatedAt < SUBMIT_LEASE_MS) return row
      await this.deps.db
        .update(videoProviderResources)
        .set({ status: 'queued', nextAttemptAt: Date.now(), updatedAt: Date.now() })
        .where(
          and(
            eq(videoProviderResources.id, row.id),
            eq(videoProviderResources.status, 'processing'),
            isNull(videoProviderResources.providerTaskId),
          ),
        )
      return this.refetch(row.id)
    }

    const now = Date.now()
    if (row.nextAttemptAt !== null && row.nextAttemptAt > now) return row
    try {
      const check = await provider.resources.checkSubject(row.providerTaskId)
      if (check.status === 'processing') {
        await this.deps.db
          .update(videoProviderResources)
          .set({ updatedAt: now, nextAttemptAt: null })
          .where(
            and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')),
          )
        return this.refetch(row.id)
      }
      if (check.status === 'succeeded' && check.externalId) {
        await this.deps.db
          .update(videoProviderResources)
          .set({
            status: 'succeeded',
            externalId: check.externalId,
            nextAttemptAt: null,
            errorCode: null,
            errorMessage: null,
            updatedAt: now,
          })
          .where(
            and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')),
          )
      } else {
        await this.deps.db
          .update(videoProviderResources)
          .set({
            status: 'failed',
            errorCode: 'PROVIDER_ERROR',
            errorMessage: check.message ?? 'subject registration failed',
            nextAttemptAt: now + FAILED_COOLDOWN_MS,
            updatedAt: now,
          })
          .where(
            and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')),
          )
      }
    } catch (err) {
      if (isTransientResourceError(err)) {
        await this.deps.db
          .update(videoProviderResources)
          .set({ nextAttemptAt: now + retryDelayMs(row.attemptCount), updatedAt: now })
          .where(
            and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')),
          )
      } else {
        await this.deps.db
          .update(videoProviderResources)
          .set({
            status: 'failed',
            errorCode: isVideoGenError(err) ? err.code : 'PROVIDER_ERROR',
            errorMessage: err instanceof Error ? err.message : String(err),
            nextAttemptAt: now + FAILED_COOLDOWN_MS,
            updatedAt: now,
          })
          .where(
            and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')),
          )
      }
    }
    return this.refetch(row.id)
  }

  private async advanceVoice(row: ResourceRow): Promise<ResourceRow> {
    if (row.status !== 'processing' || !row.providerTaskId) return row
    const provider = this.deps.config.providers.get(row.provider)
    if (!provider?.resources) return row
    try {
      const check = await provider.resources.checkVoice(row.providerTaskId)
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
          and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')),
        )
    } catch (err) {
      await this.deps.db
        .update(videoProviderResources)
        .set({
          status: 'failed',
          errorCode: isVideoGenError(err) ? err.code : 'PROVIDER_ERROR',
          errorMessage: err instanceof Error ? err.message : String(err),
          updatedAt: Date.now(),
        })
        .where(
          and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')),
        )
    }
    return this.refetch(row.id)
  }

  /** Claim a queued row (conditional) and submit it to the Provider. */
  private async submitQueuedSubject(row: ResourceRow): Promise<ResourceRow> {
    const now = Date.now()
    if (row.nextAttemptAt !== null && row.nextAttemptAt > now) return row
    const provider = this.deps.config.providers.get(row.provider)
    if (!provider?.resources?.createSubject) {
      await this.deps.db
        .update(videoProviderResources)
        .set({
          status: 'failed',
          errorCode: 'PROVIDER_NOT_CONFIGURED',
          errorMessage: `provider "${row.provider}" does not support subjects`,
          nextAttemptAt: now + FAILED_COOLDOWN_MS,
          updatedAt: now,
        })
        .where(and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'queued')))
      return this.refetch(row.id)
    }

    const claimed = await this.deps.db
      .update(videoProviderResources)
      .set({
        status: 'processing',
        attemptCount: row.attemptCount + 1,
        nextAttemptAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(videoProviderResources.id, row.id),
          eq(videoProviderResources.dramaId, row.dramaId),
          eq(videoProviderResources.status, 'queued'),
        ),
      )
      .returning({ id: videoProviderResources.id })
    if (claimed.length === 0) return this.refetch(row.id)

    const assetIds = (row.sourceAssetIdsJson as string[] | null) ?? []
    try {
      if (assetIds.length < 2) {
        throw new VideoGenError('INVALID_REQUEST', 'subject requires a frontal image and at least one reference image')
      }
      for (const assetId of assetIds) await this.loadAsset(row.dramaId, assetId, 'image')
      const urls = assetIds.map((assetId) => this.assetUrl(row.dramaId, assetId))
      const { providerTaskId } = await provider.resources.createSubject({
        name: row.name,
        description: row.description ?? row.name,
        imageUrls: { frontal: urls[0]!, refer: urls.slice(1) },
      })
      await this.deps.db
        .update(videoProviderResources)
        .set({ providerTaskId, updatedAt: Date.now() })
        .where(
          and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')),
        )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (isTransientResourceError(err)) {
        await this.deps.db
          .update(videoProviderResources)
          .set({
            status: 'queued',
            errorCode: isVideoGenError(err) ? err.code : 'PROVIDER_ERROR',
            errorMessage: message,
            nextAttemptAt: Date.now() + retryDelayMs(row.attemptCount + 1),
            updatedAt: Date.now(),
          })
          .where(and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')))
      } else {
        await this.deps.db
          .update(videoProviderResources)
          .set({
            status: 'failed',
            errorCode: isVideoGenError(err) ? err.code : 'PROVIDER_ERROR',
            errorMessage: message,
            nextAttemptAt: Date.now() + FAILED_COOLDOWN_MS,
            updatedAt: Date.now(),
          })
          .where(and(eq(videoProviderResources.id, row.id), eq(videoProviderResources.status, 'processing')))
      }
    }
    return this.refetch(row.id)
  }
}
