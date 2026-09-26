import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { assets, videoGenJobs } from '../db/schema.js'
import { storeAsset } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import type { GenJobAdvancer } from '../genjobs.js'
import { templateComposer, type VideoBrief, type VideoBriefCharacter } from './compose.js'
import { isVideoGenError, VideoGenError } from './errors.js'
import { extractLastFrame } from './frames.js'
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
  /** 尾帧接力: frame extracted from the first finalized video, when ffmpeg ran. */
  lastFrameAssetId: string | null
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
    lastFrameAssetId: row.lastFrameAssetId ?? null,
    error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? '' } : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** Normalized request fields persisted on the job row (frame bytes stay out). */
type PersistedRequest = Omit<VideoGenRequest, 'firstFrame' | 'lastFrame' | 'frameUrls'> & {
  shotId?: string
  /** 制片胶卷: scene the roll belongs to. */
  sceneId?: string
  /** 制片胶卷: roll the job was shot from; groups jobs into one roll's versions. */
  rollId?: string
  firstFrameAssetId?: string
  lastFrameAssetId?: string
  /** Structured materials the web client assembled from the workspace. */
  brief?: VideoBrief
  /** Roll-level shot timeline (mirrored into the composed prompt). */
  timeline?: { text: string; durationSec: number; shotId?: string; keyframeAssetId?: string }[]
  /** 手动关键帧降级:provider 不支持多关键帧拼接,只按首帧 + 文本时间轴生成。 */
  keyframeDegraded?: boolean
  /** Roll-level art style preset/free text. */
  artStyle?: string
  /** 制作水平: which model tier the roll was shot at. */
  productionLevel?: ProductionLevel
  /** The final prompt actually sent to the provider (after composition). */
  composedPrompt?: string
  /** 'template' | 'minimax-chat' — which composer produced composedPrompt. */
  composerEngine?: string
}

const MODES: VideoGenMode[] = ['text_to_video', 'image_to_video']
const RESOLUTIONS: VideoGenResolution[] = ['480p', '720p', '1080p', '4k']

const BRIEF_NAME_MAX = 100
const BRIEF_LONG_MAX = 500
const BRIEF_CHARACTERS_MAX = 8
const BRIEF_SHOTS_MAX = 24

/** 制作水平: production level selects the model tier when no explicit model is given. */
export type ProductionLevel = 'classic' | 'ultra'
const PRODUCTION_LEVELS: ProductionLevel[] = ['classic', 'ultra']

/**
 * 院线级 model per provider; classic stays at the provider's own default.
 * Override per provider via VIDEO_GEN_ULTRA_MODEL_<ID> (id uppercased,
 * dashes → underscores), e.g. VIDEO_GEN_ULTRA_MODEL_MINIMAX_VIDEO.
 */
const ULTRA_MODELS: Record<string, string | undefined> = {
  seedance: undefined,
  'kling-video': undefined,
  veo: undefined,
  'minimax-video': undefined,
}

function briefString(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || value.length > max) {
    throw new VideoGenError('INVALID_REQUEST', `brief.${field} must be a string of at most ${max} chars`)
  }
  return value
}

/**
 * Validate + normalize the structured materials brief the web client assembles
 * (mentions → characters, scene heading → location). Asset ids are persisted
 * for audit only — reference images never enter the video request itself.
 */
