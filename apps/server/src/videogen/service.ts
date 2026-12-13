import { createHash } from 'node:crypto'
import { and, desc, eq, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
import {
  createId,
  isDramaContentLanguage,
  MAX_PRODUCTION_SHOT_REFERENCE_FRAMES,
  preferredCharacterCostume,
  stripCharacterPresentationLine,
} from '@dreamloom/script-core'
import type { CharacterLookAsset, DramaContentLanguage } from '@dreamloom/script-core'
import { composePromptLanguage, VIDEO_BRIEF_LABELS } from '@dreamloom/agent-runtime/i18n/content-prompt'
import { resolveGenerationArtStyle } from '../art-styles.js'
import type { Db } from '../db/index.js'
import { assets, characters, videoGenJobs, videoProviderResources } from '../db/schema.js'
import { derivedAssetId, storeAsset } from '../storage/assets.js'
import { readDramaSession } from '../storage/script.js'
import type { ObjectStorage } from '../storage/types.js'
import type { MediaPublisher } from '../storage/media-publisher.js'
import type { GenJobAdvancer } from '../genjobs.js'
import {
  JOB_FINALIZE_LEASE_MS,
  JOB_MAX_ATTEMPTS,
  JOB_POLL_TIMEOUT_MS,
  JOB_STALE_RUNNING_MS,
  JOB_SUBMIT_LEASE_MS,
  JOB_SUBMIT_TIMEOUT_MS,
  JobTimeoutError,
  isTransientJobError,
  retryDelayMs,
  runWithConcurrency,
  withTimeout,
} from '../job-execution.js'
import { templateComposer, type VideoBrief, type VideoBriefCharacter, type VideoBriefShot } from './compose.js'
import { readDefaultLook, readDefaultLooks } from '../entities/looks.js'
import { isExpiredReferenceMediaError, isVideoGenError, VideoGenError } from './errors.js'
import { extractLastFrame } from './frames.js'
import type { VideoGenEnvConfig } from './index.js'
import { clampDuration } from './map.js'
import { videoModel } from './models.js'
export { proModelForProvider } from './models.js'
import { mediaConstraintViolation, probeMediaMetadata } from './media.js'
import { VideoGenResourceService } from './resources.js'
import {
  compositeCharacterLookReference,
  renderStoryboardReference,
  storyboardPanelLabel,
  storyboardSourceIds,
  type StoryboardAssetIds,
} from './referenceComposites.js'
import { selectSubjectImages } from './subjects.js'
import { VIDEO_GEN_OPERATIONS, VIDEO_GEN_PROVIDER_IDS } from './types.js'
import type {
  VideoGenCapabilities,
  VideoGenFrameRef,
  VideoGenMediaConstraint,
  VideoGenMode,
  VideoGenOperation,
  VideoGenProvider,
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

type RollVideoPreview = ({ rollId: string } | { sceneId: string }) & {
  jobId: string
  videoAssetId: string
  lastFrameAssetId: string | null
  createdAt: number
}

function toDto(row: JobRow): JobDto {
  const failed = row.status === 'failed'
  return {
    id: row.id,
    dramaId: row.dramaId,
    provider: row.provider,
    model: row.model,
    status: row.status,
    request: row.requestJson,
    assetIds: (row.assetIdsJson as string[] | null) ?? null,
    lastFrameAssetId: row.lastFrameAssetId ?? null,
    error: failed && row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? '' } : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * A voice asset can be shared by several characters. Upload it once, but keep
 * every owner in the label so the prompt compiler can map the same @音频N to
 * multiple characters.
 */
function dedupeAudioBindings(
  bindings: { assetId: string; label: string }[],
): { assetId: string; label: string }[] {
  const byId = new Map<string, { assetId: string; label: string }>()
  const ordered: { assetId: string; label: string }[] = []
  for (const binding of bindings) {
    const existing = byId.get(binding.assetId)
    if (!existing) {
      const created = { assetId: binding.assetId, label: binding.label }
      byId.set(binding.assetId, created)
      ordered.push(created)
      continue
    }
    if (!existing.label.includes(binding.label)) {
      existing.label = `${existing.label}；${binding.label}`
    }
  }
  return ordered
}

export type PersistedSubjectBinding = {
  characterId: string
  lookId: string | null
  resourceId?: string
  sourceRevision?: string
  externalId?: string
  /** Ordered identity/look assets used to register this subject. */
  sourceAssets?: { assetId: string; label: string }[]
  /** Set when this character fell back to ordinary reference images. */
  degradedReason?: string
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
  storyboardAssetIds?: StoryboardAssetIds
  storyboardReferenceAssetId?: string
  /** Reference images sent to Omni-style providers (auto or explicit). */
  referenceImageAssetIds?: string[]
  /** Labels parallel to referenceImageAssetIds (audit + re-submit). */
  referenceImageLabels?: string[]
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
  /** Whether the caller supplied aspectRatio; adapters may prefer 'adaptive'. */
  aspectRatioExplicit?: boolean
  /** Whether brief materials were auto-promoted to reference images. */
  autoReferences?: boolean
  /** Resolved subject plan; preparation advances these resource ids. */
  subjectBindings?: PersistedSubjectBinding[]
  /** Auto-bound succeeded voices (default voice only; never auto-created). */
  voiceBindings?: { id: string; label: string; characterId?: string }[]
  /** Voice samples injected as reference audio when the provider has no native voice slot. */
  autoAudioBindings?: { assetId: string; label: string; characterId: string }[]
  /** Per-character subject degradation reasons (also mirrored into brief.note). */
  subjectDegraded?: string[]
  /** Keyframes were capped at the provider limit (first N-1 + last kept). */
  keyframesTruncated?: boolean
  /** How many keyframes actually survived the cap (drives the UI notice copy). */
  keyframesKept?: number
  /** Structured materials the web client assembled from the drama. */
  brief?: VideoBrief
  /** 剧目创作内容语言,决定 composer 字段标签与视频提示词的语言。 */
  contentLanguage?: DramaContentLanguage
  /** Roll-level shot timeline (mirrored into the composed prompt). */
  timeline?: (VideoBriefShot & { keyframeAssetId?: string })[]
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

const BRIEF_NAME_MAX = 100
const BRIEF_LONG_MAX = 500
const BRIEF_CHARACTERS_MAX = 8
const BRIEF_SHOTS_MAX = 24
const BRIEF_REFERENCES_MAX = 16
const BRIEF_NOTE_MAX = 200

const STORYBOARD_REFERENCE_TEXT = {
  'zh-CN': {
    label: '分镜参考图',
    instruction: '画格编号对应时间轴中的分镜顺序。各画格仅用于参考构图和动作，每个镜头拍成全画幅。',
    sequence: (opening: string, next: string) => `小数点前编号相同的画格（如 ${opening}、${next}）是同一镜头的参考帧。按后缀顺序从开场到收尾拍成一个连续镜头。`,
    coverage: (panels: string[], written: string[]) => `画格对应镜头 ${panels.join('、')}，镜头 ${written.join('、')} 按文字描述拍摄。`,
    style: (name: string) => `全片统一采用所选画风「${name}」。`,
  },
  en: {
    label: 'Storyboard reference',
    instruction: 'Panel numbers match the timeline shots. Use each panel only for framing and action. Render each shot full-frame.',
    sequence: (opening: string, next: string) => `Panels with the same number before the dot (such as ${opening}, ${next}) are reference frames for the same shot. Follow their suffix order from opening to closing in one continuous shot.`,
    coverage: (panels: string[], written: string[]) =>
      `Panels correspond to shots ${panels.join(', ')}. Follow the written description for ${written.length === 1 ? 'shot' : 'shots'} ${written.join(', ')}.`,
    style: (name: string) => `Use the selected visual style “${name}” throughout the video.`,
  },
  ja: {
    label: '絵コンテ参照画像',
    instruction: '各コマの番号はタイムラインのカットに対応します。各コマは構図と動きのみの参考にし、各カットを画面全体で描写してください。',
    sequence: (opening: string, next: string) => `ドットの前の番号が同じコマ（例：${opening}、${next}）は同じカットの参照フレームです。末尾の番号順に、冒頭から終わりまでを一つの連続したカットとして描写してください。`,
    coverage: (panels: string[], written: string[]) => `コマに対応するカットは ${panels.join('、')} です。カット ${written.join('、')} は文章の指示に従ってください。`,
    style: (name: string) => `映像全体に選択されたスタイル「${name}」を適用してください。`,
  },
  ru: {
    label: 'Раскадровка',
    instruction: 'Номера кадров соответствуют планам на таймлайне. Используйте раскадровку только как референс композиции и действия. Показывайте каждый план на весь экран.',
    sequence: (opening: string, next: string) => `Кадры с одинаковым номером перед точкой (например, ${opening}, ${next}) относятся к одному плану. Следуйте порядку номеров после точки от начала до конца в одном непрерывном плане.`,
    coverage: (panels: string[], written: string[]) => `Кадры соответствуют планам ${panels.join(', ')}. Снимайте планы ${written.join(', ')} по текстовому описанию.`,
    style: (name: string) => `Используйте выбранный визуальный стиль «${name}» во всём видео.`,
  },
  ko: {
    label: '스토리보드 참고 이미지',
    instruction: '번호는 타임라인의 쇼트 순서와 일치합니다. 각 칸은 구도와 동작만 참고하고 각 쇼트를 전체 화면으로 표현하세요.',
    sequence: (opening: string, next: string) => `점 앞의 번호가 같은 칸(예: ${opening}, ${next})은 동일한 쇼트의 참고 프레임입니다. 점 뒤의 번호 순서에 따라 시작부터 끝까지 하나의 연속된 쇼트로 표현하세요.`,
    coverage: (panels: string[], written: string[]) => `그림은 쇼트 ${panels.join(', ')}에 해당합니다. 쇼트 ${written.join(', ')}는 글로 된 설명을 따르세요.`,
    style: (name: string) => `영상 전체에 선택한 시각 스타일 “${name}”을 일관되게 적용하세요.`,
  },
}

const REFERENCE_URL_REFRESH_ERROR_CODE = 'REFERENCE_URL_REFRESH'

/** 制作水平: production level selects the model tier when no explicit model is given. */
export type ProductionLevel = 'classic' | 'ultra'
const PRODUCTION_LEVELS: ProductionLevel[] = ['classic', 'ultra']

/** 主体注册准备时限:超过后按任务策略降级为普通参考图。 */
const SUBJECT_PREPARE_TIMEOUT_MS = 10 * 60_000

function briefString(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || value.length > max) {
    throw new VideoGenError('INVALID_REQUEST', `brief.${field} must be a string of at most ${max} chars`)
  }
  return value
}

/**
 * Subject fallback: add the character's identity/look images as ordinary
 * reference images, respecting the provider's image limits. The reason is
 * already recorded in the job note/audit; this only restores capability.
 */
function addDegradedReferences(
  persisted: PersistedRequest,
  binding: PersistedSubjectBinding,
  character: VideoBriefCharacter | undefined,
  _reason: string,
  caps: VideoGenCapabilities | undefined,
): void {
  if (!caps) return
  const maxReferenceImages = caps.maxReferenceImages ?? 0
  if (maxReferenceImages === 0) return
  const assetIds = [...(persisted.referenceImageAssetIds ?? [])]
  const labels = [...(persisted.referenceImageLabels ?? [])]
  const storyboardSources = storyboardSourceIds(persisted.storyboardAssetIds)
  const push = (assetId: string | undefined, label: string) => {
    if (!assetId || storyboardSources.has(assetId) || assetIds.includes(assetId)) return
    assetIds.push(assetId)
    labels.push(label)
  }
  if (binding.sourceAssets && binding.sourceAssets.length > 0) {
    for (const asset of binding.sourceAssets) push(asset.assetId, asset.label)
  } else if (character) {
    // Compatibility for jobs persisted before sourceAssets was introduced.
    push(character.avatarAssetId, `角色「${character.name}」形象图`)
    const costume = preferredCharacterCostume(character.look?.assets)
    if (costume) {
      push(
        costume.assetId,
        costume.role === 'three_view'
          ? `角色「${character.name}」三视图`
          : `角色「${character.name}」定妆照(降级)`,
      )
    }
  }
  persisted.referenceImageAssetIds = assetIds
  persisted.referenceImageLabels = labels
  if (persisted.brief) persisted.brief.references = labels
}

/**
 * Validate + normalize the structured materials brief the web client assembles
 * (mentions → characters, scene heading → set). Asset ids are persisted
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
    const rawLook = c['look']
    if (rawLook !== undefined && (typeof rawLook !== 'object' || rawLook === null)) {
      throw new VideoGenError('INVALID_REQUEST', `brief.characters[${index}].look must be an object`)
    }
    const look = rawLook as Record<string, unknown> | undefined
    // Legacy job requests carry top-level styling fields; keep that input at
    // this normalization boundary instead of exposing it in current DTOs.
    const stylingNote = briefString(
      look?.['stylingNote'] ?? c['stylingNote'],
      `characters[${index}].look.stylingNote`,
      BRIEF_LONG_MAX,
    )
    const gender = briefString(c['gender'], `characters[${index}].gender`, BRIEF_NAME_MAX)
    const occupation = briefString(c['occupation'], `characters[${index}].occupation`, BRIEF_NAME_MAX)
    const avatarAssetId = briefString(c['avatarAssetId'], `characters[${index}].avatarAssetId`, BRIEF_NAME_MAX)
    const rawLookAssets = look?.['assets']
    if (rawLookAssets !== undefined && !Array.isArray(rawLookAssets)) {
      throw new VideoGenError('INVALID_REQUEST', `brief.characters[${index}].look.assets must be an array`)
    }
    const lookAssets: CharacterLookAsset[] = (rawLookAssets ?? []).map((entry, assetIndex) => {
      if (typeof entry !== 'object' || entry === null) {
        throw new VideoGenError('INVALID_REQUEST', `brief.characters[${index}].look.assets[${assetIndex}] must be an object`)
      }
      const asset = entry as Record<string, unknown>
      const assetId = briefString(asset['assetId'], `characters[${index}].look.assets[${assetIndex}].assetId`, BRIEF_NAME_MAX)
      const role = briefString(asset['role'], `characters[${index}].look.assets[${assetIndex}].role`, BRIEF_NAME_MAX)
      if (!assetId || (role !== 'frontal' && role !== 'reference' && role !== 'three_view')) {
        throw new VideoGenError('INVALID_REQUEST', `brief.characters[${index}].look.assets[${assetIndex}] is invalid`)
      }
      return { assetId, role, sortOrder: typeof asset['sortOrder'] === 'number' ? asset['sortOrder'] : assetIndex }
    })
    const legacyStylingAssetId = briefString(c['stylingAssetId'], `characters[${index}].stylingAssetId`, BRIEF_NAME_MAX)
    if (legacyStylingAssetId && !lookAssets.some((asset) => asset.role === 'reference')) {
      lookAssets.push({ assetId: legacyStylingAssetId, role: 'reference', sortOrder: 0 })
    }
    const lookName = briefString(c['lookName'], `characters[${index}].lookName`, BRIEF_NAME_MAX)
    const appearanceDetails = stripCharacterPresentationLine(appearance)
    if (appearanceDetails !== undefined) character.appearance = appearanceDetails
    if (bio !== undefined) character.bio = bio
    if (gender !== undefined) character.gender = gender
    if (occupation !== undefined) character.occupation = occupation
    if (avatarAssetId !== undefined) character.avatarAssetId = avatarAssetId
    if (stylingNote !== undefined || lookAssets.length > 0) {
      character.look = {
        ...(stylingNote !== undefined ? { stylingNote } : {}),
        ...(lookAssets.length > 0 ? { assets: lookAssets } : {}),
      }
    }
    if (lookName !== undefined) character.lookName = lookName
    if (c['age'] !== undefined && c['age'] !== null) {
      if (typeof c['age'] !== 'number' || !Number.isFinite(c['age'])) {
        throw new VideoGenError('INVALID_REQUEST', `brief.characters[${index}].age must be a number`)
      }
      character.age = c['age']
    }
    return character
  })

  const rawSet = b['set'] ?? b['location']
  let set: VideoBrief['set'] = null
  if (rawSet !== undefined && rawSet !== null) {
    if (typeof rawSet !== 'object') {
      throw new VideoGenError('INVALID_REQUEST', 'brief.set must be an object or null')
    }
    const l = rawSet as Record<string, unknown>
    const name = briefString(l['name'], 'set.name', BRIEF_NAME_MAX)
    if (!name) throw new VideoGenError('INVALID_REQUEST', 'brief.set.name is required')
    const description = briefString(l['description'], 'set.description', BRIEF_LONG_MAX)
    const imageAssetId = briefString(l['imageAssetId'], 'set.imageAssetId', BRIEF_NAME_MAX)
    set = {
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
      if (durationSec !== undefined && (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 60)) {
        throw new VideoGenError('INVALID_REQUEST', `brief.shots[${index}].durationSec must be within (0, 60]`)
      }
      const shotId = briefString(s['shotId'], `shots[${index}].shotId`, BRIEF_NAME_MAX)
      return { text, ...(durationSec !== undefined ? { durationSec } : {}), ...(shotId !== undefined ? { shotId } : {}) }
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
  const rawMaterialUsages = b['materialUsages']
  let materialUsages: VideoBrief['materialUsages']
  if (rawMaterialUsages !== undefined && rawMaterialUsages !== null) {
    if (!Array.isArray(rawMaterialUsages) || rawMaterialUsages.length > BRIEF_REFERENCES_MAX) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        `brief.materialUsages must be an array of at most ${BRIEF_REFERENCES_MAX}`,
      )
    }
    materialUsages = rawMaterialUsages.map((entry, index) => {
      if (typeof entry !== 'object' || entry === null) {
        throw new VideoGenError('INVALID_REQUEST', `brief.materialUsages[${index}] must be an object`)
      }
      const m = entry as Record<string, unknown>
      const purpose = briefString(m['purpose'], `materialUsages[${index}].purpose`, BRIEF_NAME_MAX)
      const scope = briefString(m['scope'], `materialUsages[${index}].scope`, BRIEF_NAME_MAX)
      const assetId = briefString(m['assetId'], `materialUsages[${index}].assetId`, BRIEF_NAME_MAX)
      const characterId = briefString(m['characterId'], `materialUsages[${index}].characterId`, BRIEF_NAME_MAX)
      if (!purpose || !scope) {
        throw new VideoGenError('INVALID_REQUEST', `brief.materialUsages[${index}] requires purpose and scope`)
      }
      return {
        purpose,
        scope,
        ...(assetId !== undefined ? { assetId } : {}),
        ...(characterId !== undefined ? { characterId } : {}),
      }
    })
  }
  const note = briefString(b['note'], 'note', BRIEF_NOTE_MAX)

  return {
    shotDescription,
    camera,
    characters,
    set,
    ...(artStyle !== undefined ? { artStyle } : {}),
    ...(shots !== undefined ? { shots } : {}),
    ...(references !== undefined ? { references } : {}),
    ...(materialUsages !== undefined ? { materialUsages } : {}),
    ...(note !== undefined ? { note } : {}),
  }
}

const ASSET_ID_MAX = 100
const ASSET_ARRAY_MAX = 50

function formatByteLimit(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.floor(bytes / 1024 / 1024)} MB` : `${bytes} bytes`
}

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

export function parseStoryboardAssetIds(value: unknown): StoryboardAssetIds | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > BRIEF_SHOTS_MAX || !value.some((slot) => slot !== null)) {
    throw new VideoGenError('INVALID_REQUEST', `Shot image references require at least one image and support up to ${BRIEF_SHOTS_MAX} shots`)
  }
  const isAssetId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= ASSET_ID_MAX
  for (const [index, slot] of value.entries()) {
    if (Array.isArray(slot)) {
      if (slot.length < 2 || slot.length > MAX_PRODUCTION_SHOT_REFERENCE_FRAMES || !Array.from(slot).every(isAssetId)) {
        throw new VideoGenError('INVALID_REQUEST', `storyboardAssetIds[${index}] must contain 2..${MAX_PRODUCTION_SHOT_REFERENCE_FRAMES} ordered image asset IDs`)
      }
    } else if (slot !== null && !isAssetId(slot)) {
      throw new VideoGenError('INVALID_REQUEST', `storyboardAssetIds[${index}] must be an image asset ID, null, or an ordered frame array`)
    }
  }
  return value as StoryboardAssetIds
}

function parseTimeline(value: unknown): PersistedRequest['timeline'] {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value) || value.length < 1 || value.length > BRIEF_SHOTS_MAX) {
    throw new VideoGenError('INVALID_REQUEST', `timeline must be an array of 1..${BRIEF_SHOTS_MAX} shots`)
  }
  return value.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new VideoGenError('INVALID_REQUEST', `timeline[${index}] must be an object`)
    }
    const shot = entry as Record<string, unknown>
    const { text, durationSec, shotId, keyframeAssetId } = shot
    if (typeof text !== 'string' || text.length < 1 || text.length > BRIEF_LONG_MAX) {
      throw new VideoGenError('INVALID_REQUEST', `timeline[${index}].text is required (1..${BRIEF_LONG_MAX} chars)`)
    }
    if (durationSec !== undefined && (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 60)) {
      throw new VideoGenError('INVALID_REQUEST', `timeline[${index}].durationSec must be within (0, 60]`)
    }
    if (keyframeAssetId !== undefined && (
      typeof keyframeAssetId !== 'string' || keyframeAssetId.length < 1 || keyframeAssetId.length > ASSET_ID_MAX
    )) {
      throw new VideoGenError('INVALID_REQUEST', `timeline[${index}].keyframeAssetId must be a string of 1..${ASSET_ID_MAX} chars`)
    }
    return {
      text,
      ...(durationSec !== undefined ? { durationSec } : {}),
      ...(typeof shotId === 'string' && shotId.length > 0 && shotId.length <= 100 ? { shotId } : {}),
      ...(keyframeAssetId ? { keyframeAssetId } : {}),
    }
  })
}

function parseJobPrompt(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 2500) {
    throw new VideoGenError('INVALID_REQUEST', 'prompt is required (1..2500 chars)')
  }
  return value
}

function referenceImageCap(caps: VideoGenCapabilities, keyframeCount = 0): number {
  return Math.max(0, Math.min(
    caps.maxReferenceImages ?? 0,
    (caps.maxTotalImages ?? Infinity) - keyframeCount,
  ))
}

function storyboardReferenceCap(caps: VideoGenCapabilities) {
  return Math.min(referenceImageCap(caps), caps.maxTotalReferences ?? Infinity, BRIEF_REFERENCES_MAX)
}

/**
 * Video-generation job lifecycle.
 *
 * Submissions and polls are guarded by DB leases, and finalization claims the
 * job before writing assets. Stale submits/polls are reconciled by
 * {@link advanceRunningJobs}; they no longer stay `running` forever.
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
      if (this.deps.config.jobProviders?.has(id)) {
        throw new VideoGenError('PROVIDER_NOT_CONFIGURED', `provider "${id}" has no enabled video models`)
      }
      if ((VIDEO_GEN_PROVIDER_IDS as readonly string[]).includes(id)) {
        throw new VideoGenError('PROVIDER_NOT_CONFIGURED', `provider "${id}" is not configured (missing API key)`)
      }
      throw new VideoGenError('INVALID_REQUEST', `unknown provider "${id}"`)
    }
    return provider
  }

  resolveModel(body: Record<string, unknown>) {
    const provider = this.providerFor(typeof body['provider'] === 'string' ? body['provider'] : undefined)
    const productionLevel = (body['productionLevel'] ?? undefined) as ProductionLevel | undefined
    if (productionLevel !== undefined && !PRODUCTION_LEVELS.includes(productionLevel)) {
      throw new VideoGenError('INVALID_REQUEST', `productionLevel must be one of ${PRODUCTION_LEVELS.join(', ')}`)
    }
    const model = videoModel(provider, body['model'], productionLevel)
    if (provider.models && !provider.models.some(({ id }) => id === model)) {
      throw new VideoGenError('INVALID_REQUEST', `Model "${model}" is not enabled for provider "${provider.id}"`)
    }
    const caps = provider.capabilitiesFor?.(model ?? provider.defaultModel) ?? provider.capabilities
    return { provider, productionLevel, model, caps }
  }

  private parseModelOptions(body: Record<string, unknown>) {
    const { provider, productionLevel, model, caps } = this.resolveModel(body)
    const mode = (body['mode'] ?? 'text_to_video') as VideoGenMode
    if (!caps.modes.includes(mode)) {
      throw new VideoGenError('INVALID_REQUEST', `provider "${provider.id}" does not support mode "${mode}"`)
    }
    const [min, max] = caps.durationRange
    const durationSec = body['durationSec'] ?? clampDuration(5, caps.durationRange)
    if (
      typeof durationSec !== 'number' ||
      !Number.isInteger(durationSec) ||
      durationSec < min ||
      durationSec > max
    ) {
      throw new VideoGenError('INVALID_REQUEST', `The selected video model accepts ${min}–${max}s in whole seconds`)
    }
    if (caps.durationOptions && !caps.durationOptions.includes(durationSec)) {
      throw new VideoGenError('INVALID_REQUEST', `Supported video durations in seconds: ${caps.durationOptions.join(', ')}`)
    }
    const defaultResolution = caps.resolutions.find((value) => value === '720p' || value === '768p') ?? caps.resolutions[0]
    const requestedResolution = body['resolution'] ?? defaultResolution
    const resolution = (requestedResolution === '720p' && caps.resolutions.includes('768p')
      ? '768p'
      : requestedResolution === '1080p' && caps.resolutions.includes('2k')
        ? '2k'
        : requestedResolution) as VideoGenResolution
    if (!caps.resolutions.includes(resolution)) {
      throw new VideoGenError('INVALID_REQUEST', `Unsupported video resolution: ${resolution}`)
    }
    const aspectRatio = body['aspectRatio'] ?? (caps.aspectRatios.includes('16:9') ? '16:9' : caps.aspectRatios[0])
    if (typeof aspectRatio !== 'string' || (aspectRatio !== 'adaptive' && !caps.aspectRatios.includes(aspectRatio))) {
      throw new VideoGenError('INVALID_REQUEST', `Unsupported video aspect ratio: ${aspectRatio}`)
    }
    return { provider, productionLevel, model, caps, mode, durationSec, resolution, aspectRatio }
  }

  private checkMediaTransport(
    caps: VideoGenCapabilities,
    media: { images: boolean; videos?: boolean; audios?: boolean },
    publisher: MediaPublisher | undefined,
  ) {
    if (!this.deps.config.publicBaseUrl && !publisher && (
      (media.images && caps.frameInput === 'url') ||
      (media.videos && caps.referenceVideoInput !== 'bytes') ||
      (media.audios && caps.referenceAudioInput !== 'bytes')
    )) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        'This video model requires a public asset URL or reference publishing in video settings',
      )
    }
  }

  private requiresPublishedMedia(caps: VideoGenCapabilities, request: PersistedRequest) {
    const hasImages = Boolean(
      request.firstFrameAssetId ||
      request.lastFrameAssetId ||
      request.keyframeAssetIds?.length ||
      request.referenceImageAssetIds?.length,
    )
    const hasVideos = Boolean(request.referenceVideoAssetIds?.length || request.baseVideoAssetId)
    const hasAudios = Boolean(request.referenceAudioAssetIds?.length || request.autoAudioBindings?.length)
    return (caps.frameInput === 'url' && hasImages) ||
      (caps.referenceVideoInput !== 'bytes' && hasVideos) ||
      (caps.referenceAudioInput !== 'bytes' && hasAudios)
  }

  private checkStoryboardOptions(
    caps: VideoGenCapabilities,
    body: Record<string, unknown>,
    assetIds: StoryboardAssetIds,
    timeline: ReturnType<typeof parseTimeline>,
  ) {
    if (body['mode'] !== 'image_to_video') {
      throw new VideoGenError('INVALID_REQUEST', 'Shot image references require image-to-video mode')
    }
    if (storyboardReferenceCap(caps) === 0) {
      throw new VideoGenError('INVALID_REQUEST', 'The selected video model does not accept shot image references')
    }
    if (body['firstFrameAssetId'] || body['lastFrameAssetId'] ||
      (Array.isArray(body['keyframeAssetIds']) && body['keyframeAssetIds'].length > 0) ||
      timeline?.some((entry) => entry.keyframeAssetId)) {
      throw new VideoGenError('INVALID_REQUEST', 'Shot image references cannot be submitted with keyframes')
    }
    if (timeline?.length !== assetIds.length) {
      throw new VideoGenError('INVALID_REQUEST', 'Shot image references must match the timeline shots')
    }
  }

  private async prepareStoryboardReference(dramaId: string, ids: StoryboardAssetIds, caps: VideoGenCapabilities) {
    const { buffer, width, height } = await renderStoryboardReference(this.deps, dramaId, ids)
    const constraint = caps.referenceImageConstraint
    if (constraint) {
      const violation = mediaConstraintViolation({ width, height }, constraint)
      if (violation) throw new VideoGenError('INVALID_REQUEST', `Shot image collage: ${violation}`)
      if (constraint.mimeTypes && !constraint.mimeTypes.includes('image/jpeg')) {
        throw new VideoGenError('INVALID_REQUEST', 'The selected video model does not accept JPEG references')
      }
      if (constraint.maxBytes !== undefined && buffer.length > constraint.maxBytes) {
        throw new VideoGenError('INVALID_REQUEST', `The shot image collage exceeds ${formatByteLimit(constraint.maxBytes)}`)
      }
    }
    return buffer
  }

  async preflight(dramaId: string, body: unknown): Promise<void> {
    if (typeof body !== 'object' || body === null) {
      throw new VideoGenError('INVALID_REQUEST', 'job body must be an object')
    }
    const input = body as Record<string, unknown>
    const prompt = parseJobPrompt(input['prompt'])
    const timeline = parseTimeline(input['timeline'])
    if (input['brief'] !== undefined && input['brief'] !== null) parseVideoBrief(input['brief'])
    const { provider, caps, mode } = this.parseModelOptions(input)
    const storyboardAssetIds = parseStoryboardAssetIds(input['storyboardAssetIds'])
    const referenceIds = parseAssetIdArray(input['referenceImageAssetIds'], 'referenceImageAssetIds') ?? []
    const firstFrameId = parseAssetIdArray(
      input['firstFrameAssetId'] === undefined ? undefined : [input['firstFrameAssetId']], 'firstFrameAssetId',
    )?.[0]
    if (storyboardAssetIds) {
      this.checkStoryboardOptions(caps, input, storyboardAssetIds, timeline)
    } else {
      if (mode !== 'image_to_video' || !firstFrameId || caps.maxFrames === 0) {
        throw new VideoGenError('INVALID_REQUEST', 'Shooting with this model requires a supported first frame')
      }
    }
    this.checkMediaTransport(caps, { images: true }, provider.referencePublisher ?? this.deps.config.referencePublisher)
    const storyboardSources = storyboardSourceIds(storyboardAssetIds)
    const imageIds = storyboardAssetIds
      ? referenceIds.filter((id) => !storyboardSources.has(id)).slice(0, storyboardReferenceCap(caps) - 1)
      : [...(firstFrameId ? [firstFrameId] : []), ...referenceIds]
    const mediaBytes = await this.inspectReferenceAssets({
      dramaId, ids: imageIds, kind: 'image', field: 'Video reference image',
      constraint: caps.referenceImageConstraint ?? {},
    })
    if (storyboardAssetIds) {
      const storyboard = await this.prepareStoryboardReference(dramaId, storyboardAssetIds, caps)
      imageIds.push('storyboard')
      mediaBytes.set('storyboard', storyboard.length)
    }
    this.assertInlineRequestSize(provider.id, caps, prompt, mediaBytes, imageIds, [])
  }

  private resources(config = this.deps.config): VideoGenResourceService {
    return new VideoGenResourceService({
      db: this.deps.db,
      storage: this.deps.storage,
      config,
    })
  }

  private async compositeLookReferences(
    dramaId: string,
    brief: VideoBrief | undefined,
    lookIds: Map<string, string | null>,
    ids: string[],
    labels: string[],
  ): Promise<{ ids: string[]; labels: string[] }> {
    if (!brief) return { ids, labels }
    let result = ids.map((assetId, index) => ({ assetId, label: labels[index] ?? `参考图 ${index + 1}` }))
    for (const character of brief.characters) {
      if (!character.characterId) continue
      const lookAssets = [...(character.look?.assets ?? [])].sort((a, b) => a.sortOrder - b.sortOrder)
      const availableLookAssets = lookAssets.filter((asset) =>
        ids.includes(asset.assetId) &&
        (asset.role === 'frontal' || asset.role === 'reference' || asset.role === 'three_view'),
      )
      const costume =
        availableLookAssets.find((asset) => asset.role === 'three_view') ??
        availableLookAssets.find((asset) => asset.role === 'reference') ??
        availableLookAssets.find((asset) => asset.role === 'frontal')
      const avatarAssetId =
        character.avatarAssetId && ids.includes(character.avatarAssetId)
          ? character.avatarAssetId
          : undefined
      const sources = [
        ...(avatarAssetId ? [{ assetId: avatarAssetId, role: 'avatar' as const }] : []),
        ...(costume ? [{ assetId: costume.assetId, role: costume.role }] : []),
      ].filter((source, index, all) =>
        all.findIndex((item) => item.assetId === source.assetId) === index,
      )
      if (sources.length < 2) continue
      const sourceIds = new Set(sources.map((source) => source.assetId))
      const characterImageIds = new Set([
        ...(character.avatarAssetId ? [character.avatarAssetId] : []),
        ...lookAssets.map((asset) => asset.assetId),
      ])
      const firstIndex = result.findIndex((item) => sourceIds.has(item.assetId))
      if (firstIndex < 0) continue
      const composite = await compositeCharacterLookReference(this.deps, {
        dramaId,
        characterId: character.characterId,
        lookId: lookIds.get(character.characterId) ?? null,
        sources,
      })
      result = result.filter((item) => !characterImageIds.has(item.assetId))
      result.splice(firstIndex, 0, { assetId: composite.assetId, label: `角色「${character.name}」形象与造型参考` })
    }
    return { ids: result.map((item) => item.assetId), labels: result.map((item) => item.label) }
  }

  /**
   * Enforce provider-declared reference-media limits before a job is persisted
   * or submitted. Capabilities decide which checks run; providers without a
   * constraint keep their previous behaviour.
   */
  private async inspectReferenceAssets(input: {
    dramaId: string
    ids: string[]
    kind: 'image' | 'video' | 'audio'
    field: string
    constraint: VideoGenMediaConstraint | undefined
  }): Promise<Map<string, number>> {
    const ids = [...new Set(input.ids)]
    const sizes = new Map<string, number>()
    if (ids.length === 0) return sizes
    const { constraint } = input
    if (constraint === undefined) return sizes

    const rows = await this.deps.db
      .select({
        id: assets.id,
        mimeType: assets.mimeType,
        width: assets.width,
        height: assets.height,
      })
      .from(assets)
      .where(and(eq(assets.dramaId, input.dramaId), inArray(assets.id, ids)))
    const rowById = new Map(rows.map((row) => [row.id, row]))
    const needsMetadata =
      constraint.minDurationSec !== undefined ||
      constraint.maxDurationSec !== undefined ||
      constraint.maxTotalDurationSec !== undefined ||
      constraint.minWidth !== undefined ||
      constraint.maxWidth !== undefined ||
      constraint.minHeight !== undefined ||
      constraint.maxHeight !== undefined ||
      constraint.minAspectRatio !== undefined ||
      constraint.maxAspectRatio !== undefined ||
      constraint.minFrameRate !== undefined ||
      constraint.maxFrameRate !== undefined ||
      constraint.minPixels !== undefined ||
      constraint.maxPixels !== undefined
    const accepted = constraint.mimeTypes ?? []
    const probe = this.deps.config.mediaProbe ?? probeMediaMetadata
    let totalDurationSec = 0
    let durationComplete = true

    for (const assetId of ids) {
      const row = rowById.get(assetId)
      if (!row) throw new VideoGenError('INVALID_REQUEST', `${input.field} asset not found: ${assetId}`)
      if (!row.mimeType.startsWith(`${input.kind}/`)) {
        throw new VideoGenError('INVALID_REQUEST', `${input.field} asset ${assetId} is not ${input.kind} media`)
      }
      if (accepted.length > 0 && !accepted.includes(row.mimeType)) {
        throw new VideoGenError(
          'INVALID_REQUEST',
          `${input.field} asset ${assetId} has unsupported type ${row.mimeType}; expected ${accepted.join(' or ')}`,
        )
      }
      const data = await this.deps.storage.get(assetId)
      if (data === null) {
        throw new VideoGenError('INVALID_REQUEST', `${input.field} asset file missing: ${assetId}`)
      }
      sizes.set(assetId, data.length)
      if (constraint.maxBytes !== undefined && data.length > constraint.maxBytes) {
        throw new VideoGenError(
          'INVALID_REQUEST',
          `${input.field} asset ${assetId} exceeds ${formatByteLimit(constraint.maxBytes)}`,
        )
      }
      if (!needsMetadata) continue

      const metadata =
        input.kind === 'image' && row.width !== null && row.height !== null
          ? { width: row.width, height: row.height }
          : await probe({ data, mimeType: row.mimeType, kind: input.kind })
      const violation = mediaConstraintViolation(metadata, constraint)
      if (violation !== null) {
        throw new VideoGenError('INVALID_REQUEST', `${input.field} asset ${assetId}: ${violation}`)
      }
      if (metadata?.durationSec !== undefined) {
        totalDurationSec += metadata.durationSec
      } else {
        durationComplete = false
      }
    }

    if (constraint.maxTotalDurationSec !== undefined) {
      if (!durationComplete) {
        throw new VideoGenError(
          'INVALID_REQUEST',
          `${input.field} total duration could not be inspected`,
        )
      }
      if (totalDurationSec > constraint.maxTotalDurationSec) {
        throw new VideoGenError(
          'INVALID_REQUEST',
          `${input.field} total duration ${totalDurationSec}s exceeds ${constraint.maxTotalDurationSec}s`,
        )
      }
    }
    return sizes
  }

  private assertInlineRequestSize(
    providerId: string,
    caps: VideoGenCapabilities,
    prompt: string,
    mediaBytes: Map<string, number>,
    imageIds: string[],
    audioIds: string[],
    videoIds: string[] = [],
  ): void {
    if (caps.maxRequestBytes === undefined) return
    const publicBaseUrl = this.deps.config.publicBaseUrl
    let inlineBytes = 0
    if (caps.frameInput === 'bytes' && (caps.preferInlineImages === true || publicBaseUrl === undefined)) {
      for (const id of new Set(imageIds)) inlineBytes += mediaBytes.get(id) ?? 0
    }
    // referenceVideoInput === 'bytes' always inlines video, even when URLs exist.
    if (caps.referenceVideoInput === 'bytes') {
      for (const id of new Set(videoIds)) inlineBytes += mediaBytes.get(id) ?? 0
    }
    if (caps.referenceAudioInput === 'bytes' && publicBaseUrl === undefined) {
      for (const id of new Set(audioIds)) inlineBytes += mediaBytes.get(id) ?? 0
    }
    if (inlineBytes === 0) return
    const base64Bytes = Math.ceil(inlineBytes / 3) * 4
    const estimated = Buffer.byteLength(prompt) + base64Bytes + 4096
    if (estimated > caps.maxRequestBytes) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        `provider "${providerId}" request body would exceed ${Math.floor(
          caps.maxRequestBytes / 1024 / 1024,
        )} MB`,
      )
    }
  }

  /** Replace client-cached character images with the current dictionary/default look. */
  private async hydrateBriefCharacters(dramaId: string, brief: VideoBrief): Promise<VideoBrief> {
    const characterIds = [
      ...new Set(
        brief.characters
          .map((character) => character.characterId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    ]
    if (characterIds.length === 0) return brief

    const [rows, looks] = await Promise.all([
      this.deps.db
        .select({ id: characters.id, avatarAssetId: characters.avatarAssetId })
        .from(characters)
        .where(and(eq(characters.dramaId, dramaId), inArray(characters.id, characterIds))),
      readDefaultLooks(this.deps.db, dramaId, characterIds),
    ])
    const rowById = new Map(rows.map((row) => [row.id, row]))

    let changed = false
    const hydrated = brief.characters.map((character) => {
      if (!character.characterId) return character
      const row = rowById.get(character.characterId)
      const look = looks.get(character.characterId)
      const next = { ...character }
      delete next.avatarAssetId
      delete next.look
      if (row?.avatarAssetId) next.avatarAssetId = row.avatarAssetId
      else if (!row && character.avatarAssetId) next.avatarAssetId = character.avatarAssetId
      if (look) {
        next.look = {
          ...(look.stylingNote !== null ? { stylingNote: look.stylingNote } : {}),
          assets: look.assets,
        }
      }
      changed = true
      return next
    })
    return changed ? { ...brief, characters: hydrated } : brief
  }

  /**
   * Resolve each referenced character's default look to a subject version.
   * Ready versions are bound immediately; missing versions are enqueued and
   * the job waits in `preparing_subject`.
   */
  private async planSubjects(
    dramaId: string,
    provider: VideoGenProvider,
    maxSubjects: number,
    briefCharacters: (VideoBriefCharacter & { characterId: string })[],
  ): Promise<{ bindings: PersistedSubjectBinding[]; degraded: string[] }> {
    if (maxSubjects === 0 || !provider.resources?.createSubject) {
      return { bindings: [], degraded: [] }
    }
    const bindings: PersistedSubjectBinding[] = []
    const degraded: string[] = []
    const seen = new Set<string>()
    let subjectSlots = 0
    const resourceService = this.resources()
    for (const character of briefCharacters) {
      if (seen.has(character.characterId)) continue
      seen.add(character.characterId)
      const row = (
        await this.deps.db
          .select({ name: characters.name, avatarAssetId: characters.avatarAssetId })
          .from(characters)
          .where(and(eq(characters.id, character.characterId), eq(characters.dramaId, dramaId)))
      )[0]
      if (!row) {
        degraded.push(`角色「${character.name}」不存在,已降级为普通参考图`)
        continue
      }
      const name = row.name
      if (subjectSlots >= maxSubjects) {
        degraded.push(`角色「${name}」超过主体上限,已降级为普通参考图`)
        continue
      }
      const look = await readDefaultLook(this.deps.db, dramaId, character.characterId)
      if (!look) {
        degraded.push(`角色「${name}」没有默认造型,已降级为普通参考图`)
        continue
      }
      const selection = selectSubjectImages({
        ...(row.avatarAssetId ? { avatarAssetId: row.avatarAssetId } : {}),
        lookAssets: look.assets,
      })
      if (!selection.ok) {
        degraded.push(
          selection.reason === 'no_images'
            ? `角色「${name}」没有可用于主体的图片,已降级为普通参考图`
            : `角色「${name}」主体至少需要两张图片,已降级为普通参考图`,
        )
        continue
      }
      const sourceAssets: { assetId: string; label: string }[] = []
      const sourceSeen = new Set<string>()
      const pushSource = (assetId: string | null | undefined, label: string) => {
        if (!assetId || sourceSeen.has(assetId)) return
        sourceSeen.add(assetId)
        sourceAssets.push({ assetId, label })
      }
      pushSource(selection.frontalAssetId, `角色「${name}」形象图`)
      for (const assetId of selection.referAssetIds) pushSource(assetId, `角色「${name}」三视图`)
      const ensured = await resourceService.ensureSubject({
        dramaId,
        providerId: provider.id,
        characterId: character.characterId,
        characterName: name,
        lookId: look.id,
        stylingNote: look.stylingNote,
        frontalAssetId: selection.frontalAssetId,
        referAssetIds: selection.referAssetIds,
      })
      const binding: PersistedSubjectBinding = {
        characterId: character.characterId,
        lookId: look.id,
        ...(ensured.resourceId ? { resourceId: ensured.resourceId } : {}),
        ...(ensured.sourceRevision ? { sourceRevision: ensured.sourceRevision } : {}),
        ...(sourceAssets.length > 0 ? { sourceAssets } : {}),
      }
      if (ensured.state === 'ready' && ensured.externalId) {
        binding.externalId = ensured.externalId
        subjectSlots += 1
      } else if (ensured.state === 'registering') {
        subjectSlots += 1
      } else {
        binding.degradedReason = ensured.reason ?? '主体不可用'
        degraded.push(`角色「${name}」主体不可用,已降级为普通参考图`)
      }
      bindings.push(binding)
    }
    return { bindings, degraded }
  }

  /**
   * Rebuild a provider request from persisted ids. Used both at submit time and
   * when a video job resumes after its subject finished registering.
   */
  private async resolveProviderRequest(input: {
    dramaId: string
    caps: VideoGenCapabilities
    persisted: PersistedRequest
    publisher?: MediaPublisher
    subjectRefs: { id: string; label: string; purpose?: string; scope?: string }[]
    voiceRefs: { id: string; label: string }[]
  }): Promise<VideoGenRequest> {
    const { dramaId, caps, persisted, publisher } = input
    const firstFrameAssetId = persisted.firstFrameAssetId
    const lastFrameAssetId = persisted.lastFrameAssetId
    const keyframeAssetIds = persisted.keyframeAssetIds ?? []
    const referenceImageAssetIds = persisted.referenceImageAssetIds ?? []
    const referenceVideoAssetIds = persisted.referenceVideoAssetIds ?? []
    const referenceAudioAssetIds = persisted.referenceAudioAssetIds ?? []
    const autoAudioBindings = persisted.autoAudioBindings ?? []
    const audioBindings = dedupeAudioBindings([
      ...referenceAudioAssetIds.map((assetId, index) => ({
        assetId,
        label: `参考音频 ${index + 1}`,
      })),
      ...autoAudioBindings.map((binding) => ({ assetId: binding.assetId, label: binding.label })),
    ])
    const audioAssetIds = audioBindings.map((binding) => binding.assetId)
    const baseVideoAssetId = persisted.baseVideoAssetId
    const referenceImageLabels = persisted.referenceImageLabels ?? []
    const videoCount = referenceVideoAssetIds.length + (baseVideoAssetId ? 1 : 0)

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
    const styleReferenceIds = new Set<string>()
    for (const assetId of referenceImageAssetIds) {
      const row = await loadAssetRow(assetId, 'image')
      if (row.type === 'production_style_reference') styleReferenceIds.add(assetId)
    }
    for (const assetId of referenceVideoAssetIds) await loadAssetRow(assetId, 'video')
    for (const assetId of audioAssetIds) await loadAssetRow(assetId, 'audio')
    if (baseVideoAssetId) await loadAssetRow(baseVideoAssetId, 'video')

    const hasImages = Boolean(firstFrameAssetId || lastFrameAssetId || keyframeAssetIds.length || referenceImageAssetIds.length)
    this.checkMediaTransport(caps, { images: hasImages, videos: videoCount > 0, audios: audioAssetIds.length > 0 }, publisher)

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
      caps.referenceAudioInput === 'bytes' && audioAssetIds.length > 0
        ? await Promise.all(audioAssetIds.map((assetId) => loadAudio(assetId)))
        : undefined
    const audioDataById = new Map(
      audioAssetIds.map((assetId, index) => [assetId, referenceAudioData?.[index]] as const),
    )
    const videoAssetIds = [
      ...referenceVideoAssetIds,
      ...(baseVideoAssetId ? [baseVideoAssetId] : []),
    ]
    const loadVideo = async (assetId: string) => {
      const row = await loadAssetRow(assetId, 'video')
      const data = await this.deps.storage.get(assetId)
      if (data === null) throw new VideoGenError('INVALID_REQUEST', `video asset file missing: ${assetId}`)
      return { mimeType: row.mimeType, data }
    }
    const referenceVideoData =
      caps.referenceVideoInput === 'bytes' && videoAssetIds.length > 0
        ? await Promise.all(videoAssetIds.map((assetId) => loadVideo(assetId)))
        : undefined
    const videoDataById = new Map(
      videoAssetIds.map((assetId, index) => [assetId, referenceVideoData?.[index]] as const),
    )

    const publicBaseUrl = this.deps.config.publicBaseUrl
    const publishedUrls = new Map<string, string>()
    if (publisher) {
      const uploads = new Map<string, 'image' | 'video' | 'audio'>()
      if (caps.frameInput === 'url') {
        for (const id of [firstFrameAssetId, lastFrameAssetId, ...keyframeAssetIds, ...referenceImageAssetIds]) {
          if (id) uploads.set(id, 'image')
        }
      }
      if (caps.referenceVideoInput !== 'bytes') for (const id of videoAssetIds) uploads.set(id, 'video')
      if (caps.referenceAudioInput !== 'bytes') for (const id of audioAssetIds) uploads.set(id, 'audio')
      const signal = AbortSignal.timeout(JOB_SUBMIT_TIMEOUT_MS)
      await runWithConcurrency([...uploads], 4, async ([assetId, kind]) => {
        signal.throwIfAborted()
        const media = await (kind === 'image' ? loadFrame(assetId)
          : kind === 'video' ? loadVideo(assetId)
          : loadAudio(assetId))
        publishedUrls.set(assetId, await publisher.publish(media, signal))
      })
    }
    const assetUrl = (id: string) => publishedUrls.get(id) ?? (publicBaseUrl
      ? `${publicBaseUrl}/api/dramas/${encodeURIComponent(dramaId)}/assets/${id}`
      : undefined)
    const imageUrls = (ids: string[]) => ids.map(assetUrl).filter((url): url is string => url !== undefined)
    const frameUrls = publicBaseUrl || (publisher && caps.frameInput === 'url')
      ? {
          ...(firstFrameAssetId ? { first: assetUrl(firstFrameAssetId)! } : {}),
          ...(lastFrameAssetId ? { last: assetUrl(lastFrameAssetId)! } : {}),
        }
      : undefined
    const keyframeUrls = imageUrls(keyframeAssetIds)
    const referenceImageUrls = imageUrls(referenceImageAssetIds)
    const videoFields = (assetId: string) => {
      const data = videoDataById.get(assetId)
      const url = assetUrl(assetId)
      return {
        ...(url ? { url } : {}),
        ...(data ? { mimeType: data.mimeType, data: data.data } : {}),
      }
    }
    const referenceVideos = [
      ...referenceVideoAssetIds.map((assetId, index) => ({
        ...videoFields(assetId),
        label: `参考视频 ${index + 1}`,
        role: 'feature' as const,
      })),
      ...(baseVideoAssetId
        ? [{ ...videoFields(baseVideoAssetId), label: '待编辑视频', role: 'edit' as const }]
        : []),
    ]
    const referenceAudios = audioBindings.map((binding) => {
      const data = audioDataById.get(binding.assetId)
      const url = assetUrl(binding.assetId)
      return {
        assetId: binding.assetId,
        ...(url ? { url } : {}),
        ...(data ? { mimeType: data.mimeType, data: data.data } : {}),
        label: binding.label,
      }
    })
    const referenceImageUsages = referenceImageAssetIds.map((assetId, index) => {
      if (assetId === persisted.storyboardReferenceAssetId) {
        return { kind: 'storyboard' as const, purpose: '仅参考对应分镜的构图和动作', scope: '对应编号的分镜' }
      }
      if (styleReferenceIds.has(assetId)) {
        return {
          kind: 'style' as const,
          purpose: persisted.brief?.references?.[index] ?? '仅参考画面色彩、光线、质感与表现手法',
          scope: '全片',
        }
      }
      const usage = persisted.brief?.materialUsages?.find((item) => item.assetId === assetId)
      return usage
        ? { purpose: usage.purpose, scope: usage.scope }
        : { purpose: '外观参考', scope: '全片' }
    })

    return {
      ...(persisted.model ? { model: persisted.model } : {}),
      prompt: persisted.composedPrompt ?? persisted.prompt,
      mode: persisted.mode,
      aspectRatio: persisted.aspectRatio,
      aspectRatioExplicit: persisted.aspectRatioExplicit ?? false,
      durationSec: persisted.durationSec,
      resolution: persisted.resolution,
      ...(firstFrame ? { firstFrame } : {}),
      ...(lastFrame ? { lastFrame } : {}),
      ...(keyframes ? { keyframes } : {}),
      ...(keyframeUrls.length > 0 ? { keyframeUrls } : {}),
      ...(referenceImageUrls.length > 0 ? { referenceImageUrls } : {}),
      ...(referenceImages ? { referenceImages } : {}),
      ...(referenceImageLabels.length > 0 ? { referenceImageLabels } : {}),
      ...(referenceImageUsages.length > 0 ? { referenceImageUsages } : {}),
      ...(referenceVideos.length > 0 ? { referenceVideos } : {}),
      ...(referenceAudios.length > 0 ? { referenceAudios } : {}),
      ...(persisted.videoOperation && persisted.videoOperation !== 'generate'
        ? { videoOperation: persisted.videoOperation }
        : {}),
      ...(input.subjectRefs.length > 0 ? { subjects: input.subjectRefs } : {}),
      ...(input.voiceRefs.length > 0 ? { voices: input.voiceRefs } : {}),
      ...(persisted.seed !== undefined ? { seed: persisted.seed } : {}),
      options: persisted.options,
      ...(frameUrls ? { frameUrls } : {}),
    }
  }

  /**
   * One preparation step: advance pending subject registrations, degrade the
   * job if they failed/timed out, then submit once every subject is resolved.
   */
  private async advancePreparingJob(row: JobRow): Promise<JobRow> {
    const provider = this.jobProviderFor(row.provider)
    const persisted = this.restoreJobRequest(row, provider)
    const bindings = persisted.subjectBindings ?? []
    if (bindings.length === 0) {
      return this.transitionToSubmitting(row, persisted, bindings)
    }
    const config = this.deps.config
    const resourceService = this.resources(config.jobProviders ? { ...config, providers: config.jobProviders } : config)
    const now = Date.now()
    const timedOut = now - row.createdAt > SUBJECT_PREPARE_TIMEOUT_MS
    let changed = false
    for (const binding of bindings) {
      if (binding.externalId || binding.degradedReason) continue
      if (!binding.resourceId) {
        binding.degradedReason = '主体资源缺失'
        changed = true
        continue
      }
      const resource = await resourceService.advanceById(row.dramaId, binding.resourceId)
      if (resource?.status === 'succeeded' && resource.externalId) {
        binding.externalId = resource.externalId
        changed = true
      } else if (resource?.status === 'failed') {
        binding.degradedReason = resource.errorMessage ?? '主体注册失败'
        changed = true
      } else if (timedOut) {
        binding.degradedReason = '主体注册超时'
        changed = true
      }
    }
    const stillPending = bindings.some((binding) => !binding.externalId && !binding.degradedReason)
    if (stillPending) {
      if (changed) {
        await this.deps.db
          .update(videoGenJobs)
          .set({ requestJson: persisted, subjectBindingsJson: bindings, updatedAt: Date.now() })
          .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'preparing_subject')))
      }
      return (await this.getRow(row.dramaId, row.id)) ?? row
    }

    let degraded = false
    const caps = provider?.capabilitiesFor?.(persisted.model) ?? provider?.capabilities
    for (const binding of bindings) {
      if (!binding.degradedReason) continue
      degraded = true
      const character = persisted.brief?.characters.find((item) => item.characterId === binding.characterId)
      addDegradedReferences(persisted, binding, character, binding.degradedReason, caps)
    }
    if (degraded) {
      const cap = !caps ? 0 : persisted.storyboardAssetIds
        ? storyboardReferenceCap(caps)
        : referenceImageCap(caps, persisted.keyframeAssetIds?.length)
      const composited = await this.compositeLookReferences(
        row.dramaId,
        persisted.brief,
        new Map(bindings.map((binding) => [binding.characterId, binding.lookId])),
        persisted.referenceImageAssetIds ?? [],
        persisted.referenceImageLabels ?? [],
      )
      persisted.referenceImageAssetIds = composited.ids.slice(0, cap)
      persisted.referenceImageLabels = composited.labels.slice(0, cap)
      if (persisted.brief) persisted.brief.references = persisted.referenceImageLabels
      const note = bindings
        .filter((binding) => binding.degradedReason)
        .map((binding) => {
          const name = persisted.brief?.characters.find((item) => item.characterId === binding.characterId)?.name
          return `主体降级:${name ?? binding.characterId}(${binding.degradedReason})`
        })
        .join(';')
      persisted.brief = {
        shotDescription: persisted.brief?.shotDescription ?? persisted.prompt,
        camera: persisted.brief?.camera ?? {},
        characters: persisted.brief?.characters ?? [],
        set: persisted.brief?.set ?? null,
        ...persisted.brief,
        note: persisted.brief?.note ? `${persisted.brief.note};${note}`.slice(0, BRIEF_NOTE_MAX) : note.slice(0, BRIEF_NOTE_MAX),
      }
      persisted.subjectDegraded = [...new Set([...(persisted.subjectDegraded ?? []), ...bindings.map((b) => b.degradedReason!).filter(Boolean)])]
    }
    return this.transitionToSubmitting(row, persisted, bindings)
  }

  private async transitionToSubmitting(
    row: JobRow,
    persisted: PersistedRequest,
    bindings: PersistedSubjectBinding[],
  ): Promise<JobRow> {
    await this.deps.db
      .update(videoGenJobs)
      .set({
        status: 'submitting_video',
        requestJson: persisted,
        subjectBindingsJson: bindings,
        ...(persisted.subjectDegraded ? { subjectDegradedJson: persisted.subjectDegraded } : {}),
        updatedAt: Date.now(),
      })
      .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'preparing_subject')))
    const next = (await this.getRow(row.dramaId, row.id)) ?? row
    return next.status === 'submitting_video' ? this.submitJob(next) : next
  }

  private jobProviderFor(id: string) {
    const { jobProviders, providers } = this.deps.config
    return jobProviders?.get(id) ?? providers.get(id)
  }

  private restoreJobRequest(row: JobRow, provider: VideoGenProvider | undefined): PersistedRequest {
    const persisted = row.requestJson as PersistedRequest
    const model = persisted.model ?? row.model ?? provider?.defaultModel
    return model === persisted.model || model === undefined ? persisted : { ...persisted, model }
  }

  /** Claim the submit step, rebuild the request, then call the provider once. */
  private async submitJob(row: JobRow, opts: { throwOnError?: boolean } = {}): Promise<JobRow> {
    const provider = this.jobProviderFor(row.provider)
    if (!provider) {
      await this.failJob(row.id, 'PROVIDER_NOT_CONFIGURED', `provider "${row.provider}" is not configured`)
      return (await this.getRow(row.dramaId, row.id)) ?? row
    }
    const persisted = this.restoreJobRequest(row, provider)
    const claimed = await this.deps.db
      .update(videoGenJobs)
      .set({
        status: 'running',
        attempt: row.attempt + 1,
        ...(persisted !== row.requestJson ? { requestJson: persisted } : {}),
        leaseUntil: Date.now() + JOB_SUBMIT_LEASE_MS,
        updatedAt: Date.now(),
      })
      .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'submitting_video')))
      .returning({ id: videoGenJobs.id })
    if (claimed.length === 0) return (await this.getRow(row.dramaId, row.id)) ?? row

    const bindings = persisted.subjectBindings ?? []
    const subjectRefs = bindings
      .filter((binding): binding is PersistedSubjectBinding & { externalId: string } => Boolean(binding.externalId && !binding.degradedReason))
      .map((binding) => {
        const name = persisted.brief?.characters.find((item) => item.characterId === binding.characterId)?.name
        const usage = persisted.brief?.materialUsages?.find(
          (item) => item.characterId === binding.characterId,
        )
        return {
          id: binding.externalId,
          label: `主体「${name ?? binding.characterId}」`,
          ...(usage ? { purpose: usage.purpose, scope: usage.scope } : {}),
        }
      })
    for (const [index, id] of (persisted.subjectIds ?? []).entries()) {
      if (!subjectRefs.some((ref) => ref.id === id)) subjectRefs.push({ id, label: `主体 ${index + 1}` })
    }
    const voiceRefs = (persisted.voiceBindings ?? []).map((voice) => ({ id: voice.id, label: voice.label }))
    for (const [index, id] of (persisted.voiceIds ?? []).entries()) {
      if (!voiceRefs.some((ref) => ref.id === id)) voiceRefs.push({ id, label: `音色 ${index + 1}` })
    }
    const caps = provider.capabilitiesFor?.(persisted.model) ?? provider.capabilities
    const publisher = provider.referencePublisher ?? this.deps.config.referencePublisher
    let request: VideoGenRequest
    const buildRequest = async (): Promise<VideoGenRequest> => {
      request = await this.resolveProviderRequest({
        dramaId: row.dramaId,
        caps,
        persisted,
        ...(publisher ? { publisher } : {}),
        subjectRefs,
        voiceRefs,
      })
      const compiled = provider.compilePrompt?.(request)
      if (compiled) {
        request.compiled = compiled
        request.prompt = compiled.prompt
      }
      return request
    }
    try {
      request = await buildRequest()
    } catch (err) {
      // Initial synchronous submission keeps the old contract: bad/missing
      // assets are a 400, not a persisted failed job.
      if (opts.throwOnError && isVideoGenError(err)) {
        await this.deps.db
          .delete(videoGenJobs)
          .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'running')))
        throw err
      }
      await this.deps.db
        .update(videoGenJobs)
        .set({
          status: 'failed',
          errorCode: isVideoGenError(err) ? err.code : 'PROVIDER_ERROR',
          errorMessage: err instanceof Error ? err.message : String(err),
          updatedAt: Date.now(),
        })
        .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'running')))
      return (await this.getRow(row.dramaId, row.id)) ?? row
    }
    const refreshingAfterPoll = row.errorCode === REFERENCE_URL_REFRESH_ERROR_CODE
    const canRefreshReferences = !refreshingAfterPoll && Boolean(
      publisher && this.requiresPublishedMedia(caps, persisted),
    )
    const idempotencyKey = refreshingAfterPoll
      ? `${row.id}:reference-refresh:${row.attempt + 1}`
      : row.id
    const submit = async (next: VideoGenRequest) => {
      await this.deps.db
        .update(videoGenJobs)
        .set({ providerPrompt: next.prompt, updatedAt: Date.now() })
        .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'running')))
      return withTimeout(
        provider.generate({ ...next, idempotencyKey }),
        JOB_SUBMIT_TIMEOUT_MS,
        `video provider "${row.provider}" submit timed out`,
      )
    }
    try {
      let result
      try {
        result = await submit(request)
      } catch (err) {
        if (!canRefreshReferences || !isExpiredReferenceMediaError(err)) throw err
        console.warn(
          `[videogen] refreshing published references and retrying job ${row.id} after provider rejected an expired URL`,
        )
        request = await buildRequest()
        result = await submit(request)
      }
      if (result.kind === 'pending') {
        await this.deps.db
          .update(videoGenJobs)
          .set({
            providerTaskId: result.providerTaskId,
            leaseUntil: null,
            updatedAt: Date.now(),
          })
          .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'running')))
      } else {
        await this.finalizeJob(row.id, result)
      }
    } catch (err) {
      const code = err instanceof JobTimeoutError
        ? 'PROVIDER_TIMEOUT'
        : isVideoGenError(err)
          ? err.code
          : 'PROVIDER_ERROR'
      await this.failRunningJob(row.id, code, err instanceof Error ? err.message : String(err))
    }
    return (await this.getRow(row.dramaId, row.id)) ?? row
  }

  private async failJob(jobId: string, code: string, message: string): Promise<void> {
    await this.deps.db
      .update(videoGenJobs)
      .set({ status: 'failed', errorCode: code, errorMessage: message, updatedAt: Date.now() })
      .where(and(eq(videoGenJobs.id, jobId), eq(videoGenJobs.status, 'submitting_video')))
  }

  /** Route any non-terminal job to the right preparation/submission/poll step. */
  private async advanceJob(
    dramaId: string,
    jobId: string,
    opts: { throwOnError?: boolean } = {},
  ): Promise<JobRow | undefined> {
    const row = await this.getRow(dramaId, jobId)
    if (!row) return undefined
    if (row.status === 'preparing_subject') return this.advancePreparingJob(row)
    if (row.status === 'submitting_video') return this.submitJob(row, opts)
    if (row.status === 'finalizing') return this.recoverFinalizingJob(row)
    if (row.status === 'running' && !row.providerTaskId) return this.recoverRunningWithoutTask(row)
    return this.syncJobIfNeeded(row)
  }

  async createJob(dramaId: string, body: unknown): Promise<JobDto> {
    const b = body as Record<string, unknown>
    if (typeof b !== 'object' || b === null) throw new VideoGenError('INVALID_REQUEST', 'job body must be an object')
    const rawPrompt = parseJobPrompt(b['prompt'])
    if (b['contentLanguage'] !== undefined && !isDramaContentLanguage(b['contentLanguage'])) {
      throw new VideoGenError('INVALID_REQUEST', 'contentLanguage must be a supported language')
    }
    const contentLanguage = b['contentLanguage'] as DramaContentLanguage | undefined

    const shotId = typeof b['shotId'] === 'string' ? (b['shotId'] as string) : undefined
    const sceneId = typeof b['sceneId'] === 'string' && b['sceneId'].length <= 100 ? (b['sceneId'] as string) : undefined
    if (b['sceneId'] !== undefined && sceneId === undefined) {
      throw new VideoGenError('INVALID_REQUEST', 'sceneId must be a string of at most 100 chars')
    }
    const rollId = typeof b['rollId'] === 'string' && b['rollId'].length <= 100 ? (b['rollId'] as string) : undefined
    if (b['rollId'] !== undefined && rollId === undefined) {
      throw new VideoGenError('INVALID_REQUEST', 'rollId must be a string of at most 100 chars')
    }
    const filmingScene = (sceneId || rollId || shotId) && !b['baseVideoAssetId']
      && (b['videoOperation'] === undefined || b['videoOperation'] === 'generate')
    const fixedAspectRatio = filmingScene ? (await readDramaSession(this.deps.db, dramaId)).getInteractiveAspectRatio() : undefined
    const modelOptions = fixedAspectRatio ? { ...b, aspectRatio: fixedAspectRatio } : b
    const { provider, productionLevel, model, caps, mode, durationSec, resolution, aspectRatio } = this.parseModelOptions(modelOptions)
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
    const timeline = parseTimeline(b['timeline'])
    const storyboardAssetIds = parseStoryboardAssetIds(b['storyboardAssetIds'])
    const storyboardSources = storyboardSourceIds(storyboardAssetIds)
    if (storyboardAssetIds) this.checkStoryboardOptions(caps, b, storyboardAssetIds, timeline)
    const storyboardImage = storyboardAssetIds
      ? await this.prepareStoryboardReference(dramaId, storyboardAssetIds, caps)
      : undefined
    const storyboardId = storyboardImage
      ? `asset_storyboard_${createHash('sha256').update(dramaId).update('\0').update(storyboardImage).digest('hex').slice(0, 40)}`
      : undefined
    const storyboardText = STORYBOARD_REFERENCE_TEXT[composePromptLanguage(contentLanguage)]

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

    // Resolve subject versions on demand. Nothing is registered while saving;
    // this is the only place a video request triggers subject preparation.
    const briefCharacters = (brief?.characters ?? []).filter(
      (character): character is typeof character & { characterId: string } =>
        typeof character.characterId === 'string' && character.characterId.length > 0,
    )
    const briefCharacterIds = [...new Set(briefCharacters.map((character) => character.characterId))]
    if (brief && briefCharacters.length > 0) {
      brief = await this.hydrateBriefCharacters(dramaId, brief)
    }
    const subjectPlan = await this.planSubjects(dramaId, provider, caps.maxSubjects ?? 0, briefCharacters)
    if (subjectPlan.degraded.length > 0 && brief) {
      const note = subjectPlan.degraded.join(';')
      brief = {
        ...brief,
        note: brief.note ? `${brief.note};${note}`.slice(0, BRIEF_NOTE_MAX) : note.slice(0, BRIEF_NOTE_MAX),
      }
    }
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
        if (row.kind === 'voice' && !boundCharacters.has(row.characterId)) {
          boundCharacters.add(row.characterId)
          if (row.provider === provider.id && row.externalId && (caps.maxVoices ?? 0) > 0) {
            autoVoiceRefs.push({ id: row.externalId, label: `音色「${characterName}」`, characterId: row.characterId })
          } else if (row.sampleAssetId && (caps.maxReferenceAudios ?? 0) > 0) {
            autoAudioAssetIds.push({ assetId: row.sampleAssetId, label: `角色「${characterName}」音色参考`, characterId: row.characterId })
          }
        }
      }
    }
    for (const binding of subjectPlan.bindings) {
      if (binding.externalId && (caps.maxSubjects ?? 0) > 0) {
        const name = briefCharacters.find((character) => character.characterId === binding.characterId)?.name ?? binding.characterId
        autoSubjectRefs.push({ id: binding.externalId, label: `主体「${name}」`, characterId: binding.characterId })
      }
    }
    const characterLookIds = new Map<string, string | null>()
    for (const character of briefCharacters) {
      characterLookIds.set(character.characterId, (await readDefaultLook(this.deps.db, dramaId, character.characterId))?.id ?? null)
    }
    // Characters with a ready/pending subject must not also become plain
    // reference images; degraded ones fall back to their images.
    const subjectCharacterIds = new Set(
      subjectPlan.bindings
        .filter((binding) => binding.degradedReason === undefined)
        .map((binding) => binding.characterId),
    )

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
            set: brief?.set ?? null,
            ...brief,
            ...(labels ? { references: labels } : {}),
            note: brief?.note ? `${brief.note};${missingNote}`.slice(0, BRIEF_NOTE_MAX) : missingNote,
          }
        }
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
      const push = (assetId: string | undefined, label: string) => {
        if (!assetId || used.has(assetId)) return
        used.add(assetId)
        referenceImageAssetIds.push(assetId)
        referenceImageLabels.push(label)
      }
      if (brief.set) push(brief.set.imageAssetId, `布景「${brief.set.name}」堪景图`)
      for (const character of brief.characters) {
        if (character.characterId && subjectCharacterIds.has(character.characterId)) continue
        push(character.avatarAssetId, `角色「${character.name}」形象图`)
        const costume = preferredCharacterCostume(character.look?.assets)
        if (costume) {
          push(
            costume.assetId,
            costume.role === 'three_view'
              ? `角色「${character.name}」三视图`
              : `角色「${character.name}」定妆照`,
          )
        }
      }
    }
    // A usable subject already carries the character's identity/look images.
    // Keep those images out of the ordinary refer_image list so the same
    // person is not bound twice through different material types.
    const subjectOwnedAssetIds = new Set(
      subjectPlan.bindings
        .filter((binding) => binding.degradedReason === undefined)
        .flatMap((binding) => {
          const character = brief?.characters.find((item) => item.characterId === binding.characterId)
          return [
            ...(binding.sourceAssets?.map((asset) => asset.assetId) ?? []),
            ...(character?.avatarAssetId ? [character.avatarAssetId] : []),
            ...(character?.look?.assets?.map((asset) => asset.assetId) ?? []),
          ]
        }),
    )
    if (subjectOwnedAssetIds.size > 0 && referenceImageAssetIds.length > 0) {
      const kept: { assetId: string; label: string }[] = []
      referenceImageAssetIds.forEach((assetId, index) => {
        if (subjectOwnedAssetIds.has(assetId)) return
        kept.push({
          assetId,
          label: referenceImageLabels[index] ?? `参考图 ${index + 1}`,
        })
      })
      referenceImageAssetIds = kept.map((item) => item.assetId)
      referenceImageLabels = kept.map((item) => item.label)
      if (brief?.references) brief = { ...brief, references: referenceImageLabels }
    }
    const referenceCap = storyboardId ? storyboardReferenceCap(caps) - 1 : referenceImageCap(caps, keyframeAssetIds.length)
    if (storyboardAssetIds) {
      const kept = referenceImageAssetIds.map((assetId, index) => ({ assetId, label: referenceImageLabels[index]! }))
        .filter(({ assetId }) => !storyboardSources.has(assetId) && assetId !== storyboardId)
      referenceImageAssetIds = kept.map(({ assetId }) => assetId)
      referenceImageLabels = kept.map(({ label }) => label)
    }
    const composited = await this.compositeLookReferences(
      dramaId, brief, characterLookIds, referenceImageAssetIds, referenceImageLabels,
    )
    referenceImageAssetIds = composited.ids
    referenceImageLabels = composited.labels
    if (explicitReferenceImageIds !== undefined && referenceImageAssetIds.length > maxReferenceImages) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        `provider "${provider.id}" accepts at most ${maxReferenceImages} reference images`,
      )
    }
    if (referenceImageAssetIds.length > referenceCap) {
      referenceImageAssetIds = referenceImageAssetIds.slice(0, referenceCap)
      referenceImageLabels = referenceImageLabels.slice(0, referenceCap)
    }
    if (storyboardId) {
      referenceImageAssetIds.unshift(storyboardId)
      referenceImageLabels.unshift(storyboardText.label)
    }
    if (brief?.references) brief = { ...brief, references: referenceImageLabels }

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
    if (videoCount < (caps.minReferenceVideos ?? 0) || referenceImageAssetIds.length < (caps.minReferenceImages ?? 0)) {
      throw new VideoGenError('INVALID_REQUEST', 'This model requires a source video and a reference image')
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
      ...new Set([
        ...referenceAudioAssetIds,
        ...autoAudioAssetIds.map((ref) => ref.assetId),
      ]),
    ]
    if (allAudioAssetIds.length > (caps.maxReferenceAudios ?? 0)) {
      throw new VideoGenError(
        'INVALID_REQUEST',
        `provider "${provider.id}" accepts at most ${caps.maxReferenceAudios ?? 0} reference audios`,
      )
    }
    const imageAssetIds = [
      ...keyframeAssetIds,
      ...(firstFrameAssetId ? [firstFrameAssetId] : []),
      ...(lastFrameAssetId ? [lastFrameAssetId] : []),
      ...referenceImageAssetIds,
    ]
    const videoAssetIds = [
      ...referenceVideoAssetIds,
      ...(baseVideoAssetId ? [baseVideoAssetId] : []),
    ]
    const audioConstraint: VideoGenMediaConstraint | undefined =
      caps.referenceAudioConstraint ??
      (caps.referenceAudioMaxBytes !== undefined
        ? {
            ...(caps.referenceAudioMimeTypes !== undefined
              ? { mimeTypes: caps.referenceAudioMimeTypes }
              : {}),
            maxBytes: caps.referenceAudioMaxBytes,
          }
        : undefined)
    const bytesOnly: VideoGenMediaConstraint = { maxBytes: Number.MAX_SAFE_INTEGER }
    const inlineSizeCheck = caps.maxRequestBytes !== undefined && this.deps.config.publicBaseUrl === undefined
    const mediaBytes = new Map<string, number>()
    for (const [ids, kind, field, constraint] of [
      [
        imageAssetIds.filter((id) => id !== storyboardId),
        'image',
        'reference image',
        caps.referenceImageConstraint ?? (inlineSizeCheck && caps.frameInput === 'bytes' ? bytesOnly : undefined),
      ],
      [videoAssetIds, 'video', 'reference video', caps.referenceVideoConstraint],
      [
        allAudioAssetIds,
        'audio',
        'reference audio',
        audioConstraint ??
          (inlineSizeCheck && caps.referenceAudioInput === 'bytes' ? bytesOnly : undefined),
      ],
    ] as const) {
      const inspected = await this.inspectReferenceAssets({
        dramaId,
        ids,
        kind,
        field,
        constraint,
      })
      for (const [id, bytes] of inspected) mediaBytes.set(id, bytes)
    }
    this.checkMediaTransport(caps, {
      images: imageAssetIds.length > 0,
      videos: videoAssetIds.length > 0,
      audios: allAudioAssetIds.length > 0,
    }, provider.referencePublisher ?? this.deps.config.referencePublisher)
    if (storyboardId && storyboardImage) mediaBytes.set(storyboardId, storyboardImage.length)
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

    // Composition (agent layer): with a brief, synthesize the final prompt
    // from the structured materials; without one the raw prompt stands (v1).
    // Roll jobs always compose: a body-level timeline/artStyle without a
    // brief still yields a minimal brief so the timeline reaches the model.
    const rawNormalizedPrompt = b['normalizedPrompt']
    if (
      rawNormalizedPrompt !== undefined &&
      (typeof rawNormalizedPrompt !== 'string' ||
        rawNormalizedPrompt.trim().length === 0 ||
        rawNormalizedPrompt.length > 2500)
    ) {
      throw new VideoGenError('INVALID_REQUEST', 'normalizedPrompt must be a string of 1..2500 chars')
    }
    const normalizedPrompt = typeof rawNormalizedPrompt === 'string' ? rawNormalizedPrompt.trim() : undefined
    const requestedStyle = brief?.artStyle ?? artStyleBody
    const artStyle = videoOperation === 'generate' || requestedStyle !== undefined
      ? await resolveGenerationArtStyle(this.deps.db, dramaId, 'video', {
        value: requestedStyle, rollId, language: contentLanguage,
      })
      : undefined
    const effectiveBrief = brief || artStyle || timeline ? {
      ...(brief ?? { shotDescription: rawPrompt, camera: {}, characters: [], set: null }),
      ...(artStyle ? { artStyle: artStyle.name } : {}),
      ...(timeline ? { shots: timeline } : {}),
    } : undefined
    let composedPrompt: string | undefined
    let composerEngine: string | undefined
    if (normalizedPrompt !== undefined) {
      // Agent 规范化后的创作提示词优先;编译器只负责确定性引用与素材说明。
      composedPrompt = normalizedPrompt
      composerEngine = 'agent'
    } else if (effectiveBrief) {
      const composer = this.deps.config.composer ?? templateComposer
      const composed = await composer.compose({
        provider: provider.id,
        brief: effectiveBrief,
        ...(contentLanguage ? { contentLanguage } : {}),
        prompt: rawPrompt,
        durationSec,
        aspectRatio,
      })
      composedPrompt = composed.prompt
      composerEngine = composed.engine
    }
    const styleInstruction = artStyle?.prompt ?? (normalizedPrompt && artStyle
      ? `${VIDEO_BRIEF_LABELS[composePromptLanguage(contentLanguage)].artStyle}: ${artStyle.name}`
      : undefined)
    if (styleInstruction) {
      const narrative = composedPrompt ?? rawPrompt
      const maxNarrativeLength = 2500 - styleInstruction.length - 2
      composedPrompt = `${narrative.slice(0, maxNarrativeLength).trimEnd()}\n\n${styleInstruction}`
    }
    if (storyboardAssetIds) {
      const panels: string[] = []
      const written: string[] = []
      storyboardAssetIds.forEach((slot, index) => {
        (slot === null ? written : panels).push(storyboardPanelLabel(index + 1))
      })
      const coverage = written.length > 0 ? ` ${storyboardText.coverage(panels, written)}` : ''
      const firstSequence = storyboardAssetIds.findIndex(Array.isArray)
      const sequence = firstSequence < 0 ? '' : ` ${storyboardText.sequence(
        storyboardPanelLabel(firstSequence + 1, 1), storyboardPanelLabel(firstSequence + 1, 2),
      )}`
      const selectedStyle = artStyle ? ` ${storyboardText.style(artStyle.name)}` : ''
      composedPrompt = `${composedPrompt ?? rawPrompt}\n\n${storyboardText.label}. ${storyboardText.instruction}${coverage}${sequence}${selectedStyle}`
    }
    this.assertInlineRequestSize(
      provider.id,
      caps,
      composedPrompt ?? rawPrompt,
      mediaBytes,
      imageAssetIds,
      allAudioAssetIds,
      videoAssetIds,
    )
    if (storyboardId && storyboardImage) {
      await storeAsset(this.deps, {
        dramaId, type: 'production_image', mimeType: 'image/jpeg', buffer: storyboardImage, assetId: storyboardId,
      })
    }

    const persisted: PersistedRequest = {
      ...(model ? { model } : {}),
      prompt: rawPrompt,
      ...(contentLanguage ? { contentLanguage } : {}),
      mode,
      aspectRatio,
      aspectRatioExplicit: typeof modelOptions['aspectRatio'] === 'string',
      durationSec,
      resolution,
      ...(shotId ? { shotId } : {}),
      ...(sceneId ? { sceneId } : {}),
      ...(rollId ? { rollId } : {}),
      ...(firstFrameAssetId ? { firstFrameAssetId } : {}),
      ...(lastFrameAssetId ? { lastFrameAssetId } : {}),
      ...(keyframeAssetIds.length > 0 ? { keyframeAssetIds } : {}),
      ...(storyboardAssetIds ? { storyboardAssetIds } : {}),
      ...(storyboardId ? { storyboardReferenceAssetId: storyboardId } : {}),
      ...(referenceImageAssetIds.length > 0 ? { referenceImageAssetIds } : {}),
      ...(referenceImageLabels.length > 0 ? { referenceImageLabels } : {}),
      ...(referenceVideoAssetIds.length > 0 ? { referenceVideoAssetIds } : {}),
      ...(referenceAudioAssetIds.length > 0 ? { referenceAudioAssetIds } : {}),
      ...(baseVideoAssetId ? { baseVideoAssetId } : {}),
      ...(videoOperation !== 'generate' ? { videoOperation } : {}),
      ...(subjectRefs.length > 0 ? { subjectIds: subjectRefs.map((ref) => ref.id) } : {}),
      ...(voiceRefs.length > 0 ? { voiceIds: voiceRefs.map((ref) => ref.id) } : {}),
      ...(subjectPlan.bindings.length > 0 ? { subjectBindings: subjectPlan.bindings } : {}),
      ...(voiceRefs.length > 0
        ? {
            voiceBindings: voiceRefs.map((ref) => ({
              id: ref.id,
              label: ref.label,
              ...(autoVoiceRefs.find((voice) => voice.id === ref.id)?.characterId
                ? { characterId: autoVoiceRefs.find((voice) => voice.id === ref.id)!.characterId }
                : {}),
            })),
          }
        : {}),
      ...(autoAudioAssetIds.length > 0 ? { autoAudioBindings: autoAudioAssetIds } : {}),
      ...(subjectPlan.degraded.length > 0 ? { subjectDegraded: subjectPlan.degraded } : {}),
      autoReferences,
      ...(seed !== undefined ? { seed } : {}),
      options,
      ...(brief ? { brief } : {}),
      ...(timeline ? { timeline } : {}),
      ...(keyframeDegraded ? { keyframeDegraded } : {}),
      ...(keyframesTruncated ? { keyframesTruncated, keyframesKept: keyframeAssetIds.length } : {}),
      ...(artStyle ? { artStyle: artStyle.value } : {}),
      ...(productionLevel ? { productionLevel } : {}),
      ...(composedPrompt !== undefined ? { composedPrompt } : {}),
      ...(composerEngine !== undefined ? { composerEngine } : {}),
    }

    const now = Date.now()
    const jobId = createId('vidjob')
    const hasPendingSubject = subjectPlan.bindings.some(
      (binding) => binding.degradedReason === undefined && binding.externalId === undefined,
    )
    await this.deps.db.insert(videoGenJobs).values({
      id: jobId,
      dramaId,
      provider: provider.id,
      model: model ?? null,
      status: hasPendingSubject ? 'preparing_subject' : 'submitting_video',
      requestJson: persisted,
      prompt: rawPrompt,
      ...(composedPrompt !== undefined ? { composedPrompt } : {}),
      ...(composerEngine !== undefined ? { promptEngine: composerEngine } : {}),
      ...(subjectPlan.bindings.length > 0 ? { subjectBindingsJson: subjectPlan.bindings } : {}),
      ...(subjectPlan.degraded.length > 0 ? { subjectDegradedJson: subjectPlan.degraded } : {}),
      createdAt: now,
      updatedAt: now,
    })
    // Subject registration must not block the submit request: enqueue and let
    // lazy reads / the background sweep advance it. Jobs with no pending
    // subject keep the synchronous submit contract.
    if (!hasPendingSubject) await this.advanceJob(dramaId, jobId, { throwOnError: true })
    return toDto((await this.getRow(dramaId, jobId))!)
  }

  /** Read one job, advancing an async job one poll step if still running. */
  async getJob(dramaId: string, jobId: string): Promise<JobDto | null> {
    const row = await this.getRow(dramaId, jobId)
    if (!row) return null
    return toDto((await this.advanceJob(dramaId, jobId)) ?? row)
  }

  /** Recent jobs for a drama; active jobs get one guarded advance each. */
  async listJobs(dramaId: string, limit: number): Promise<JobDto[]> {
    const rows = await this.deps.db
      .select()
      .from(videoGenJobs)
      .where(eq(videoGenJobs.dramaId, dramaId))
      .orderBy(desc(videoGenJobs.createdAt))
      .limit(limit)
    const synced = [...rows]
    await runWithConcurrency(
      rows.map((row, index) => ({ row, index })),
      2,
      async ({ row, index }) => {
        try {
          synced[index] = (await this.advanceJob(row.dramaId, row.id)) ?? row
        } catch (err) {
          console.error('[videogen] job advance failed:', err)
        }
      },
    )
    return synced.map(toDto)
  }

  async listRollPreviews(dramaId: string, { includeHistory = false } = {}): Promise<RollVideoPreview[]> {
    const rows = await this.deps.db
      .select({
        jobId: videoGenJobs.id,
        request: videoGenJobs.requestJson,
        assetIds: videoGenJobs.assetIdsJson,
        lastFrameAssetId: videoGenJobs.lastFrameAssetId,
        createdAt: videoGenJobs.createdAt,
      })
      .from(videoGenJobs)
      .where(and(eq(videoGenJobs.dramaId, dramaId), eq(videoGenJobs.status, 'succeeded')))
      .orderBy(desc(videoGenJobs.createdAt), desc(videoGenJobs.id))
    const previews: RollVideoPreview[] = []
    const seen = new Set<string>()
    for (const row of rows) {
      const request = row.request as PersistedRequest | null
      const videoAssetId = Array.isArray(row.assetIds) ? row.assetIds[0] : undefined
      if (!request || request.shotId || typeof videoAssetId !== 'string') continue
      const { rollId, sceneId } = request
      const key = rollId ? `roll:${rollId}` : sceneId ? `scene:${sceneId}` : null
      if (!key || (!includeHistory && seen.has(key))) continue
      seen.add(key)
      previews.push({
        ...(rollId ? { rollId } : { sceneId: sceneId! }),
        jobId: row.jobId,
        videoAssetId,
        lastFrameAssetId: row.lastFrameAssetId,
        createdAt: row.createdAt,
      })
    }
    return previews
  }

  async advanceRunningJobs(): Promise<number> {
    const now = Date.now()
    const rows = await this.deps.db
      .select()
      .from(videoGenJobs)
      .where(
        or(
          eq(videoGenJobs.status, 'preparing_subject'),
          eq(videoGenJobs.status, 'submitting_video'),
          and(
            eq(videoGenJobs.status, 'running'),
            isNotNull(videoGenJobs.providerTaskId),
            or(isNull(videoGenJobs.leaseUntil), lte(videoGenJobs.leaseUntil, now)),
          ),
          and(
            eq(videoGenJobs.status, 'running'),
            isNull(videoGenJobs.providerTaskId),
            lte(videoGenJobs.updatedAt, now - JOB_STALE_RUNNING_MS),
          ),
          and(eq(videoGenJobs.status, 'finalizing'), or(isNull(videoGenJobs.leaseUntil), lte(videoGenJobs.leaseUntil, now))),
        ),
      )
      .limit(50)
    await runWithConcurrency(rows, 2, async (row) => {
      try {
        await this.advanceJob(row.dramaId, row.id)
      } catch (err) {
        console.error('[videogen] job advance failed:', err)
      }
    })
    return rows.length
  }

  private async syncJobIfNeeded(row: JobRow): Promise<JobRow> {
    if (row.status !== 'running' || !row.providerTaskId) return row
    const now = Date.now()
    if (row.leaseUntil !== null && row.leaseUntil > now) return row
    const claimed = await this.deps.db
      .update(videoGenJobs)
      .set({ leaseUntil: now + JOB_POLL_TIMEOUT_MS, updatedAt: now })
      .where(
        and(
          eq(videoGenJobs.id, row.id),
          eq(videoGenJobs.status, 'running'),
          eq(videoGenJobs.providerTaskId, row.providerTaskId),
          or(isNull(videoGenJobs.leaseUntil), lte(videoGenJobs.leaseUntil, now)),
        ),
      )
      .returning({ id: videoGenJobs.id })
    if (claimed.length === 0) return (await this.getRow(row.dramaId, row.id)) ?? row

    const provider = this.jobProviderFor(row.provider)
    if (!provider) {
      await this.failRunningJob(row.id, 'PROVIDER_NOT_CONFIGURED', `provider "${row.provider}" is not configured`)
      return (await this.getRow(row.dramaId, row.id)) ?? row
    }

    try {
      const result: VideoGenResult = await withTimeout(
        provider.checkTask(row.providerTaskId),
        JOB_POLL_TIMEOUT_MS,
        `video provider "${row.provider}" poll timed out`,
      )
      if (result.kind === 'completed') {
        await this.finalizeJob(row.id, result)
      } else {
        await this.deps.db
          .update(videoGenJobs)
          .set({
            leaseUntil: null,
            errorCode: null,
            errorMessage: null,
            updatedAt: Date.now(),
          })
          .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'running')))
      }
    } catch (err) {
      await this.handlePollFailure(row, err)
    }
    return (await this.getRow(row.dramaId, row.id)) ?? row
  }

  private async recoverRunningWithoutTask(row: JobRow): Promise<JobRow> {
    const now = Date.now()
    if (row.updatedAt > now - JOB_STALE_RUNNING_MS) return row
    await this.failRunningJob(
      row.id,
      'SUBMIT_UNKNOWN',
      `provider "${row.provider}" may have accepted the job but no task id was recorded`,
    )
    return (await this.getRow(row.dramaId, row.id)) ?? row
  }

  private async recoverFinalizingJob(row: JobRow): Promise<JobRow> {
    const now = Date.now()
    if (row.leaseUntil !== null && row.leaseUntil > now) return row
    if (row.providerTaskId) {
      await this.deps.db
        .update(videoGenJobs)
        .set({ status: 'running', leaseUntil: now, updatedAt: now })
        .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'finalizing')))
    } else {
      await this.deps.db
        .update(videoGenJobs)
        .set({
          status: 'failed',
          leaseUntil: null,
          errorCode: 'FINALIZE_INTERRUPTED',
          errorMessage: 'finalization was interrupted; rerun the job',
          updatedAt: now,
        })
        .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'finalizing')))
    }
    return (await this.getRow(row.dramaId, row.id)) ?? row
  }

  private async handlePollFailure(row: JobRow, err: unknown): Promise<void> {
    const code = err instanceof JobTimeoutError
      ? 'PROVIDER_TIMEOUT'
      : isVideoGenError(err)
        ? err.code
        : 'PROVIDER_ERROR'
    const message = err instanceof Error ? err.message : String(err)
    const now = Date.now()
    const provider = this.jobProviderFor(row.provider)
    const publisher = provider?.referencePublisher ?? this.deps.config.referencePublisher
    if (
      provider &&
      publisher &&
      row.attempt < JOB_MAX_ATTEMPTS &&
      row.errorCode !== REFERENCE_URL_REFRESH_ERROR_CODE &&
      isExpiredReferenceMediaError(err)
    ) {
      const persisted = this.restoreJobRequest(row, provider)
      const caps = provider.capabilitiesFor?.(persisted.model) ?? provider.capabilities
      if (this.requiresPublishedMedia(caps, persisted)) {
        await this.deps.db
          .update(videoGenJobs)
          .set({
            status: 'submitting_video',
            providerTaskId: null,
            attempt: row.attempt + 1,
            leaseUntil: null,
            errorCode: REFERENCE_URL_REFRESH_ERROR_CODE,
            errorMessage: message,
            updatedAt: now,
          })
          .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'running')))
        return
      }
    }
    if (isTransientJobError(err) && row.attempt + 1 < JOB_MAX_ATTEMPTS) {
      await this.deps.db
        .update(videoGenJobs)
        .set({
          attempt: row.attempt + 1,
          leaseUntil: now + retryDelayMs(row.attempt + 1),
          errorCode: code,
          errorMessage: message,
          updatedAt: now,
        })
        .where(and(eq(videoGenJobs.id, row.id), eq(videoGenJobs.status, 'running')))
    } else {
      await this.failRunningJob(row.id, code, message)
    }
  }

  private async failRunningJob(jobId: string, code: string, message: string): Promise<void> {
    await this.deps.db
      .update(videoGenJobs)
      .set({
        status: 'failed',
        leaseUntil: null,
        errorCode: code,
        errorMessage: message,
        updatedAt: Date.now(),
      })
      .where(and(eq(videoGenJobs.id, jobId), eq(videoGenJobs.status, 'running')))
  }

  private async finalizeJob(
    jobId: string,
    result: { kind: 'completed'; videos: { data: Buffer; mimeType: string }[] },
  ): Promise<void> {
    const now = Date.now()
    const claimed = await this.deps.db
      .update(videoGenJobs)
      .set({ status: 'finalizing', leaseUntil: now + JOB_FINALIZE_LEASE_MS, updatedAt: now })
      .where(and(eq(videoGenJobs.id, jobId), eq(videoGenJobs.status, 'running')))
      .returning({ id: videoGenJobs.id })
    if (claimed.length === 0) return

    const row = (await this.deps.db.select().from(videoGenJobs).where(eq(videoGenJobs.id, jobId)))[0]
    if (!row) return

    try {
      const assetIds: string[] = []
      for (const [index, video] of result.videos.entries()) {
        const { assetId } = await storeAsset(
          { db: this.deps.db, storage: this.deps.storage },
          {
            dramaId: row.dramaId,
            type: 'shot_video',
            buffer: video.data,
            mimeType: video.mimeType,
            assetId: derivedAssetId(jobId, `video:${index}`),
          },
        )
        assetIds.push(assetId)
      }

      let lastFrameAssetId: string | undefined
      const firstVideo = result.videos[0]
      if (firstVideo) {
        const extractor = this.deps.config.frameExtractor ?? extractLastFrame
        const frame = await extractor(firstVideo.data).catch(() => null)
        if (frame) {
          const stored = await storeAsset(
            { db: this.deps.db, storage: this.deps.storage },
            {
              dramaId: row.dramaId,
              type: 'video_last_frame',
              buffer: frame,
              mimeType: 'image/jpeg',
              assetId: derivedAssetId(jobId, 'last-frame'),
            },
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
          leaseUntil: null,
          errorCode: null,
          errorMessage: null,
          updatedAt: Date.now(),
        })
        .where(and(eq(videoGenJobs.id, jobId), eq(videoGenJobs.status, 'finalizing')))
    } catch (err) {
      await this.deps.db
        .update(videoGenJobs)
        .set({
          status: 'failed',
          leaseUntil: null,
          errorCode: 'FINALIZE_ERROR',
          errorMessage: err instanceof Error ? err.message : String(err),
          updatedAt: Date.now(),
        })
        .where(and(eq(videoGenJobs.id, jobId), eq(videoGenJobs.status, 'finalizing')))
    }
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
