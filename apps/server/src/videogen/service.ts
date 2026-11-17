import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { assets, characters, videoGenJobs, videoProviderResources } from '../db/schema.js'
import { REFERENCE_AUDIO_MAX_BYTES, storeAsset } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import type { GenJobAdvancer } from '../genjobs.js'
import { templateComposer, type VideoBrief, type VideoBriefCharacter } from './compose.js'
import { isVideoGenError, VideoGenError } from './errors.js'
import { extractLastFrame } from './frames.js'
import type { VideoGenEnvConfig } from './index.js'
import { VIDEO_GEN_OPERATIONS, VIDEO_GEN_PROVIDER_IDS } from './types.js'
import type {
  VideoGenFrameRef,
  VideoGenMode,
  VideoGenOperation,
  VideoGenRequest,
  VideoGenResolution,
  VideoGenResult,
} from './types.js'

type JobRow = typeof videoGenJobs.$inferSelect

/** Wire shape of a job as returned to clients. */
export type JobDto = {
  id: string
  dramaId: string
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
    dramaId: row.dramaId,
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
type PersistedRequest = Omit<
  VideoGenRequest,
  | 'firstFrame'
  | 'lastFrame'
  | 'frameUrls'
  | 'keyframes'
  | 'keyframeUrls'
  | 'referenceImages'
  | 'referenceImageUrls'
  | 'referenceImageLabels'
  | 'referenceVideos'
  | 'subjects'
  | 'voices'
> & {
  shotId?: string
  /** 制片胶片: scene the roll belongs to. */
  sceneId?: string
  /** 制片胶片: roll the job was shot from; groups jobs into one roll's versions. */
  rollId?: string
  firstFrameAssetId?: string
  lastFrameAssetId?: string
  /** Ordered keyframes resolved from the body or the roll timeline. */
  keyframeAssetIds?: string[]
  /** Reference images sent to Omni-style providers (auto or explicit). */
  referenceImageAssetIds?: string[]
  /** feature_video asset ids. */
  referenceVideoAssetIds?: string[]
  /** reference_audio asset ids. */
  referenceAudioAssetIds?: string[]
  /** base_video asset id (video editing). */
  baseVideoAssetId?: string
  /** Provider-managed subjects/voices (Kling element/voice ids). */
  subjectIds?: string[]
  voiceIds?: string[]
  /** Video task intent (generate/edit/extend). */
  videoOperation?: VideoGenOperation
  /** Whether brief materials were auto-promoted to reference images. */
  autoReferences?: boolean
  /** Keyframes were capped at the provider limit (first N-1 + last kept). */
  keyframesTruncated?: boolean
  /** How many keyframes actually survived the cap (drives the UI notice copy). */
  keyframesKept?: number
  /** Structured materials the web client assembled from the drama. */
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
const BRIEF_REFERENCES_MAX = 16
const BRIEF_NOTE_MAX = 200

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
  'kling-video': 'kling-4.0',
  veo: undefined,
  'minimax-video': undefined,
}

/** Pro 模型配置是能力广告与实际选型的共同来源,避免 UI 与服务端判断漂移。 */
export function proModelForProvider(providerId: string): string | undefined {
  return (
    process.env[`VIDEO_GEN_ULTRA_MODEL_${providerId.toUpperCase().replace(/-/g, '_')}`] ??
    ULTRA_MODELS[providerId]
  )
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
    const characterId = briefString(c['characterId'], `characters[${index}].characterId`, BRIEF_NAME_MAX)
    const character: VideoBriefCharacter = { name, ...(characterId !== undefined ? { characterId } : {}) }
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

  const rawReferences = b['references']
  let references: string[] | undefined
  if (rawReferences !== undefined && rawReferences !== null) {
    if (!Array.isArray(rawReferences) || rawReferences.length > BRIEF_REFERENCES_MAX) {
      throw new VideoGenError('INVALID_REQUEST', `brief.references must be an array of at most ${BRIEF_REFERENCES_MAX}`)
    }
    references = rawReferences.map((entry, index) => {
      const label = briefString(entry, `references[${index}]`, BRIEF_NAME_MAX)
      if (!label) throw new VideoGenError('INVALID_REQUEST', `brief.references[${index}] must be a non-empty string`)
      return label
    })
  }
  const note = briefString(b['note'], 'note', BRIEF_NOTE_MAX)

  return {
    shotDescription,
    camera,
    characters,
    location,
    ...(artStyle !== undefined ? { artStyle } : {}),
    ...(shots !== undefined ? { shots } : {}),
    ...(references !== undefined ? { references } : {}),
    ...(note !== undefined ? { note } : {}),
  }
}

const ASSET_ID_MAX = 100
const ASSET_ARRAY_MAX = 50

/** Parse an optional array of non-empty asset/provider id strings. */
function parseAssetIdArray(value: unknown, field: string): string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (
    !Array.isArray(value) ||
    value.length > ASSET_ARRAY_MAX ||
    value.some((item) => typeof item !== 'string' || item.length === 0 || item.length > ASSET_ID_MAX)
  ) {
    throw new VideoGenError('INVALID_REQUEST', `${field} must be an array of at most ${ASSET_ARRAY_MAX} id strings`)
  }
  return value as string[]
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
      if ((VIDEO_GEN_PROVIDER_IDS as readonly string[]).includes(id)) {
        throw new VideoGenError('PROVIDER_NOT_CONFIGURED', `provider "${id}" is not configured (missing API key)`)
      }
      throw new VideoGenError('INVALID_REQUEST', `unknown provider "${id}"`)
    }
    return provider
  }

  async createJob(dramaId: string, body: unknown): Promise<JobDto> {
    const b = body as Record<string, unknown>
    if (typeof b !== 'object' || b === null) throw new VideoGenError('INVALID_REQUEST', 'job body must be an object')
    if (typeof b['prompt'] !== 'string' || b['prompt'].length < 1 || b['prompt'].length > 2500) {
      throw new VideoGenError('INVALID_REQUEST', 'prompt is required (1..2500 chars)')
    }

    const mode = (b['mode'] ?? 'text_to_video') as VideoGenMode
    if (!MODES.includes(mode)) throw new VideoGenError('INVALID_REQUEST', `mode must be one of ${MODES.join(', ')}`)

    const aspectRatio = typeof b['aspectRatio'] === 'string' ? (b['aspectRatio'] as string) : '16:9'
    if (aspectRatio !== 'adaptive' && !/^\d+:\d+$/.test(aspectRatio)) {
      throw new VideoGenError('INVALID_REQUEST', 'aspectRatio must look like "16:9" or be "adaptive"')
    }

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
    let brief = b['brief'] !== undefined && b['brief'] !== null ? parseVideoBrief(b['brief']) : undefined
    const referenceMissingPolicy = b['referenceMissingPolicy']
    if (referenceMissingPolicy !== undefined && referenceMissingPolicy !== 'skip') {
      throw new VideoGenError('INVALID_REQUEST', 'referenceMissingPolicy must be "skip"')
    }

    // Roll-level fields (制片胶片): timeline/artStyle mirror into the brief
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
    const caps = provider.capabilities
    // 制作水平: ultra swaps in the provider's tier model unless the caller
    // passed an explicit model; unknown tiers fall back to the default.
    const explicitModel = typeof b['model'] === 'string' ? b['model'] : undefined
    const ultraModel = productionLevel === 'ultra' ? proModelForProvider(provider.id) : undefined
    const model = explicitModel ?? ultraModel

    if (!caps.modes.includes(mode)) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" does not support mode "${mode}"`)
    }

    // --- Capability-negotiated advanced inputs ---------------------------
    // Everything below is provider-neutral: adapters declare limits through
    // capabilities and translate the neutral request into their own API.
    const explicitKeyframeIds = parseAssetIdArray(b['keyframeAssetIds'], 'keyframeAssetIds')
    const explicitReferenceImageIds = parseAssetIdArray(b['referenceImageAssetIds'], 'referenceImageAssetIds')
    const referenceVideoAssetIds = parseAssetIdArray(b['referenceVideoAssetIds'], 'referenceVideoAssetIds') ?? []
    const subjectIds = parseAssetIdArray(b['subjectIds'], 'subjectIds') ?? []
    const voiceIds = parseAssetIdArray(b['voiceIds'], 'voiceIds') ?? []
    const referenceAudioAssetIds = parseAssetIdArray(b['referenceAudioAssetIds'], 'referenceAudioAssetIds') ?? []
    const rawBaseVideo = b['baseVideoAssetId']
    if (
      rawBaseVideo !== undefined &&
      (typeof rawBaseVideo !== 'string' || rawBaseVideo.length === 0 || rawBaseVideo.length > ASSET_ID_MAX)
    ) {
      throw new VideoGenError('INVALID_REQUEST', 'baseVideoAssetId must be an asset id string')
    }
    const baseVideoAssetId = rawBaseVideo as string | undefined
    let autoReferences = true
    if (b['autoReferences'] !== undefined) {
      if (typeof b['autoReferences'] !== 'boolean') {
        throw new VideoGenError('INVALID_REQUEST', 'autoReferences must be a boolean')
      }
      autoReferences = b['autoReferences']
    }
    const rawOperation = b['videoOperation']
    if (rawOperation !== undefined && !(VIDEO_GEN_OPERATIONS as readonly string[]).includes(rawOperation as string)) {
      throw new VideoGenError('INVALID_REQUEST', `videoOperation must be one of ${VIDEO_GEN_OPERATIONS.join(', ')}`)
    }
    let videoOperation = (rawOperation as VideoGenOperation | undefined) ?? 'generate'

    // 手动关键帧:provider 不支持多关键帧拼接时降级——首个关键帧作首帧
    // (text_to_video 下无法带帧则整体丢弃),其余关键帧只随 timeline 落库,
    // keyframeDegraded 标记供 UI 明示。
    let firstFrameAssetId = firstFrameAssetIdRaw
    let keyframeDegraded = false
    const timelineKeyframeIds = (timeline ?? [])
      .map((entry) => entry.keyframeAssetId)
      .filter((id): id is string => id !== undefined)
    if (timelineKeyframeIds.length > 0 && !caps.supports.keyframes) {
      keyframeDegraded = true
      if (firstFrameAssetId === undefined && mode === 'image_to_video') {
        firstFrameAssetId = timelineKeyframeIds[0]
      }
    }

    const maxKeyframes = caps.maxKeyframes ?? 0
    let keyframeAssetIds: string[] = []
    let keyframesTruncated = false
    if (explicitKeyframeIds !== undefined && explicitKeyframeIds.length > 0) {
      if (!caps.supports.keyframes || maxKeyframes === 0) {
        throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" does not support multiple keyframes`)
      }
      if (explicitKeyframeIds.length > maxKeyframes) {
        throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" accepts at most ${maxKeyframes} keyframes`)
      }
      keyframeAssetIds = explicitKeyframeIds
    } else if (caps.supports.keyframes) {
      if (timelineKeyframeIds.length > 0) {
        if (maxKeyframes > 0 && timelineKeyframeIds.length > maxKeyframes) {
          // Keep the opening beat plus the final frame; drop middle beats.
          keyframeAssetIds = [
            ...timelineKeyframeIds.slice(0, maxKeyframes - 1),
            timelineKeyframeIds[timelineKeyframeIds.length - 1]!,
          ]
          keyframesTruncated = true
        } else {
          keyframeAssetIds = timelineKeyframeIds
        }
      } else {
        keyframeAssetIds = [firstFrameAssetId, lastFrameAssetId].filter((id): id is string => id !== undefined)
      }
    }

    const frameCount = (firstFrameAssetId ? 1 : 0) + (lastFrameAssetId ? 1 : 0)
    if (frameCount > caps.maxFrames) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" accepts at most ${caps.maxFrames} reference frames`)
    }
    if (lastFrameAssetId && !caps.supports.lastFrame) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" does not support a last frame`)
    }
    if ((frameCount > 0 || keyframeAssetIds.length > 0) && mode === 'text_to_video') {
      throw new VideoGenError('INVALID_REQUEST', 'reference frames require mode "image_to_video"')
    }

    // Auto-bind succeeded subject/voice resources for the brief's characters.
    const briefCharacters = (brief?.characters ?? []).filter(
      (character): character is typeof character & { characterId: string } =>
        typeof character.characterId === 'string' && character.characterId.length > 0,
    )
    const briefCharacterIds = [...new Set(briefCharacters.map((character) => character.characterId))]
    const autoSubjectRefs: { id: string; label: string; characterId: string }[] = []
    const autoVoiceRefs: { id: string; label: string; characterId: string }[] = []
    const autoAudioAssetIds: { assetId: string; label: string; characterId: string }[] = []
    if (briefCharacterIds.length > 0) {
      const defaults = await this.deps.db.select({
        characterId: characters.id,
        resource: videoProviderResources,
      }).from(characters).innerJoin(
        videoProviderResources,
        eq(characters.voiceResourceId, videoProviderResources.id),
      ).where(and(eq(characters.dramaId, dramaId), inArray(characters.id, briefCharacterIds)))
      const defaultIds = defaults.map((row) => row.resource.id)
      const defaultByCharacter = new Map(defaults.map((row) => [row.characterId, row.resource]))
      const rows = await this.deps.db
        .select()
        .from(videoProviderResources)
        .where(
          and(
            eq(videoProviderResources.dramaId, dramaId),
            eq(videoProviderResources.status, 'succeeded'),
            inArray(videoProviderResources.characterId, briefCharacterIds),
          ),
        )
      rows.sort((left, right) => {
        const leftDefault = defaultIds.includes(left.id) ? 0 : 1
        const rightDefault = defaultIds.includes(right.id) ? 0 : 1
        return leftDefault - rightDefault || right.createdAt - left.createdAt
      })
      const names = new Map(briefCharacters.map((character) => [character.characterId, character.name]))
      const boundCharacters = new Set<string>()
      for (const character of briefCharacters) {
        const row = defaultByCharacter.get(character.characterId)
        if (!row || row.kind !== 'voice' || row.status !== 'succeeded') continue
        boundCharacters.add(character.characterId)
        if (row.provider === provider.id && row.externalId && (caps.maxVoices ?? 0) > 0) {
          autoVoiceRefs.push({ id: row.externalId, label: `音色「${character.name}」`, characterId: character.characterId })
        } else if (row.sampleAssetId && (caps.maxReferenceAudios ?? 0) > 0) {
          autoAudioAssetIds.push({ assetId: row.sampleAssetId, label: `角色「${character.name}」音色参考`, characterId: character.characterId })
        }
      }
      for (const row of rows) {
        if (!row.characterId) continue
        const characterName = names.get(row.characterId) ?? row.characterId
        if (row.kind === 'subject' && row.provider === provider.id && row.externalId && (caps.maxSubjects ?? 0) > 0) {
          autoSubjectRefs.push({ id: row.externalId, label: `主体「${characterName}」`, characterId: row.characterId })
        } else if (row.kind === 'voice' && !boundCharacters.has(row.characterId)) {
          boundCharacters.add(row.characterId)
          if (row.provider === provider.id && row.externalId && (caps.maxVoices ?? 0) > 0) {
          autoVoiceRefs.push({ id: row.externalId, label: `音色「${characterName}」`, characterId: row.characterId })
          } else if (row.sampleAssetId && (caps.maxReferenceAudios ?? 0) > 0) {
            autoAudioAssetIds.push({ assetId: row.sampleAssetId, label: `角色「${characterName}」音色参考`, characterId: row.characterId })
          }
        }
      }
    }
    const subjectCharacterIds = new Set(autoSubjectRefs.map((ref) => ref.characterId))

    const hasFrames = frameCount > 0 || keyframeAssetIds.length > 0
    // Auto references: brief materials become refer_image inputs when the
    // provider advertises the capability and the caller did not opt out.
    // Providers that forbid mixing frames with references skip auto assembly.
    const maxReferenceImages = caps.maxReferenceImages ?? 0
    let referenceImageAssetIds: string[] = []
    let referenceImageLabels: string[] = []
    if (explicitReferenceImageIds !== undefined) {
      const unique = explicitReferenceImageIds.filter((id, index) => explicitReferenceImageIds.indexOf(id) === index)
      let kept = unique
      let keptIndexes = unique.map((_, index) => index)
      if (referenceMissingPolicy === 'skip') {
        kept = []
        keptIndexes = []
        for (const [index, assetId] of unique.entries()) {
          const row = (
            await this.deps.db
              .select()
              .from(assets)
              .where(and(eq(assets.id, assetId), eq(assets.dramaId, dramaId)))
          )[0]
          const data = row ? await this.deps.storage.get(assetId) : null
          if (!row || data === null) continue
          kept.push(assetId)
          keptIndexes.push(index)
        }
        const missingCount = unique.length - kept.length
        if (missingCount > 0) {
          const priorLabels = brief?.references
          const labels = priorLabels
            ? keptIndexes.map((index) => priorLabels[index]).filter((label): label is string => label !== undefined)
            : undefined
          const missingNote = `缺少参考图:已跳过 ${missingCount} 个失效素材`
          brief = {
            shotDescription: brief?.shotDescription ?? (b['prompt'] as string),
            camera: brief?.camera ?? {},
            characters: brief?.characters ?? [],
            location: brief?.location ?? null,
            ...brief,
            ...(labels ? { references: labels } : {}),
            note: brief?.note ? `${brief.note};${missingNote}`.slice(0, BRIEF_NOTE_MAX) : missingNote,
          }
        }
      }
      if (kept.length > maxReferenceImages) {
        throw new VideoGenError(
          'INVALID_REQUEST',
          `provider "${provider.id}" accepts at most ${maxReferenceImages} reference images`,
        )
      }
      referenceImageAssetIds = kept
      referenceImageLabels = brief?.references
        ? referenceImageAssetIds.map((_, index) => brief?.references?.[index] ?? `参考图 ${index + 1}`)
        : referenceImageAssetIds.map((_, index) => `参考图 ${index + 1}`)
    } else if (
      autoReferences &&
      maxReferenceImages > 0 &&
      brief &&
      (caps.supports.mixedReferences === true || !hasFrames)
    ) {
      const used = new Set<string>([
        ...keyframeAssetIds,
        ...(firstFrameAssetId ? [firstFrameAssetId] : []),
        ...(lastFrameAssetId ? [lastFrameAssetId] : []),
      ])
      const autoReferenceCap =
        caps.maxTotalImages !== undefined
          ? Math.max(0, Math.min(maxReferenceImages, caps.maxTotalImages - keyframeAssetIds.length))
          : maxReferenceImages
      const push = (assetId: string | undefined, label: string) => {
        if (!assetId || used.has(assetId) || referenceImageAssetIds.length >= autoReferenceCap) return
        used.add(assetId)
        referenceImageAssetIds.push(assetId)
        referenceImageLabels.push(label)
      }
      if (brief.location) push(brief.location.imageAssetId, `场地「${brief.location.name}」堪景图`)
      for (const character of brief.characters) {
        if (character.characterId && subjectCharacterIds.has(character.characterId)) continue
        push(character.avatarAssetId, `角色「${character.name}」形象图`)
        push(character.stylingAssetId, `角色「${character.name}」定妆照`)
      }
    }

    const videoCount = referenceVideoAssetIds.length + (baseVideoAssetId ? 1 : 0)
    if (baseVideoAssetId && videoOperation === 'generate') videoOperation = 'edit'
    if (videoOperation === 'edit' && caps.supports.videoEdit !== true) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" does not support video editing`)
    }
    if (videoOperation === 'extend' && caps.supports.videoExtend !== true) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" does not support video extension`)
    }
    if ((videoOperation === 'edit' || videoOperation === 'extend') && videoCount === 0) {
      throw new VideoGenError('INVALID_REQUEST', `videoOperation "${videoOperation}" requires a reference video`)
    }
    if (videoCount > (caps.maxReferenceVideos ?? 0)) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        `provider "${provider.id}" accepts at most ${caps.maxReferenceVideos ?? 0} reference videos`,
      )
    }
    const subjectRefs: { id: string; label: string }[] = []
    for (const [index, id] of subjectIds.entries()) subjectRefs.push({ id, label: `主体 ${index + 1}` })
    for (const ref of autoSubjectRefs) {
      if (!subjectRefs.some((item) => item.id === ref.id)) subjectRefs.push({ id: ref.id, label: ref.label })
    }
    const voiceRefs: { id: string; label: string }[] = []
    for (const [index, id] of voiceIds.entries()) voiceRefs.push({ id, label: `音色 ${index + 1}` })
    for (const ref of autoVoiceRefs) {
      if (!voiceRefs.some((item) => item.id === ref.id)) voiceRefs.push({ id: ref.id, label: ref.label })
    }
    if (subjectRefs.length > (caps.maxSubjects ?? 0)) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" accepts at most ${caps.maxSubjects ?? 0} subjects`)
    }
    if (voiceRefs.length > (caps.maxVoices ?? 0)) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" accepts at most ${caps.maxVoices ?? 0} voices`)
    }
    const allAudioAssetIds = [
      ...referenceAudioAssetIds,
      ...autoAudioAssetIds.map((ref) => ref.assetId),
    ]
    if (allAudioAssetIds.length > (caps.maxReferenceAudios ?? 0)) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        `provider "${provider.id}" accepts at most ${caps.maxReferenceAudios ?? 0} reference audios`,
      )
    }
    if (allAudioAssetIds.length > 0 && provider.id === 'seedance') {
      const audioRows = await this.deps.db.select({ mimeType: assets.mimeType }).from(assets)
        .where(and(eq(assets.dramaId, dramaId), inArray(assets.id, allAudioAssetIds)))
      if (audioRows.length !== allAudioAssetIds.length) {
        throw new VideoGenError('INVALID_REQUEST', 'one or more reference audio assets were not found')
      }
      if (audioRows.some((row) => !['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'].includes(row.mimeType))) {
        throw new VideoGenError('INVALID_REQUEST', 'Seedance reference audio must be MP3 or WAV')
      }
      const audioBytes = await Promise.all(allAudioAssetIds.map(async (assetId) => {
        const data = await this.deps.storage.get(assetId)
        if (!data) throw new VideoGenError('INVALID_REQUEST', `audio asset file missing: ${assetId}`)
        return data.length
      }))
      if (audioBytes.some((bytes) => bytes > REFERENCE_AUDIO_MAX_BYTES)) {
        throw new VideoGenError('INVALID_REQUEST', 'Seedance reference audio files must not exceed 3 MB each')
      }
    }
    const totalImages = keyframeAssetIds.length + referenceImageAssetIds.length
    if (caps.maxTotalImages !== undefined && totalImages > caps.maxTotalImages) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" accepts at most ${caps.maxTotalImages} images`)
    }
    const totalReferences =
      totalImages + videoCount + subjectRefs.length + voiceRefs.length + allAudioAssetIds.length
    if (caps.maxTotalReferences !== undefined && totalReferences > caps.maxTotalReferences) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        `provider "${provider.id}" accepts at most ${caps.maxTotalReferences} reference materials`,
      )
    }
    const nonFrameReferences =
      referenceImageAssetIds.length + videoCount + subjectRefs.length + voiceRefs.length + allAudioAssetIds.length
    if (hasFrames && nonFrameReferences > 0 && caps.supports.mixedReferences !== true) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        `provider "${provider.id}" does not allow keyframes together with reference materials`,
      )
    }

    // Resolve frame assets: row gives the true mimeType + existence check,
    // storage gives the bytes. URLs are built for URL-only providers.
    const frameCache = new Map<string, VideoGenFrameRef>()
    const loadAssetRow = async (assetId: string, kind: 'image' | 'video' | 'audio') => {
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
    const loadFrame = async (assetId: string): Promise<VideoGenFrameRef> => {
      const cached = frameCache.get(assetId)
      if (cached) return cached
      const row = await loadAssetRow(assetId, 'image')
      const data = await this.deps.storage.get(assetId)
      if (data === null) throw new VideoGenError('INVALID_REQUEST', `frame asset file missing: ${assetId}`)
      const frame = { mimeType: row.mimeType, data }
      frameCache.set(assetId, frame)
      return frame
    }

    for (const assetId of keyframeAssetIds) await loadAssetRow(assetId, 'image')
    for (const assetId of referenceImageAssetIds) await loadAssetRow(assetId, 'image')
    for (const assetId of referenceVideoAssetIds) await loadAssetRow(assetId, 'video')
    for (const assetId of referenceAudioAssetIds) await loadAssetRow(assetId, 'audio')
    if (baseVideoAssetId) await loadAssetRow(baseVideoAssetId, 'video')

    const publicBaseUrl = this.deps.config.publicBaseUrl
    const assetUrl = (assetId: string): string => {
      if (!publicBaseUrl) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          'reference videos/audios require reachable URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server',
        )
      }
      return `${publicBaseUrl}/api/dramas/${encodeURIComponent(dramaId)}/assets/${assetId}`
    }
    // Images can travel inline (Base64) when the provider supports bytes;
    // videos/audios always need URLs.
    const needsRemoteUrls =
      videoCount > 0 ||
      (allAudioAssetIds.length > 0 && caps.referenceAudioInput !== 'bytes') ||
      (totalImages > 0 && caps.frameInput !== 'bytes')
    if (publicBaseUrl === undefined && needsRemoteUrls) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        'reference frames/videos require reachable URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server',
      )
    }

    const firstFrame = firstFrameAssetId ? await loadFrame(firstFrameAssetId) : undefined
    const lastFrame = lastFrameAssetId ? await loadFrame(lastFrameAssetId) : undefined
    const keyframes =
      caps.frameInput === 'bytes' && keyframeAssetIds.length > 0
        ? await Promise.all(keyframeAssetIds.map((assetId) => loadFrame(assetId)))
        : undefined
    const referenceImages =
      caps.frameInput === 'bytes' && referenceImageAssetIds.length > 0
        ? await Promise.all(referenceImageAssetIds.map((assetId) => loadFrame(assetId)))
        : undefined
    const loadAudio = async (assetId: string) => {
      const row = await loadAssetRow(assetId, 'audio')
      const data = await this.deps.storage.get(assetId)
      if (data === null) throw new VideoGenError('INVALID_REQUEST', `audio asset file missing: ${assetId}`)
      return { mimeType: row.mimeType, data }
    }
    const referenceAudioData =
      caps.referenceAudioInput === 'bytes' && referenceAudioAssetIds.length > 0
        ? await Promise.all(referenceAudioAssetIds.map((assetId) => loadAudio(assetId)))
        : undefined

    const frameUrls = publicBaseUrl
      ? {
          ...(firstFrameAssetId ? { first: assetUrl(firstFrameAssetId) } : {}),
          ...(lastFrameAssetId ? { last: assetUrl(lastFrameAssetId) } : {}),
        }
      : undefined
    const keyframeUrls = publicBaseUrl && keyframeAssetIds.length > 0 ? keyframeAssetIds.map(assetUrl) : undefined
    const referenceImageUrls =
      publicBaseUrl && referenceImageAssetIds.length > 0 ? referenceImageAssetIds.map(assetUrl) : undefined
    const referenceVideos = [
      ...referenceVideoAssetIds.map((assetId, index) => ({
        url: assetUrl(assetId),
        label: `参考视频 ${index + 1}`,
        role: 'feature' as const,
      })),
      ...(baseVideoAssetId
        ? [{ url: assetUrl(baseVideoAssetId), label: '待编辑视频', role: 'edit' as const }]
        : []),
    ]
    const referenceAudios = referenceAudioAssetIds.map((assetId, index) => ({
      ...(publicBaseUrl ? { url: assetUrl(assetId) } : {}),
      ...(referenceAudioData?.[index]
        ? { mimeType: referenceAudioData[index]!.mimeType, data: referenceAudioData[index]!.data }
        : {}),
      label: `参考音频 ${index + 1}`,
    }))
    for (const ref of autoAudioAssetIds) {
      const data = await loadAudio(ref.assetId)
      referenceAudios.push({
        ...(publicBaseUrl ? { url: assetUrl(ref.assetId) } : {}),
        mimeType: data.mimeType,
        data: data.data,
        label: ref.label,
      })
    }
    const subjects = subjectRefs
    const voices = voiceRefs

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
      ...(keyframeAssetIds.length > 0 ? { keyframeAssetIds } : {}),
      ...(referenceImageAssetIds.length > 0 ? { referenceImageAssetIds } : {}),
      ...(referenceVideoAssetIds.length > 0 ? { referenceVideoAssetIds } : {}),
      ...(referenceAudioAssetIds.length > 0 ? { referenceAudioAssetIds } : {}),
      ...(baseVideoAssetId ? { baseVideoAssetId } : {}),
      ...(videoOperation !== 'generate' ? { videoOperation } : {}),
      ...(subjectRefs.length > 0 ? { subjectIds: subjectRefs.map((ref) => ref.id) } : {}),
      ...(voiceRefs.length > 0 ? { voiceIds: voiceRefs.map((ref) => ref.id) } : {}),
      autoReferences,
      ...(seed !== undefined ? { seed } : {}),
      options,
      ...(brief ? { brief } : {}),
      ...(timeline ? { timeline } : {}),
      ...(keyframeDegraded ? { keyframeDegraded } : {}),
      ...(keyframesTruncated ? { keyframesTruncated, keyframesKept: keyframeAssetIds.length } : {}),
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
      aspectRatioExplicit: typeof b['aspectRatio'] === 'string',
      durationSec,
      resolution,
      ...(firstFrame ? { firstFrame } : {}),
      ...(lastFrame ? { lastFrame } : {}),
      ...(keyframes ? { keyframes } : {}),
      ...(keyframeUrls ? { keyframeUrls } : {}),
      ...(referenceImageUrls ? { referenceImageUrls } : {}),
      ...(referenceImages ? { referenceImages } : {}),
      ...(referenceImageLabels.length > 0 ? { referenceImageLabels } : {}),
      ...(referenceVideos.length > 0 ? { referenceVideos } : {}),
      ...(referenceAudios.length > 0 ? { referenceAudios } : {}),
      ...(videoOperation !== 'generate' ? { videoOperation } : {}),
      ...(subjects.length > 0 ? { subjects } : {}),
      ...(voices.length > 0 ? { voices } : {}),
      ...(seed !== undefined ? { seed } : {}),
      options,
      ...(frameUrls ? { frameUrls } : {}),
    }

    const now = Date.now()
    const jobId = createId('vidjob')
    await this.deps.db.insert(videoGenJobs).values({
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
    return toDto((await this.getRow(dramaId, jobId))!)
  }

  /** Read one job, advancing an async job one poll step if still running. */
  async getJob(dramaId: string, jobId: string): Promise<JobDto | null> {
    const row = await this.getRow(dramaId, jobId)
    if (!row) return null
    return toDto(await this.syncJobIfNeeded(row))
  }

  /** Recent jobs for a drama; running jobs get a lazy poll each. */
  async listJobs(dramaId: string, limit: number): Promise<JobDto[]> {
    const rows = await this.deps.db
      .select()
      .from(videoGenJobs)
      .where(eq(videoGenJobs.dramaId, dramaId))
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
      return (await this.getRow(row.dramaId, row.id)) ?? row
    }
    if (result.kind === 'completed') {
      await this.finalizeJob(row.id, result)
      return (await this.getRow(row.dramaId, row.id)) ?? row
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
        { dramaId: row.dramaId, type: 'shot_video', buffer: video.data, mimeType: video.mimeType },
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
          { dramaId: row.dramaId, type: 'video_last_frame', buffer: frame, mimeType: 'image/jpeg' },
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

  private async getRow(dramaId: string, jobId: string): Promise<JobRow | undefined> {
    return (
      await this.deps.db
        .select()
        .from(videoGenJobs)
        .where(and(eq(videoGenJobs.id, jobId), eq(videoGenJobs.dramaId, dramaId)))
    )[0]
  }
}