export function parseVideoBrief(value: unknown): VideoBrief {
  if (typeof value !== 'object' || value === null) {
    throw new VideoGenError('INVALID_REQUEST', 'brief must be an object')
  }
  const b = value as Record<string, unknown>

  const shotDescription = briefString(b['shotDescription'], 'shotDescription', BRIEF_LONG_MAX)
  if (shotDescription === undefined) {
    throw new VideoGenError('INVALID_REQUEST', 'brief.shotDescription is required')
  }

  const rawCamera = b['camera']
  const camera: VideoBrief['camera'] = {}
  if (rawCamera !== undefined && rawCamera !== null) {
    if (typeof rawCamera !== 'object') {
      throw new VideoGenError('INVALID_REQUEST', 'brief.camera must be an object')
    }
    const c = rawCamera as Record<string, unknown>
    const framing = briefString(c['framing'], 'camera.framing', BRIEF_NAME_MAX)
    const angle = briefString(c['angle'], 'camera.angle', BRIEF_NAME_MAX)
    const movement = briefString(c['movement'], 'camera.movement', BRIEF_NAME_MAX)
    const lens = briefString(c['lens'], 'camera.lens', BRIEF_NAME_MAX)
    if (framing !== undefined) camera.framing = framing
    if (angle !== undefined) camera.angle = angle
    if (movement !== undefined) camera.movement = movement
    if (lens !== undefined) camera.lens = lens
  }

  const rawCharacters = b['characters'] ?? []
  if (!Array.isArray(rawCharacters) || rawCharacters.length > BRIEF_CHARACTERS_MAX) {
    throw new VideoGenError('INVALID_REQUEST', `brief.characters must be an array of at most ${BRIEF_CHARACTERS_MAX}`)
  }
  const characters: VideoBriefCharacter[] = rawCharacters.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new VideoGenError('INVALID_REQUEST', `brief.characters[${index}] must be an object`)
    }
    const c = entry as Record<string, unknown>
    const name = briefString(c['name'], `characters[${index}].name`, BRIEF_NAME_MAX)
    if (!name) {
      throw new VideoGenError('INVALID_REQUEST', `brief.characters[${index}].name is required`)
    }
    const character: VideoBriefCharacter = { name }
    const appearance = briefString(c['appearance'], `characters[${index}].appearance`, BRIEF_LONG_MAX)
    const bio = briefString(c['bio'], `characters[${index}].bio`, BRIEF_LONG_MAX)
    const stylingNote = briefString(c['stylingNote'], `characters[${index}].stylingNote`, BRIEF_LONG_MAX)
    const gender = briefString(c['gender'], `characters[${index}].gender`, BRIEF_NAME_MAX)
    const occupation = briefString(c['occupation'], `characters[${index}].occupation`, BRIEF_NAME_MAX)
    const avatarAssetId = briefString(c['avatarAssetId'], `characters[${index}].avatarAssetId`, BRIEF_NAME_MAX)
    const stylingAssetId = briefString(c['stylingAssetId'], `characters[${index}].stylingAssetId`, BRIEF_NAME_MAX)
    if (appearance !== undefined) character.appearance = appearance
    if (bio !== undefined) character.bio = bio
    if (stylingNote !== undefined) character.stylingNote = stylingNote
    if (gender !== undefined) character.gender = gender
    if (occupation !== undefined) character.occupation = occupation
    if (avatarAssetId !== undefined) character.avatarAssetId = avatarAssetId
    if (stylingAssetId !== undefined) character.stylingAssetId = stylingAssetId
    if (c['age'] !== undefined && c['age'] !== null) {
      if (typeof c['age'] !== 'number' || !Number.isFinite(c['age'])) {
        throw new VideoGenError('INVALID_REQUEST', `brief.characters[${index}].age must be a number`)
      }
      character.age = c['age']
    }
    return character
  })

  const rawLocation = b['location']
  let location: VideoBrief['location'] = null
  if (rawLocation !== undefined && rawLocation !== null) {
    if (typeof rawLocation !== 'object') {
      throw new VideoGenError('INVALID_REQUEST', 'brief.location must be an object or null')
    }
    const l = rawLocation as Record<string, unknown>
    const name = briefString(l['name'], 'location.name', BRIEF_NAME_MAX)
    if (!name) throw new VideoGenError('INVALID_REQUEST', 'brief.location.name is required')
    const description = briefString(l['description'], 'location.description', BRIEF_LONG_MAX)
    const imageAssetId = briefString(l['imageAssetId'], 'location.imageAssetId', BRIEF_NAME_MAX)
    location = {
      name,
      ...(description !== undefined ? { description } : {}),
      ...(imageAssetId !== undefined ? { imageAssetId } : {}),
    }
  }

  const artStyle = briefString(b['artStyle'], 'artStyle', BRIEF_NAME_MAX)

  const rawShots = b['shots']
  let shots: VideoBrief['shots']
  if (rawShots !== undefined && rawShots !== null) {
    if (!Array.isArray(rawShots) || rawShots.length > BRIEF_SHOTS_MAX) {
      throw new VideoGenError('INVALID_REQUEST', `brief.shots must be an array of at most ${BRIEF_SHOTS_MAX}`)
    }
    shots = rawShots.map((entry, index) => {
      if (typeof entry !== 'object' || entry === null) {
        throw new VideoGenError('INVALID_REQUEST', `brief.shots[${index}] must be an object`)
      }
      const s = entry as Record<string, unknown>
      const text = briefString(s['text'], `shots[${index}].text`, BRIEF_LONG_MAX)
      if (!text) throw new VideoGenError('INVALID_REQUEST', `brief.shots[${index}].text is required`)
      const durationSec = s['durationSec']
      if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 60) {
        throw new VideoGenError('INVALID_REQUEST', `brief.shots[${index}].durationSec must be within (0, 60]`)
      }
      const shotId = briefString(s['shotId'], `shots[${index}].shotId`, BRIEF_NAME_MAX)
      return { text, durationSec, ...(shotId !== undefined ? { shotId } : {}) }
    })
  }

  return {
    shotDescription,
    camera,
    characters,
    location,
    ...(artStyle !== undefined ? { artStyle } : {}),
    ...(shots !== undefined ? { shots } : {}),
  }
}

