import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { imageGenJobs, assets } from '../db/schema.js'
import type { EventBus } from '../realtime/event-bus.js'
import type { AssetType } from '../storage/assets.js'
import { ASSET_TYPES, isAssetType, storeAsset } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import type { GenJobAdvancer } from '../genjobs.js'
import { createEntityImageBindingApplier, parseEntityImageBinding } from './binding.js'
import type { EntityImageBinding } from './binding.js'
import { ImageGenError, isImageGenError } from './errors.js'
import type { ImageGenEnvConfig } from './index.js'
import type { ImageGenMode, ImageGenRequest, ImageGenResult } from './types.js'

type JobRow = typeof imageGenJobs.$inferSelect

/** Wire shape of a job as returned to clients. */
export type JobDto = {
  id: string
  dramaId: string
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
    dramaId: row.dramaId,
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
  /** Web-side index key (characterId / locationId / sceneId) for job lookup. */
  refId?: string
  /** Structured materials for the 分镜定稿/堪景 chains (audit + composition). */
  brief?: ImageBrief
  /** The final prompt actually sent to the provider (after composition). */
  composedPrompt?: string
  /** 完成时由服务端回填的实体图片字段(见 binding.ts);分镜图等无绑定。 */
  binding?: EntityImageBinding
}

/**
 * Structured materials for image jobs — the roll storyboard (分镜定稿图) and
 * scouting chains assemble these web-side, the server composes the prompt.
 */
export type ImageBrief = {
  artStyle?: string
  location?: string
  characters?: string[]
  shots?: string[]
  /**
   * 参考图说明:与 referenceAssetIds 同序的标签(「场地「旧货码头」堪景图」
   * 「角色「老周」形象图」),装配进提示词让模型把参考图和名字对上号。
   */
  references?: string[]
  /** Agent 规划说明 / 降级原因(≤200 字);不参与「参考图N」编号。 */
  note?: string
}

const BRIEF_NAME_MAX = 100
const BRIEF_LONG_MAX = 500
const BRIEF_CHARACTERS_MAX = 8
const BRIEF_SHOTS_MAX = 24
const BRIEF_REFERENCES_MAX = 16
const BRIEF_NOTE_MAX = 200

function briefString(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || value.length > max) {
    throw new ImageGenError('INVALID_REQUEST', `brief.${field} must be a string of at most ${max} chars`)
  }
  return value
}