/**
 * Video-generation job lifecycle.
 *
 * v1 has NO background poller (same trade-off as the image-gen service):
 * async jobs only advance when read (lazy poll inside {@link syncJobIfNeeded}).
 * Video tasks run 1–5 minutes at providers, so a job nobody reads stays
 * `running` — acceptable for a desktop-adjacent local server. The request-free
 * path is {@link advanceRunningJobs}(GenJobAdvancer 接缝):SaaS 多实例时由
 * 外置 worker 经 createGenJobSweep 定时驱动(见 src/genjobs.ts)。
 */
export class VideoGenService implements GenJobAdvancer {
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
    const sceneId = typeof b['sceneId'] === 'string' && b['sceneId'].length <= 100 ? (b['sceneId'] as string) : undefined
    if (b['sceneId'] !== undefined && sceneId === undefined) {
      throw new VideoGenError('INVALID_REQUEST', 'sceneId must be a string of at most 100 chars')
    }
    const rollId = typeof b['rollId'] === 'string' && b['rollId'].length <= 100 ? (b['rollId'] as string) : undefined
    if (b['rollId'] !== undefined && rollId === undefined) {
      throw new VideoGenError('INVALID_REQUEST', 'rollId must be a string of at most 100 chars')
    }
    const firstFrameAssetIdRaw = typeof b['firstFrameAssetId'] === 'string' ? (b['firstFrameAssetId'] as string) : undefined
    const lastFrameAssetId = typeof b['lastFrameAssetId'] === 'string' ? (b['lastFrameAssetId'] as string) : undefined
    const seed = typeof b['seed'] === 'number' ? (b['seed'] as number) : undefined
    const options = (typeof b['options'] === 'object' && b['options'] !== null ? b['options'] : {}) as VideoGenRequest['options']
    const brief = b['brief'] !== undefined && b['brief'] !== null ? parseVideoBrief(b['brief']) : undefined

    // Roll-level fields (制片胶卷): timeline/artStyle mirror into the brief
    // when no explicit brief ships, so composition always sees them.
    const artStyleBody = typeof b['artStyle'] === 'string' && b['artStyle'].length <= 100 ? (b['artStyle'] as string) : undefined
    if (b['artStyle'] !== undefined && artStyleBody === undefined) {
      throw new VideoGenError('INVALID_REQUEST', 'artStyle must be a string of at most 100 chars')
    }
    const productionLevel = (b['productionLevel'] ?? undefined) as ProductionLevel | undefined
    if (productionLevel !== undefined && !PRODUCTION_LEVELS.includes(productionLevel)) {
      throw new VideoGenError('INVALID_REQUEST', `productionLevel must be one of ${PRODUCTION_LEVELS.join(', ')}`)
    }
    const rawTimeline = b['timeline']
    let timeline: { text: string; durationSec: number; shotId?: string; keyframeAssetId?: string }[] | undefined
    if (rawTimeline !== undefined && rawTimeline !== null) {
      if (!Array.isArray(rawTimeline) || rawTimeline.length < 1 || rawTimeline.length > BRIEF_SHOTS_MAX) {
        throw new VideoGenError('INVALID_REQUEST', `timeline must be an array of 1..${BRIEF_SHOTS_MAX} shots`)
      }
      timeline = rawTimeline.map((entry, index) => {
        if (typeof entry !== 'object' || entry === null) {
          throw new VideoGenError('INVALID_REQUEST', `timeline[${index}] must be an object`)
        }
        const t = entry as Record<string, unknown>
        if (typeof t['text'] !== 'string' || t['text'].length < 1 || t['text'].length > BRIEF_LONG_MAX) {
          throw new VideoGenError('INVALID_REQUEST', `timeline[${index}].text is required (1..${BRIEF_LONG_MAX} chars)`)
        }
        if (typeof t['durationSec'] !== 'number' || !Number.isFinite(t['durationSec']) || t['durationSec'] <= 0 || t['durationSec'] > 60) {
          throw new VideoGenError('INVALID_REQUEST', `timeline[${index}].durationSec must be within (0, 60]`)
        }
        const entryShotId = typeof t['shotId'] === 'string' && t['shotId'].length <= 100 ? t['shotId'] : undefined
        if (t['keyframeAssetId'] !== undefined && (typeof t['keyframeAssetId'] !== 'string' || t['keyframeAssetId'].length < 1 || t['keyframeAssetId'].length > 100)) {
          throw new VideoGenError('INVALID_REQUEST', `timeline[${index}].keyframeAssetId must be a string of 1..100 chars`)
        }
        const keyframeAssetId = t['keyframeAssetId'] as string | undefined
        return { text: t['text'], durationSec: t['durationSec'], ...(entryShotId ? { shotId: entryShotId } : {}), ...(keyframeAssetId ? { keyframeAssetId } : {}) }
      })
    }

    const provider = this.providerFor(typeof b['provider'] === 'string' ? b['provider'] : undefined)
    // 制作水平: ultra swaps in the provider's tier model unless the caller
    // passed an explicit model; unknown tiers fall back to the default.
    const explicitModel = typeof b['model'] === 'string' ? b['model'] : undefined
    const ultraModel =
      productionLevel === 'ultra'
        ? process.env[`VIDEO_GEN_ULTRA_MODEL_${provider.id.toUpperCase().replace(/-/g, '_')}`] ?? ULTRA_MODELS[provider.id]
        : undefined
    const model = explicitModel ?? ultraModel