function parseImageBrief(value: unknown): ImageBrief {
  if (typeof value !== 'object' || value === null) {
    throw new ImageGenError('INVALID_REQUEST', 'brief must be an object')
  }
  const b = value as Record<string, unknown>
  const artStyle = briefString(b['artStyle'], 'artStyle', BRIEF_NAME_MAX)
  const location = briefString(b['location'], 'location', BRIEF_NAME_MAX)
  const rawCharacters = b['characters']
  let characters: string[] | undefined
  if (rawCharacters !== undefined && rawCharacters !== null) {
    if (!Array.isArray(rawCharacters) || rawCharacters.length > BRIEF_CHARACTERS_MAX) {
      throw new ImageGenError('INVALID_REQUEST', `brief.characters must be an array of at most ${BRIEF_CHARACTERS_MAX}`)
    }
    characters = rawCharacters.map((entry, index) => {
      const name = briefString(entry, `characters[${index}]`, BRIEF_NAME_MAX)
      if (!name) throw new ImageGenError('INVALID_REQUEST', `brief.characters[${index}] must be a non-empty string`)
      return name
    })
  }
  const rawShots = b['shots']
  let shots: string[] | undefined
  if (rawShots !== undefined && rawShots !== null) {
    if (!Array.isArray(rawShots) || rawShots.length > BRIEF_SHOTS_MAX) {
      throw new ImageGenError('INVALID_REQUEST', `brief.shots must be an array of at most ${BRIEF_SHOTS_MAX}`)
    }
    shots = rawShots.map((entry, index) => {
      const text = briefString(entry, `shots[${index}]`, BRIEF_LONG_MAX)
      if (!text) throw new ImageGenError('INVALID_REQUEST', `brief.shots[${index}] must be a non-empty string`)
      return text
    })
  }
  const rawReferences = b['references']
  let references: string[] | undefined
  if (rawReferences !== undefined && rawReferences !== null) {
    if (!Array.isArray(rawReferences) || rawReferences.length > BRIEF_REFERENCES_MAX) {
      throw new ImageGenError('INVALID_REQUEST', `brief.references must be an array of at most ${BRIEF_REFERENCES_MAX}`)
    }
    references = rawReferences.map((entry, index) => {
      const label = briefString(entry, `references[${index}]`, BRIEF_NAME_MAX)
      if (!label) throw new ImageGenError('INVALID_REQUEST', `brief.references[${index}] must be a non-empty string`)
      return label
    })
  }
  const note = briefString(b['note'], 'note', BRIEF_NOTE_MAX)
  return {
    ...(artStyle !== undefined ? { artStyle } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(characters !== undefined ? { characters } : {}),
    ...(shots !== undefined ? { shots } : {}),
    ...(references !== undefined ? { references } : {}),
    ...(note !== undefined ? { note } : {}),
  }
}

/** Deterministic image-brief assembly: 风格 → 场景 → 角色 → 参考图说明 → 各镜一行 → 规划说明 → 内容. */
export function composeImageBrief(brief: ImageBrief, prompt: string): string {
  const lines: string[] = []
  if (brief.artStyle) lines.push(`美术风格:${brief.artStyle}`)
  if (brief.location) lines.push(`场景:${brief.location}`)
  if (brief.characters && brief.characters.length > 0) lines.push(`角色:${brief.characters.join('、')}`)
  brief.references?.forEach((label, index) => {
    lines.push(`参考图${index + 1}:${label}`)
  })
  brief.shots?.forEach((shot, index) => {
    lines.push(`镜头${index + 1}:${shot}`)
  })
  if (brief.note) lines.push(`规划说明:${brief.note}`)
  lines.push(`内容:${prompt.trim()}`)
  return lines.join('\n')
}

const MODES: ImageGenMode[] = ['text_to_image', 'image_to_image', 'edit']

/**
 * Image-generation job lifecycle.
 *
 * v1 has NO background poller: async jobs (Kling) only advance when a job is
 * read (lazy poll inside {@link syncJobIfNeeded}). A job nobody reads stays
 * `running` — acceptable for a desktop-adjacent local server. The request-free
 * path is {@link advanceRunningJobs}(GenJobAdvancer 接缝):SaaS 多实例时由
 * 外置 worker 经 createGenJobSweep 定时驱动(见 src/genjobs.ts)。
 */
export class ImageGenService implements GenJobAdvancer {
  private applyBinding: ReturnType<typeof createEntityImageBindingApplier> | null

  constructor(
    private deps: { db: Db; storage: ObjectStorage; config: ImageGenEnvConfig; events?: EventBus },
  ) {
    // events 缺省时回填静默关闭(仅测试构造);生产两个装配点都须传入。
    this.applyBinding = deps.events
      ? createEntityImageBindingApplier({ db: deps.db, storage: deps.storage, events: deps.events })
      : null
  }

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

  async createJob(dramaId: string, body: unknown): Promise<JobDto> {
    const b = body as Record<string, unknown>
    if (typeof b !== 'object' || b === null) throw new ImageGenError('INVALID_REQUEST', 'job body must be an object')
    if (typeof b['prompt'] !== 'string' || b['prompt'].length < 1 || b['prompt'].length > 4000) {
      throw new ImageGenError('INVALID_REQUEST', 'prompt is required (1..4000 chars)')
    }
    if (!isAssetType(b['targetAssetType'])) {
      throw new ImageGenError('INVALID_REQUEST', `targetAssetType must be one of ${ASSET_TYPES.join(', ')}`)
    }
    const targetAssetType = b['targetAssetType'] as AssetType

    let mode = (b['mode'] ?? 'text_to_image') as ImageGenMode
    if (!MODES.includes(mode)) throw new ImageGenError('INVALID_REQUEST', `mode must be one of ${MODES.join(', ')}`)

    const sizeRaw = b['size'] as { width?: number; height?: number } | undefined
    const width = typeof sizeRaw?.width === 'number' ? sizeRaw.width : 1024
    const height = typeof sizeRaw?.height === 'number' ? sizeRaw.height : 1024
    if (width < 256 || width > 4096 || height < 256 || height > 4096) {
      throw new ImageGenError('INVALID_REQUEST', 'size.width/height must be within 256..4096')
    }

    const rawReferenceAssetIds = Array.isArray(b['referenceAssetIds'])
      ? (b['referenceAssetIds'] as unknown[])
      : []
    if (rawReferenceAssetIds.some((x) => typeof x !== 'string')) {
      throw new ImageGenError('INVALID_REQUEST', 'referenceAssetIds must be an array of asset id strings')
    }
    let referenceAssetIds = rawReferenceAssetIds as string[]
    const referenceMissingPolicy = b['referenceMissingPolicy']
    if (referenceMissingPolicy !== undefined && referenceMissingPolicy !== 'skip') {
      throw new ImageGenError('INVALID_REQUEST', 'referenceMissingPolicy must be "skip"')
    }
    const maskAssetId = typeof b['maskAssetId'] === 'string' ? b['maskAssetId'] : undefined
    const n = typeof b['n'] === 'number' ? Math.min(Math.max(Math.floor(b['n']), 1), 10) : 1
    const seed = typeof b['seed'] === 'number' ? b['seed'] : undefined
    const quality = typeof b['quality'] === 'string' ? (b['quality'] as ImageGenRequest['quality']) : undefined
    const negativePrompt = typeof b['negativePrompt'] === 'string' ? b['negativePrompt'] : undefined
    const options = (typeof b['options'] === 'object' && b['options'] !== null ? b['options'] : {}) as ImageGenRequest['options']
    const refId = typeof b['refId'] === 'string' && b['refId'].length <= 100 ? (b['refId'] as string) : undefined
    if (b['refId'] !== undefined && refId === undefined) {
      throw new ImageGenError('INVALID_REQUEST', 'refId must be a string of at most 100 chars')
    }
    let brief = b['brief'] !== undefined && b['brief'] !== null ? parseImageBrief(b['brief']) : undefined
    const binding = parseEntityImageBinding(b['binding'])
    const rawPrompt = b['prompt'] as string

    const provider = this.providerFor(typeof b['provider'] === 'string' ? b['provider'] : undefined)
    const model = typeof b['model'] === 'string' ? b['model'] : undefined

    // Resolve reference assets: row gives the true mimeType + existence
    // check, storage gives the bytes. URLs are built for URL-only providers.
    const references: { mimeType: string; data: Buffer }[] = []
    const keptReferenceIndexes: number[] = []
    let missingReferenceCount = 0
    for (const [index, assetId] of referenceAssetIds.entries()) {
      const row = (await this.deps.db.select().from(assets).where(eq(assets.id, assetId)))[0]
      const data = row ? await this.deps.storage.get(assetId) : null
      if (!row || data === null) {
        if (referenceMissingPolicy !== 'skip') {
          if (!row) throw new ImageGenError('INVALID_REQUEST', `reference asset not found: ${assetId}`)
          throw new ImageGenError('INVALID_REQUEST', `reference asset file missing: ${assetId}`)
        }
        missingReferenceCount += 1
        continue
      }
      references.push({ mimeType: row.mimeType, data })
      keptReferenceIndexes.push(index)
    }
    if (missingReferenceCount > 0) {
      referenceAssetIds = keptReferenceIndexes.map((index) => referenceAssetIds[index]!)
      const priorLabels = brief?.references
      const labels = priorLabels
        ? keptReferenceIndexes.map((index) => priorLabels[index]).filter((label): label is string => label !== undefined)
        : undefined
      const missingNote = `缺少参考图:已跳过 ${missingReferenceCount} 个失效素材`
      const priorNote = brief?.note
      brief = {
        ...brief,
        ...(labels ? { references: labels } : {}),
        note: priorNote ? `${priorNote};${missingNote}`.slice(0, BRIEF_NOTE_MAX) : missingNote,
      }
      if (referenceAssetIds.length === 0 && mode === 'image_to_image') mode = 'text_to_image'
    }

    if (!provider.capabilities.modes.includes(mode)) {
      throw new ImageGenError('INVALID_REQUEST', `provider "${provider.id}" does not support mode "${mode}"`)
    }
    if (referenceAssetIds.length > provider.capabilities.maxReferences) {
      throw new ImageGenError('INVALID_REQUEST', `provider "${provider.id}" accepts at most ${provider.capabilities.maxReferences} reference images`)
    }
    if (maskAssetId && !provider.capabilities.supports.mask) {
      throw new ImageGenError('INVALID_REQUEST', `provider "${provider.id}" does not support masks`)
    }

    const briefPrompt = brief ? composeImageBrief(brief, rawPrompt) : undefined
    const composedPrompt = targetAssetType === 'character_avatar'
      ? `${briefPrompt ?? rawPrompt.trim()}\n构图:肩部以上的人物头像,面部占据画面主体,清晰呈现五官、脸型、发型与辨识特征,不要生成全身像。避免前景道具、装饰物或大面积发饰遮挡面部，五官与辨识特征须完整可见。`
      : briefPrompt
    let mask: { mimeType: string; data: Buffer } | undefined
    if (maskAssetId) {
      const row = (await this.deps.db.select().from(assets).where(eq(assets.id, maskAssetId)))[0]
      if (!row) throw new ImageGenError('INVALID_REQUEST', `mask asset not found: ${maskAssetId}`)
      const data = await this.deps.storage.get(maskAssetId)
      if (data === null) throw new ImageGenError('INVALID_REQUEST', `mask asset file missing: ${maskAssetId}`)
      mask = { mimeType: row.mimeType, data }
    }
    const referenceUrls = this.deps.config.publicBaseUrl
      ? referenceAssetIds.map((id) => `${this.deps.config.publicBaseUrl}/api/dramas/${encodeURIComponent(dramaId)}/assets/${id}`)
      : undefined

    const persisted: PersistedRequest = {
      ...(model ? { model } : {}),
      prompt: rawPrompt,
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
      ...(refId ? { refId } : {}),
      ...(brief ? { brief } : {}),
      ...(composedPrompt !== undefined ? { composedPrompt } : {}),
      ...(binding ? { binding } : {}),
    }

    const request: ImageGenRequest = {
      ...(model ? { model } : {}),
      prompt: composedPrompt ?? rawPrompt,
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
      dramaId,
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
    return toDto((await this.getRow(dramaId, jobId))!)
  }

  /** Read one job, advancing an async job one poll step if still running. */
  async getJob(dramaId: string, jobId: string): Promise<JobDto | null> {
    const row = await this.getRow(dramaId, jobId)
    if (!row) return null
    return toDto(await this.syncJobIfNeeded(row))
  }

  /** Recent jobs for a drama; running async jobs get a lazy poll each. */
  async listJobs(dramaId: string, limit: number): Promise<JobDto[]> {
    const rows = await this.deps.db
      .select()
      .from(imageGenJobs)
      .where(eq(imageGenJobs.dramaId, dramaId))
      .orderBy(desc(imageGenJobs.createdAt))
      .limit(limit)
    const synced = await Promise.all(rows.map((row) => this.syncJobIfNeeded(row)))
    return synced.map(toDto)
  }

  /**
   * GenJobAdvancer:推进全部 running 任务一步(请求外路径,worker/定时器驱动)。
   * 与懒轮询共用 syncJobIfNeeded 的单步语义与并发守卫;返回本轮推进数。
   */
  async advanceRunningJobs(): Promise<number> {
    const rows = await this.deps.db
      .select()
      .from(imageGenJobs)
      .where(and(eq(imageGenJobs.status, 'running'), isNotNull(imageGenJobs.providerTaskId)))
    await Promise.all(rows.map((row) => this.syncJobIfNeeded(row)))
    return rows.length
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
      return (await this.getRow(row.dramaId, row.id)) ?? row
    }
    if (result.kind === 'completed') {
      await this.finalizeJob(row.id, result)
      return (await this.getRow(row.dramaId, row.id)) ?? row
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
        { dramaId: row.dramaId, type: targetType, buffer: image.data, mimeType: image.mimeType },
      )
      assetIds.push(assetId)
    }
    await this.deps.db
      .update(imageGenJobs)
      .set({ status: 'succeeded', assetIdsJson: assetIds, updatedAt: Date.now() })
      .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.status, 'running')))
    // 实体图片绑定:完成即回填(更新字段 + 回收旧图 + SSE 广播),与谁发起、
    // 谁推进本 job 无关。回填失败不拖垮已成功的 job——资产已在库,可重试绑定。
    const binding = (row.requestJson as PersistedRequest).binding
    const firstAsset = assetIds[0]
    if (binding && firstAsset && this.applyBinding) {
      try {
        await this.applyBinding(row.dramaId, binding, firstAsset)
      } catch (err) {
        console.error('[imagegen] binding apply failed:', err)
      }
    }
  }

  private async getRow(dramaId: string, jobId: string): Promise<JobRow | undefined> {
    return (
      await this.deps.db
        .select()
        .from(imageGenJobs)
        .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.dramaId, dramaId)))
    )[0]
  }
}