    if (!provider.capabilities.modes.includes(mode)) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" does not support mode "${mode}"`)
    }
    // 手动关键帧:provider 不支持多关键帧拼接时降级——首个关键帧作首帧
    // (text_to_video 下无法带帧则整体丢弃),其余关键帧只随 timeline 落库,
    // keyframeDegraded 标记供 UI 明示。
    let firstFrameAssetId = firstFrameAssetIdRaw
    let keyframeDegraded = false
    if (timeline?.some((entry) => entry.keyframeAssetId !== undefined)) {
      if (!provider.capabilities.supports.keyframes) {
        keyframeDegraded = true
        if (firstFrameAssetId === undefined && mode === 'image_to_video') {
          firstFrameAssetId = timeline.find((entry) => entry.keyframeAssetId !== undefined)?.keyframeAssetId
        }
      }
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

    // Composition (agent layer): with a brief, synthesize the final prompt
    // from the structured materials; without one the raw prompt stands (v1).
    // Roll jobs always compose: a body-level timeline/artStyle without a
    // brief still yields a minimal brief so the timeline reaches the model.
    const rawPrompt = b['prompt'] as string
    let effectiveBrief = brief
    if (effectiveBrief && (artStyleBody || timeline)) {
      effectiveBrief = {
        ...effectiveBrief,
        ...(effectiveBrief.artStyle === undefined && artStyleBody ? { artStyle: artStyleBody } : {}),
        ...(effectiveBrief.shots === undefined && timeline ? { shots: timeline } : {}),
      }
    } else if (!effectiveBrief && (artStyleBody || timeline)) {
      effectiveBrief = {
        shotDescription: rawPrompt,
        camera: {},
        characters: [],
        location: null,
        ...(artStyleBody ? { artStyle: artStyleBody } : {}),
        ...(timeline ? { shots: timeline } : {}),
      }
    }
    let composedPrompt: string | undefined
    let composerEngine: string | undefined
    if (effectiveBrief) {
      const composer = this.deps.config.composer ?? templateComposer
      const composed = await composer.compose({ brief: effectiveBrief, prompt: rawPrompt, durationSec, aspectRatio })
      composedPrompt = composed.prompt
      composerEngine = composed.engine
    }

    const persisted: PersistedRequest = {
      ...(model ? { model } : {}),
      prompt: rawPrompt,
      mode,
      aspectRatio,
      durationSec,
      resolution,
      ...(shotId ? { shotId } : {}),
      ...(sceneId ? { sceneId } : {}),
      ...(rollId ? { rollId } : {}),
      ...(firstFrameAssetId ? { firstFrameAssetId } : {}),
      ...(lastFrameAssetId ? { lastFrameAssetId } : {}),
      ...(seed !== undefined ? { seed } : {}),
      options,
      ...(brief ? { brief } : {}),
      ...(timeline ? { timeline } : {}),
      ...(keyframeDegraded ? { keyframeDegraded } : {}),
      ...(artStyleBody ? { artStyle: artStyleBody } : {}),
      ...(productionLevel ? { productionLevel } : {}),
      ...(composedPrompt !== undefined ? { composedPrompt } : {}),
      ...(composerEngine !== undefined ? { composerEngine } : {}),
    }

    const request: VideoGenRequest = {
      ...(model ? { model } : {}),
      prompt: composedPrompt ?? rawPrompt,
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
   * GenJobAdvancer:推进全部 running 任务一步(请求外路径,worker/定时器驱动)。
   * 与懒轮询共用 syncJobIfNeeded 的单步语义与并发守卫;返回本轮推进数。
   */
  async advanceRunningJobs(): Promise<number> {
    const rows = await this.deps.db
      .select()
      .from(videoGenJobs)
      .where(and(eq(videoGenJobs.status, 'running'), isNotNull(videoGenJobs.providerTaskId)))
    await Promise.all(rows.map((row) => this.syncJobIfNeeded(row)))
    return rows.length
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
    // 尾帧接力: pull the last frame of the first video so the next roll can
    // chain from it. Any extractor failure (ffmpeg missing, corrupt bytes)
    // degrades to no frame — the video itself is already stored.
    let lastFrameAssetId: string | undefined
    const firstVideo = result.videos[0]
    if (firstVideo) {
      const extractor = this.deps.config.frameExtractor ?? extractLastFrame
      const frame = await extractor(firstVideo.data).catch(() => null)
      if (frame) {
        const stored = await storeAsset(
          { db: this.deps.db, storage: this.deps.storage },
          { workspaceId: row.workspaceId, type: 'video_last_frame', buffer: frame, mimeType: 'image/jpeg' },
        )
        lastFrameAssetId = stored.assetId
      }
    }
    await this.deps.db
      .update(videoGenJobs)
      .set({
        status: 'succeeded',
        assetIdsJson: assetIds,
        ...(lastFrameAssetId ? { lastFrameAssetId } : {}),
        updatedAt: Date.now(),
      })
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
