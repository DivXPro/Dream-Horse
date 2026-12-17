import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
import { composeCharacterAvatarPrompt, createId, hasCharacterPresentationLine, interactiveFrameSize, isDramaContentLanguage, STORYBOARD_PROMPT_TEXT } from '@dreamloom/script-core'
import type { DramaContentLanguage, ProductionShotId, ShotId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { resolveGenerationArtStyle, type ResolvedArtStyle } from '../art-styles.js'
import { AgentAttachmentService } from '../agent/attachments/service.js'
import { AgentAttachmentError, type AttachmentScope } from '../agent/attachments/types.js'
import { hasNativeFileSignature } from '@dreamloom/agent-runtime/agent/attachments/content'
import { readDefaultLook } from '../entities/looks.js'
import {
  AVATAR_COMPOSITION_NOTE,
  IMAGE_BRIEF_LABELS,
  STORYBOARD_SKETCH_CAMERA_ARROWS,
  STORYBOARD_SKETCH_PROMPT,
  composePromptLanguage,
} from '@dreamloom/agent-runtime/i18n/content-prompt'
import { imageGenJobs, assets, characters } from '../db/schema.js'
import { LOCAL_USER_ID } from '../identity.js'
import type { EventBus } from '../realtime/event-bus.js'
import type { AssetType } from '../storage/assets.js'
import { ASSET_TYPES, derivedAssetId, isAssetType, storeAsset } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import { readDramaSession } from '../storage/script.js'
import type { GenJobAdvancer } from '../genjobs.js'
import {
  JOB_FINALIZE_LEASE_MS,
  JOB_MAX_ATTEMPTS,
  JOB_POLL_TIMEOUT_MS,
  JOB_PROVIDER_TIMEOUT_MS,
  JOB_STALE_RUNNING_MS,
  JobTimeoutError,
  isTransientJobError,
  retryDelayMs,
  runWithConcurrency,
  withTimeout,
} from '../job-execution.js'
import { createEntityImageBindingApplier, parseEntityImageBinding } from './binding.js'
import type { EntityImageBinding } from './binding.js'
import { assertFrontCostumeIdle, CHARACTER_LOOK_SUBJECT_SCOPE, isCharacterLookBinding } from './character-look.js'
import { ImageGenError, isImageGenError } from './errors.js'
import type { ImageGenEnvConfig } from './index.js'
import type { ImageGenCapabilities, ImageGenMode, ImageGenRequest, ImageGenResult } from './types.js'

type ImageModelRequirements = { mode: ImageGenMode; references: number; outputs: number; mask: boolean }

function supportsImageRequest(capabilities: ImageGenCapabilities, required: ImageModelRequirements) {
  return capabilities.modes.includes(required.mode) &&
    capabilities.maxReferences >= required.references &&
    (capabilities.maxOutputs === undefined || capabilities.maxOutputs >= required.outputs) &&
    (capabilities.outputCounts === undefined || capabilities.outputCounts.includes(required.outputs)) &&
    (!required.mask || capabilities.supports.mask)
}

type JobRow = typeof imageGenJobs.$inferSelect
const jobChangeColumns = { id: imageGenJobs.id, dramaId: imageGenJobs.dramaId, status: imageGenJobs.status }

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
  const failed = row.status === 'failed'
  // Jobs are visible to the drama. Chat attachment IDs and scope stay internal.
  const { attachmentReferences: _private, ...request } = row.requestJson as PersistedRequest
  return {
    id: row.id,
    dramaId: row.dramaId,
    provider: row.provider,
    model: row.model,
    status: row.status,
    request,
    assetIds: (row.assetIdsJson as string[] | null) ?? null,
    error: failed && row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? '' } : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** Normalized request fields persisted on the job row (reference bytes stay out). */
type PersistedRequest = Omit<ImageGenRequest, 'references' | 'mask' | 'referenceUrls'> & {
  targetAssetType: AssetType
  referenceAssetIds: string[]
  attachmentReferences?: Pick<AttachmentScope, 'userId' | 'sessionId'> & { ids: string[] }
  maskAssetId?: string
  /** Web-side index key (characterId / setId / sceneId) for job lookup. */
  refId?: string
  /** Structured materials for the 分镜定稿/堪景 chains (audit + composition). */
  brief?: ImageBrief
  /** 剧目创作内容语言,决定 composer 字段标签与头像构图说明的语言。 */
  contentLanguage?: DramaContentLanguage
  /** The final prompt actually sent to the provider (after composition). */
  composedPrompt?: string
  /** 完成时由服务端回填的实体图片字段(见 binding.ts);分镜图等无绑定。 */
  binding?: EntityImageBinding
  threeViewReference?: 'avatar'
  entityGeneration?: { description: string; referenceAssetIds: string[] }
}

/**
 * Structured materials for image jobs — the roll storyboard (分镜定稿图) and
 * scouting chains assemble these web-side, the server composes the prompt.
 */
export type ImageBrief = {
  artStyle?: string
  set?: string
  characters?: string[]
  shots?: string[]
  /**
   * 参考图说明:与 referenceAssetIds 同序的标签(「布景「旧货码头」堪景图」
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
  const set = briefString(b['set'] ?? b['location'], 'set', BRIEF_NAME_MAX)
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
    ...(set !== undefined ? { set } : {}),
    ...(characters !== undefined ? { characters } : {}),
    ...(shots !== undefined ? { shots } : {}),
    ...(references !== undefined ? { references } : {}),
    ...(note !== undefined ? { note } : {}),
  }
}

/** Deterministic image-brief assembly: 风格 → 场景 → 角色 → 参考图说明 → 各镜一行 → 规划说明 → 内容. */
export function composeImageBrief(
  brief: ImageBrief,
  prompt: string,
  contentLanguage?: DramaContentLanguage,
): string {
  const labels = IMAGE_BRIEF_LABELS[composePromptLanguage(contentLanguage)]
  const lines: string[] = []
  if (brief.artStyle) lines.push(`${labels.artStyle}:${brief.artStyle}`)
  if (brief.set) lines.push(`${labels.set}:${brief.set}`)
  if (brief.characters && brief.characters.length > 0) {
    lines.push(`${labels.characters}:${brief.characters.join(composePromptLanguage(contentLanguage) === 'zh-CN' ? '、' : ', ')}`)
  }
  brief.references?.forEach((label, index) => {
    lines.push(`${labels.reference} ${index + 1}:${label}`)
  })
  brief.shots?.forEach((shot, index) => {
    lines.push(`${labels.shot} ${index + 1}:${shot}`)
  })
  if (brief.note) lines.push(`${labels.note}:${brief.note}`)
  lines.push(`${labels.content}:${prompt.trim()}`)
  return lines.join('\n')
}

const MODES: ImageGenMode[] = ['text_to_image', 'image_to_image', 'edit']

/** 每个剧目最多同时推进的图片任务数；其余任务保持 queued。 */
export const IMAGE_GEN_MAX_RUNNING_PER_DRAMA = 2

/**
 * 读取路由和后台 sweep 共享 Db。按 Db 串行化并发配额检查、角色造型任务的
 * 提交，以及三视图开始生成和回填时的依赖校验。
 */
const admissionLocks = new WeakMap<object, Promise<void>>()

async function withAdmissionLock<T>(db: Db, run: () => Promise<T>): Promise<T> {
  const previous = admissionLocks.get(db) ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolve) => {
    release = resolve
  })
  const tail = previous.then(() => current, () => current)
  admissionLocks.set(db, tail)
  await previous.catch(() => undefined)
  try {
    return await run()
  } finally {
    release()
    if (admissionLocks.get(db) === tail) admissionLocks.delete(db)
  }
}

/**
 * Image-generation job lifecycle.
 *
 * Jobs are persisted as `queued` and only reach a provider from the worker
 * path ({@link advanceRunningJobs}). Leases make concurrent workers/reads safe;
 * stale rows are requeued or failed instead of staying `running` forever.
 */
export class ImageGenService implements GenJobAdvancer {
  private applyBinding: ReturnType<typeof createEntityImageBindingApplier> | null

  constructor(
    private deps: { db: Db; storage: ObjectStorage; config: ImageGenEnvConfig; events?: EventBus; userId?: string },
  ) {
    // events 缺省时回填静默关闭(仅测试构造);生产两个装配点都须传入。
    this.applyBinding = deps.events
      ? createEntityImageBindingApplier({ db: deps.db, events: deps.events })
      : null
  }

  private publishChanges(rows: readonly Pick<JobRow, 'id' | 'dramaId' | 'status'>[]) {
    for (const { id, dramaId, status } of rows) {
      this.deps.events?.publish({
        type: 'entities.changed',
        dramaId,
        kinds: ['imageJobs'],
        sourceUserId: LOCAL_USER_ID,
        imageJob: { jobId: id, status },
      })
    }
  }

  private providerFor(name: string | undefined) {
    const id = name ?? this.deps.config.defaultProvider
    if (!id) throw new ImageGenError('PROVIDER_NOT_CONFIGURED', 'no image-gen provider is configured (no API keys set)')
    const provider = this.deps.config.providers.get(id)
    if (!provider) {
      if (this.deps.config.jobProviders?.has(id)) {
        throw new ImageGenError('PROVIDER_NOT_CONFIGURED', `provider "${id}" has no enabled image models`)
      }
      if (['openai', 'seedream', 'imagen', 'kling', 'minimax', 'higgsfield'].includes(id)) {
        throw new ImageGenError('PROVIDER_NOT_CONFIGURED', `provider "${id}" is not configured (missing API key)`)
      }
      throw new ImageGenError('INVALID_REQUEST', `unknown provider "${id}"`)
    }
    return provider
  }

  resolveModel(body: Record<string, unknown>, requirements?: ImageModelRequirements) {
    const providerId = typeof body['provider'] === 'string' ? body['provider'] : undefined
    const modelId = typeof body['model'] === 'string' ? body['model'] : undefined
    const { providers, defaultProvider, modelDefaults } = this.deps.config
    const useDefault = providerId === undefined && modelId === undefined
    const selection = useDefault
      ? requirements?.mode === 'edit'
        ? modelDefaults?.edit ?? modelDefaults?.generation
        : modelDefaults?.generation
      : undefined
    const provider = this.providerFor(providerId ?? selection?.provider)
    const model = modelId ?? selection?.model ?? provider.defaultModel
    if (provider.models && !provider.models.some(({ id }) => id === model)) {
      throw new ImageGenError('INVALID_REQUEST', `Model "${model}" is not enabled for provider "${provider.id}"`)
    }
    const capabilities = provider.capabilitiesFor?.(model) ?? provider.capabilities
    if (selection && requirements && requirements.mode !== 'edit' && !supportsImageRequest(capabilities, requirements)) {
      const generalDefault = defaultProvider ? providers.get(defaultProvider) : undefined
      for (const candidate of new Set([generalDefault, ...providers.values()])) {
        if (!candidate) continue
        const models = new Set([candidate.defaultModel, ...(candidate.models?.map(({ id }) => id) ?? [])])
        for (const id of models) {
          if (candidate.models && !candidate.models.some((entry) => entry.id === id)) continue
          const candidateCapabilities = candidate.capabilitiesFor?.(id) ?? candidate.capabilities
          if (supportsImageRequest(candidateCapabilities, requirements)) {
            return { provider: candidate, model: id, capabilities: candidateCapabilities }
          }
        }
      }
    }
    return { provider, model, capabilities }
  }

  private async assertThreeViewSource(
    dramaId: string, characterId: string, request: Pick<PersistedRequest, 'mode' | 'referenceAssetIds' | 'threeViewReference'>,
  ): Promise<void> {
    if (request.mode !== 'image_to_image') return
    let referenceId: string | null | undefined
    if (request.threeViewReference === 'avatar') {
      const [character] = await this.deps.db.select({ avatarAssetId: characters.avatarAssetId }).from(characters)
        .where(and(eq(characters.dramaId, dramaId), eq(characters.id, characterId)))
      referenceId = character?.avatarAssetId
    } else {
      await assertFrontCostumeIdle(this.deps.db, dramaId, characterId)
      const look = await readDefaultLook(this.deps.db, dramaId, characterId)
      referenceId = look?.assets.find((asset) => asset.role === 'reference')?.assetId
    }
    if (!referenceId || referenceId !== request.referenceAssetIds[0]) {
      throw new ImageGenError('REFERENCE_CHANGED', 'The character reference changed. Submit the three-view request again using the current reference.')
    }
  }

  async createJob(dramaId: string, body: unknown, {
    setImageStyle, threeViewReference, entityGeneration, attachmentScope,
  }: {
    setImageStyle?: ResolvedArtStyle | null
    threeViewReference?: PersistedRequest['threeViewReference']
    entityGeneration?: PersistedRequest['entityGeneration']
    attachmentScope?: Pick<AttachmentScope, 'userId' | 'sessionId'>
  } = {}): Promise<JobDto> {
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
    const requestedSize = {
      width: typeof sizeRaw?.width === 'number' ? sizeRaw.width : 1024,
      height: typeof sizeRaw?.height === 'number' ? sizeRaw.height : 1024,
    }
    if (Object.values(requestedSize).some((value) => value < 256 || value > 4096)) {
      throw new ImageGenError('INVALID_REQUEST', 'size.width/height must be within 256..4096')
    }
    const filmFrame = targetAssetType === 'storyboard_shot' || targetAssetType === 'production_shot' || targetAssetType === 'production_image'
    const script = filmFrame && (mode !== 'edit' || targetAssetType === 'storyboard_shot')
      ? await readDramaSession(this.deps.db, dramaId)
      : undefined
    const aspectRatio = mode !== 'edit' ? script?.getInteractiveAspectRatio() : undefined
    const frame = aspectRatio ? interactiveFrameSize(aspectRatio) : undefined
    const { width, height } = frame && requestedSize.width * frame.height !== requestedSize.height * frame.width
      ? frame
      : requestedSize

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
    let attachmentReferences: PersistedRequest['attachmentReferences']
    if (attachmentScope || b['referenceAttachmentIds'] !== undefined) {
      const ids = b['referenceAttachmentIds']
      if (!attachmentScope || !Array.isArray(ids) || ids.length === 0 || ids.length > BRIEF_REFERENCES_MAX ||
          ids.some((id) => typeof id !== 'string' || id.length === 0 || id.length > 100)) {
        throw new ImageGenError('INVALID_REQUEST', 'referenceAttachmentIds requires a scoped chat session and valid attachment IDs')
      }
      const shotBinding = (binding?.entity === 'shot' && targetAssetType === 'storyboard_shot') ||
        (binding?.entity === 'productionShot' && targetAssetType === 'production_shot')
      if (mode !== 'image_to_image' || !shotBinding || referenceMissingPolicy !== undefined) {
        throw new ImageGenError('INVALID_REQUEST', 'chat references require a bound storyboard image generation job')
      }
      attachmentReferences = { ...attachmentScope, ids }
    }
    if (binding && 'field' in binding && binding.expectedAssetId !== undefined && (
      mode !== 'edit' || referenceAssetIds[0] !== binding.expectedAssetId || referenceMissingPolicy !== undefined
    )) {
      throw new ImageGenError('INVALID_REQUEST', 'An image edit must use binding.expectedAssetId as its first reference')
    }
    if (mode === 'image_to_image' && isCharacterLookBinding(binding) && binding.lookAssetRole === 'three_view' && threeViewReference === undefined) {
      await assertFrontCostumeIdle(this.deps.db, dramaId, binding.entityId)
    }
    if (b['contentLanguage'] !== undefined && !isDramaContentLanguage(b['contentLanguage'])) {
      throw new ImageGenError('INVALID_REQUEST', 'contentLanguage must be a supported language')
    }
    let stageAssetId: string | undefined
    if ((binding?.entity === 'shot' && targetAssetType === 'storyboard_shot') ||
        (binding?.entity === 'productionShot' && targetAssetType === 'production_shot')) {
      const shot = binding.entity === 'shot'
        ? script?.getShot(binding.entityId as ShotId)
        : script?.getProductionShot(binding.entityId as ProductionShotId)
      if (shot && shot.sceneId !== binding.sceneId) {
        throw new ImageGenError('INVALID_REQUEST', 'binding.sceneId does not match the shot')
      }
      if (shot && mode !== 'edit') {
        stageAssetId = shot.stageReferenceAssetId
        binding.expectedStageReferenceAssetId = stageAssetId ?? null
        if (!stageAssetId && referenceAssetIds.length && script) {
          const stills = new Set(script.getProductionRollsByScene(shot.sceneId).flatMap((roll) =>
            (roll.imageNodes ?? []).flatMap((node) => node.sourceStageId && node.imageAssetId ? [node.imageAssetId] : [])))
          stageAssetId = referenceAssetIds.find((assetId) => stills.has(assetId))
        }
      }
    }
    const contentLanguage = (b['contentLanguage'] as DramaContentLanguage | undefined) ?? (stageAssetId ? script?.getContentLanguage() : undefined)
    const promptLanguage = composePromptLanguage(contentLanguage)
    const attachmentCount = attachmentReferences?.ids.length ?? 0
    const stageModel = stageAssetId ? this.resolveModel(b, {
      mode: 'image_to_image', references: attachmentCount + 1, outputs: n, mask: maskAssetId !== undefined,
    }) : undefined
    if (stageAssetId && stageModel) {
      mode = 'image_to_image'
      const text = STORYBOARD_PROMPT_TEXT[promptLanguage]
      const labels = brief?.references ?? []
      const fallbackLabel = IMAGE_BRIEF_LABELS[promptLanguage].reference
      const extra = referenceAssetIds.flatMap((assetId, index) => assetId === stageAssetId ? [] : [{
        assetId, label: labels[attachmentCount + index] ?? fallbackLabel,
      }]).slice(0, Math.max(0, Math.min(stageModel.capabilities.maxReferences, BRIEF_REFERENCES_MAX) - attachmentCount - 1))
      referenceAssetIds = [stageAssetId, ...extra.map(({ assetId }) => assetId)]
      brief = {
        ...brief,
        references: [
          ...Array.from({ length: attachmentCount }, (_, index) => labels[index] ?? fallbackLabel),
          text.stageReference, ...extra.map(({ label }) => label),
        ],
      }
    }
    let rawPrompt = b['prompt'] as string
    // Avatar and card flows share one server-side prompt source: appearance only.
    if (
      targetAssetType === 'character_avatar' &&
      !entityGeneration &&
      mode !== 'edit' &&
      binding?.entity === 'character' &&
      binding.field === 'avatarAssetId'
    ) {
      const [character] = await this.deps.db.select({
        name: characters.name,
        appearance: characters.appearance,
      }).from(characters).where(and(
        eq(characters.dramaId, dramaId),
        eq(characters.id, binding.entityId),
      ))
      if (character) {
        rawPrompt = composeCharacterAvatarPrompt(character)
        brief = undefined
      }
    }

    // Validate reference assets before queuing. The worker reads the bytes again.
    const keptReferenceIndexes: number[] = []
    let missingReferenceCount = 0
    const cardGeneration = mode === 'image_to_image' &&
      (binding?.entity === 'character' || binding?.entity === 'set' || binding?.entity === 'prop')
    for (const [index, assetId] of referenceAssetIds.entries()) {
      const row = (await this.deps.db.select().from(assets).where(and(eq(assets.id, assetId), eq(assets.dramaId, dramaId))))[0]
      if ((cardGeneration || (filmFrame && mode === 'image_to_image')) && row && !row.mimeType.startsWith('image/')) {
        throw new ImageGenError('INVALID_REQUEST', `reference asset is not an image: ${assetId}`)
      }
      const data = row ? await this.deps.storage.get(assetId) : null
      if (!row || data === null) {
        if (referenceMissingPolicy !== 'skip' || assetId === stageAssetId) {
          if (!row) throw new ImageGenError('INVALID_REQUEST', `reference asset not found: ${assetId}`)
          throw new ImageGenError('INVALID_REQUEST', `reference asset file missing: ${assetId}`)
        }
        missingReferenceCount += 1
        continue
      }
      keptReferenceIndexes.push(index)
    }
    if (missingReferenceCount > 0) {
      referenceAssetIds = keptReferenceIndexes.map((index) => referenceAssetIds[index]!)
      const priorLabels = brief?.references
      const labels = priorLabels
        ? [
            ...priorLabels.slice(0, attachmentCount),
            ...keptReferenceIndexes.map((index) => priorLabels[attachmentCount + index]).filter((label): label is string => label !== undefined),
          ]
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

    const referenceCount = referenceAssetIds.length + (attachmentReferences?.ids.length ?? 0)
    const { provider, model, capabilities } = stageModel ?? this.resolveModel(b, {
      mode, references: referenceCount, outputs: n, mask: maskAssetId !== undefined,
    })
    if (capabilities.maxOutputs !== undefined && n > capabilities.maxOutputs) {
      throw new ImageGenError('INVALID_REQUEST', `The selected image model supports a maximum of ${capabilities.maxOutputs} outputs per request`)
    }
    if (capabilities.outputCounts && !capabilities.outputCounts.includes(n)) {
      throw new ImageGenError('INVALID_REQUEST', `The selected image model supports these output counts: ${capabilities.outputCounts.join(', ')}`)
    }
    if (!capabilities.modes.includes(mode)) {
      throw new ImageGenError('INVALID_REQUEST', `provider "${provider.id}" does not support mode "${mode}"`)
    }
    if (referenceCount > capabilities.maxReferences) {
      throw new ImageGenError('INVALID_REQUEST', `provider "${provider.id}" accepts at most ${capabilities.maxReferences} reference images`)
    }
    if (maskAssetId && !capabilities.supports.mask) {
      throw new ImageGenError('INVALID_REQUEST', `provider "${provider.id}" does not support masks`)
    }
    if (attachmentReferences) await this.readAttachmentReferences(dramaId, attachmentReferences)

    const artStyle = setImageStyle !== undefined
      ? setImageStyle
      : mode !== 'edit' || brief?.artStyle !== undefined
        ? await resolveGenerationArtStyle(this.deps.db, dramaId, 'image', {
          value: brief?.artStyle,
          rollId: binding?.entity === 'productionImage' ? binding.rollId : undefined,
          productionShotId: binding?.entity === 'productionShot' ? binding.entityId : undefined,
          language: contentLanguage,
        })
        : undefined
    const compositionBrief = artStyle && setImageStyle === undefined
      ? { ...brief, artStyle: artStyle.name }
      : brief
    let composedPrompt = compositionBrief ? composeImageBrief(compositionBrief, rawPrompt, contentLanguage) : undefined
    if (artStyle?.prompt) composedPrompt = `${composedPrompt ?? rawPrompt.trim()}\n${artStyle.prompt}`
    if (targetAssetType === 'character_avatar' && mode !== 'edit' && !hasCharacterPresentationLine(rawPrompt)) {
      composedPrompt = `${composedPrompt ?? rawPrompt.trim()}\n${AVATAR_COMPOSITION_NOTE[promptLanguage]}`
    } else if (targetAssetType === 'character_styling' && mode === 'image_to_image' && isCharacterLookBinding(binding)) {
      // Put the scope first so providers with shorter prompt limits keep it.
      composedPrompt = `${CHARACTER_LOOK_SUBJECT_SCOPE[promptLanguage]}\n${composedPrompt ?? rawPrompt.trim()}`
    } else if (targetAssetType === 'storyboard_shot') {
      const sceneId = binding?.entity === 'shot' ? binding.sceneId : undefined
      const sketchEnabled = sceneId === undefined || script?.isSceneStoryboardSketchEnabled(sceneId)
      if (sketchEnabled) {
        composedPrompt = `${composedPrompt ?? rawPrompt.trim()}\n${STORYBOARD_SKETCH_PROMPT[promptLanguage]}`
        if (sceneId !== undefined && mode !== 'edit') {
          composedPrompt = `${composedPrompt}\n${STORYBOARD_SKETCH_CAMERA_ARROWS[promptLanguage]}`
        }
      }
    }
    if (stageAssetId) {
      composedPrompt = `${STORYBOARD_PROMPT_TEXT[promptLanguage].stageInstruction(attachmentCount + 1)}\n${composedPrompt ?? rawPrompt.trim()}`
    }
    let mask: { mimeType: string; data: Buffer } | undefined
    if (maskAssetId) {
      const row = (await this.deps.db.select().from(assets).where(and(eq(assets.id, maskAssetId), eq(assets.dramaId, dramaId))))[0]
      if (!row) throw new ImageGenError('INVALID_REQUEST', `mask asset not found: ${maskAssetId}`)
      const data = await this.deps.storage.get(maskAssetId)
      if (data === null) throw new ImageGenError('INVALID_REQUEST', `mask asset file missing: ${maskAssetId}`)
      mask = { mimeType: row.mimeType, data }
    }
    const persisted: PersistedRequest = {
      ...(model ? { model } : {}),
      prompt: rawPrompt,
      ...(negativePrompt ? { negativePrompt } : {}),
      mode,
      size: { width, height },
      targetAssetType,
      referenceAssetIds,
      ...(attachmentReferences ? { attachmentReferences } : {}),
      ...(maskAssetId ? { maskAssetId } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(quality ? { quality } : {}),
      n,
      options,
      ...(refId ? { refId } : {}),
      ...(brief ? { brief } : {}),
      ...(contentLanguage ? { contentLanguage } : {}),
      ...(composedPrompt !== undefined ? { composedPrompt } : {}),
      ...(binding ? { binding } : {}),
      ...(threeViewReference ? { threeViewReference } : {}),
      ...(entityGeneration ? { entityGeneration } : {}),
    }

    const enqueue = async () => {
      const now = Date.now()
      return this.deps.db.insert(imageGenJobs).values({
        id: createId('imgjob'),
        dramaId,
        editReferenceUserId: mode === 'edit' && referenceAssetIds.length > 1 ? this.deps.userId : null,
        provider: provider.id,
        model: model ?? null,
        status: 'queued',
        attempt: 0,
        leaseUntil: now,
        requestJson: persisted,
        createdAt: now,
        updatedAt: now,
      }).returning()
    }
    const created = isCharacterLookBinding(binding)
      ? await withAdmissionLock(this.deps.db, async () => {
          if (binding.lookAssetRole === 'three_view') await this.assertThreeViewSource(dramaId, binding.entityId, persisted)
          return enqueue()
        })
      : await enqueue()
    this.publishChanges(created)
    return toDto(created[0]!)
  }

  /** Read one job. Running/finalizing jobs may advance one guarded step. */
  async getJob(dramaId: string, jobId: string): Promise<JobDto | null> {
    const row = await this.getRow(dramaId, jobId)
    if (!row) return null
    if (row.status === 'running' || row.status === 'finalizing') {
      return toDto(await this.advanceJob(row))
    }
    return toDto(row)
  }

  /** Recent jobs for a drama; active jobs get one guarded advance each. */
  async listJobs(dramaId: string, limit: number): Promise<JobDto[]> {
    const rows = await this.deps.db
      .select()
      .from(imageGenJobs)
      .where(eq(imageGenJobs.dramaId, dramaId))
      .orderBy(desc(imageGenJobs.createdAt))
      .limit(limit)
    const synced = [...rows]
    await runWithConcurrency(
      rows
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => row.status === 'running' || row.status === 'finalizing'),
      2,
      async ({ row, index }) => {
        try {
          synced[index] = await this.advanceJob(row)
        } catch (err) {
          console.error('[imagegen] job advance failed:', err)
        }
      },
    )
    return synced.map(toDto)
  }

  /** Read-only reconciliation for realtime clients. The history cap never drops active jobs. */
  async snapshotJobs(dramaId: string, historyLimit: number): Promise<JobDto[]> {
    const recent = this.deps.db.select({ id: imageGenJobs.id }).from(imageGenJobs)
      .where(and(eq(imageGenJobs.dramaId, dramaId), inArray(imageGenJobs.status, ['succeeded', 'failed'])))
      .orderBy(desc(imageGenJobs.updatedAt), desc(imageGenJobs.id))
      .limit(historyLimit)
    const rows = await this.deps.db.select().from(imageGenJobs)
      .where(and(
        eq(imageGenJobs.dramaId, dramaId),
        or(inArray(imageGenJobs.status, ['queued', 'running', 'finalizing']), inArray(imageGenJobs.id, recent)),
      ))
      .orderBy(desc(imageGenJobs.createdAt), desc(imageGenJobs.id))
    return rows.map(toDto)
  }

  async advanceRunningJobs(): Promise<number> {
    const now = Date.now()
    const activeRows = await this.deps.db
      .select()
      .from(imageGenJobs)
      .where(
        or(
          and(
            eq(imageGenJobs.status, 'running'),
            isNotNull(imageGenJobs.providerTaskId),
            or(isNull(imageGenJobs.leaseUntil), lte(imageGenJobs.leaseUntil, now)),
          ),
          and(
            eq(imageGenJobs.status, 'running'),
            isNull(imageGenJobs.providerTaskId),
            lte(imageGenJobs.updatedAt, now - JOB_STALE_RUNNING_MS),
          ),
          and(eq(imageGenJobs.status, 'finalizing'), or(isNull(imageGenJobs.leaseUntil), lte(imageGenJobs.leaseUntil, now))),
        ),
      )
      .orderBy(asc(imageGenJobs.createdAt), asc(imageGenJobs.id))
      .limit(50)
    await runWithConcurrency(activeRows, 2, async (row) => {
      try {
        await this.advanceJob(row)
      } catch (err) {
        console.error('[imagegen] job advance failed:', err)
      }
    })

    const queuedRows = await this.deps.db
      .select()
      .from(imageGenJobs)
      .where(
        and(
          eq(imageGenJobs.status, 'queued'),
          or(isNull(imageGenJobs.leaseUntil), lte(imageGenJobs.leaseUntil, now)),
        ),
      )
      .orderBy(asc(imageGenJobs.createdAt), asc(imageGenJobs.id))
      .limit(200)
    const claimed = await this.claimQueuedJobs(queuedRows)
    await runWithConcurrency(claimed, IMAGE_GEN_MAX_RUNNING_PER_DRAMA, async (row) => {
      try {
        await this.executeClaimedJob(row)
      } catch (err) {
        console.error('[imagegen] job start failed:', err)
      }
    })
    return activeRows.length + claimed.length
  }

  private async advanceJob(row: JobRow): Promise<JobRow> {
    if (row.status === 'running' && row.providerTaskId) return this.pollRunningJob(row)
    if (row.status === 'running') return this.recoverRunningWithoutTask(row)
    if (row.status === 'finalizing') return this.recoverFinalizingJob(row)
    return row
  }

  private async claimQueuedJobs(rows: JobRow[]): Promise<JobRow[]> {
    if (rows.length === 0) return []
    return withAdmissionLock(this.deps.db, async () => {
      const byDrama = new Map<string, JobRow[]>()
      for (const row of rows) {
        const group = byDrama.get(row.dramaId)
        if (group) group.push(row)
        else byDrama.set(row.dramaId, [row])
      }
      const claimed: JobRow[] = []
      for (const [dramaId, group] of byDrama) {
        const running = await this.deps.db
          .select({ id: imageGenJobs.id })
          .from(imageGenJobs)
          .where(and(eq(imageGenJobs.dramaId, dramaId), eq(imageGenJobs.status, 'running')))
        let available = Math.max(0, IMAGE_GEN_MAX_RUNNING_PER_DRAMA - running.length)
        for (const row of group) {
          if (available === 0) break
          const next = await this.claimQueuedJob(row)
          if (!next) continue
          claimed.push(next)
          available -= 1
        }
      }
      return claimed
    })
  }

  private async claimQueuedJob(row: JobRow): Promise<JobRow | null> {
    const now = Date.now()
    const claimed = await this.deps.db
      .update(imageGenJobs)
      .set({
        status: 'running',
        attempt: row.attempt + 1,
        leaseUntil: now + JOB_PROVIDER_TIMEOUT_MS,
        errorCode: null,
        errorMessage: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(imageGenJobs.id, row.id),
          eq(imageGenJobs.status, 'queued'),
          or(isNull(imageGenJobs.leaseUntil), lte(imageGenJobs.leaseUntil, now)),
        ),
      )
      .returning()
    this.publishChanges(claimed)
    return claimed[0] ?? null
  }

  private async executeClaimedJob(row: JobRow): Promise<JobRow> {
    const provider = this.deps.config.providers.get(row.provider) ?? this.deps.config.jobProviders?.get(row.provider)
    if (!provider) {
      await this.failRunningJob(row.id, 'PROVIDER_NOT_CONFIGURED', `provider "${row.provider}" is not configured`)
      return (await this.getRow(row.dramaId, row.id)) ?? row
    }

    const persisted = row.requestJson as PersistedRequest
    let request: ImageGenRequest
    let threeViewCharacterId: string | undefined
    try {
      const binding = parseEntityImageBinding(persisted.binding)
      if (isCharacterLookBinding(binding) && binding.lookAssetRole === 'three_view') {
        threeViewCharacterId = binding.entityId
        await this.assertThreeViewSource(row.dramaId, threeViewCharacterId, persisted)
      }
      request = await this.restoreRequest(row.dramaId, persisted)
    } catch (err) {
      await this.failRunningJob(
        row.id,
        isImageGenError(err) ? err.code : 'INVALID_REQUEST',
        err instanceof Error ? err.message : String(err),
      )
      return (await this.getRow(row.dramaId, row.id)) ?? row
    }

    try {
      const startProvider = () => ({ completion: withTimeout(
        provider.generate({ ...request, idempotencyKey: row.id }), JOB_PROVIDER_TIMEOUT_MS, `image provider "${row.provider}" timed out`,
      ) })
      const { completion } = threeViewCharacterId === undefined
        ? startProvider()
        : await withAdmissionLock(this.deps.db, async () => {
            await this.assertThreeViewSource(row.dramaId, threeViewCharacterId, persisted)
            // Release the admission lock as soon as the provider call has started.
            return startProvider()
          })
      const result = await completion
      if (result.kind === 'pending') {
        await this.deps.db
          .update(imageGenJobs)
          .set({
            providerTaskId: result.providerTaskId,
            leaseUntil: null,
            updatedAt: Date.now(),
          })
          .where(and(eq(imageGenJobs.id, row.id), eq(imageGenJobs.status, 'running')))
      } else {
        await this.finalizeJob(row.id, result)
      }
    } catch (err) {
      await this.handleStartFailure(row.id, row.attempt, err)
    }
    return (await this.getRow(row.dramaId, row.id)) ?? row
  }

  private async pollRunningJob(row: JobRow): Promise<JobRow> {
    const now = Date.now()
    if (row.leaseUntil !== null && row.leaseUntil > now) return row
    const claimed = await this.deps.db
      .update(imageGenJobs)
      .set({ leaseUntil: now + JOB_POLL_TIMEOUT_MS, updatedAt: now })
      .where(
        and(
          eq(imageGenJobs.id, row.id),
          eq(imageGenJobs.status, 'running'),
          eq(imageGenJobs.providerTaskId, row.providerTaskId!),
          or(isNull(imageGenJobs.leaseUntil), lte(imageGenJobs.leaseUntil, now)),
        ),
      )
      .returning({ id: imageGenJobs.id })
    if (claimed.length === 0) return (await this.getRow(row.dramaId, row.id)) ?? row

    const provider = this.deps.config.providers.get(row.provider) ?? this.deps.config.jobProviders?.get(row.provider)
    if (!provider?.checkTask) {
      await this.failRunningJob(row.id, 'PROVIDER_ERROR', `provider "${row.provider}" cannot poll async tasks`)
      return (await this.getRow(row.dramaId, row.id)) ?? row
    }

    try {
      const result: ImageGenResult = await withTimeout(
        provider.checkTask(row.providerTaskId!),
        JOB_POLL_TIMEOUT_MS,
        `image provider "${row.provider}" poll timed out`,
      )
      if (result.kind === 'completed') {
        await this.finalizeJob(row.id, result)
      } else {
        await this.deps.db
          .update(imageGenJobs)
          .set({
            leaseUntil: null,
            errorCode: null,
            errorMessage: null,
            updatedAt: Date.now(),
          })
          .where(and(eq(imageGenJobs.id, row.id), eq(imageGenJobs.status, 'running')))
      }
    } catch (err) {
      await this.handlePollFailure(row.id, row.attempt, err)
    }
    return (await this.getRow(row.dramaId, row.id)) ?? row
  }

  private async recoverRunningWithoutTask(row: JobRow): Promise<JobRow> {
    const now = Date.now()
    if (row.updatedAt > now - JOB_STALE_RUNNING_MS) return row
    const provider = this.deps.config.providers.get(row.provider) ?? this.deps.config.jobProviders?.get(row.provider)
    if (provider?.capabilities.execution === 'async') {
      await this.failRunningJob(
        row.id,
        'SUBMIT_UNKNOWN',
        `provider "${row.provider}" may have accepted the job but no task id was recorded`,
      )
    } else if (row.attempt >= JOB_MAX_ATTEMPTS) {
      await this.failRunningJob(row.id, 'JOB_STALLED', 'generation stopped before producing a result')
    } else {
      const requeued = await this.deps.db
        .update(imageGenJobs)
        .set({
          status: 'queued',
          leaseUntil: now + retryDelayMs(row.attempt),
          errorCode: 'JOB_RETRY',
          errorMessage: 'generation was interrupted; requeued',
          updatedAt: now,
        })
        .where(
          and(
            eq(imageGenJobs.id, row.id),
            eq(imageGenJobs.status, 'running'),
            isNull(imageGenJobs.providerTaskId),
          ),
        )
        .returning(jobChangeColumns)
      this.publishChanges(requeued)
    }
    return (await this.getRow(row.dramaId, row.id)) ?? row
  }

  private async recoverFinalizingJob(row: JobRow): Promise<JobRow> {
    const now = Date.now()
    if (row.leaseUntil !== null && row.leaseUntil > now) return row
    if (row.providerTaskId) {
      const resumed = await this.deps.db
        .update(imageGenJobs)
        .set({ status: 'running', leaseUntil: now, updatedAt: now })
        .where(and(eq(imageGenJobs.id, row.id), eq(imageGenJobs.status, 'finalizing')))
        .returning(jobChangeColumns)
      this.publishChanges(resumed)
    } else {
      const failed = await this.deps.db
        .update(imageGenJobs)
        .set({
          status: 'failed',
          leaseUntil: null,
          errorCode: 'FINALIZE_INTERRUPTED',
          errorMessage: 'finalization was interrupted; rerun the job',
          updatedAt: now,
        })
        .where(and(eq(imageGenJobs.id, row.id), eq(imageGenJobs.status, 'finalizing')))
        .returning(jobChangeColumns)
      this.publishChanges(failed)
    }
    return (await this.getRow(row.dramaId, row.id)) ?? row
  }

  private async handleStartFailure(jobId: string, attempt: number, err: unknown): Promise<void> {
    const code = err instanceof JobTimeoutError
      ? 'PROVIDER_TIMEOUT'
      : isImageGenError(err)
        ? err.code
        : 'PROVIDER_ERROR'
    const message = err instanceof Error ? err.message : String(err)
    const now = Date.now()
    if (isTransientJobError(err) && attempt < JOB_MAX_ATTEMPTS) {
      const requeued = await this.deps.db
        .update(imageGenJobs)
        .set({
          status: 'queued',
          leaseUntil: now + retryDelayMs(attempt),
          errorCode: code,
          errorMessage: message,
          updatedAt: now,
        })
        .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.status, 'running')))
        .returning(jobChangeColumns)
      this.publishChanges(requeued)
    } else {
      await this.failRunningJob(jobId, code, message)
    }
  }

  private async handlePollFailure(jobId: string, attempt: number, err: unknown): Promise<void> {
    const code = err instanceof JobTimeoutError
      ? 'PROVIDER_TIMEOUT'
      : isImageGenError(err)
        ? err.code
        : 'PROVIDER_ERROR'
    const message = err instanceof Error ? err.message : String(err)
    const now = Date.now()
    if (isTransientJobError(err) && attempt + 1 < JOB_MAX_ATTEMPTS) {
      await this.deps.db
        .update(imageGenJobs)
        .set({
          attempt: attempt + 1,
          leaseUntil: now + retryDelayMs(attempt + 1),
          errorCode: code,
          errorMessage: message,
          updatedAt: now,
        })
        .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.status, 'running')))
    } else {
      await this.failRunningJob(jobId, code, message)
    }
  }

  private async failRunningJob(jobId: string, code: string, message: string): Promise<void> {
    const failed = await this.deps.db
      .update(imageGenJobs)
      .set({
        status: 'failed',
        leaseUntil: null,
        errorCode: code,
        errorMessage: message,
        updatedAt: Date.now(),
      })
      .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.status, 'running')))
      .returning(jobChangeColumns)
    this.publishChanges(failed)
  }

  private async readAttachmentReferences(
    dramaId: string,
    { ids, userId, sessionId }: NonNullable<PersistedRequest['attachmentReferences']>,
  ): Promise<ImageGenRequest['references']> {
    const service = new AgentAttachmentService(this.deps)
    const references: { mimeType: string; data: Buffer }[] = []
    for (const id of ids) {
      try {
        const { attachment: { mimeType }, data } = await service.read({ dramaId, userId, sessionId }, id)
        if (!mimeType.startsWith('image/') || !hasNativeFileSignature(mimeType, data)) {
          throw new ImageGenError('INVALID_REQUEST', 'reference attachment is not a valid image')
        }
        references.push({ mimeType, data })
      } catch (error) {
        if (error instanceof AgentAttachmentError) throw new ImageGenError('INVALID_REQUEST', error.message)
        throw error
      }
    }
    return references
  }

  private async restoreRequest(dramaId: string, persisted: PersistedRequest): Promise<ImageGenRequest> {
    const references = persisted.attachmentReferences
      ? await this.readAttachmentReferences(dramaId, persisted.attachmentReferences)
      : []
    for (const assetId of persisted.referenceAssetIds) {
      const row = (await this.deps.db.select().from(assets).where(and(eq(assets.id, assetId), eq(assets.dramaId, dramaId))))[0]
      const data = row ? await this.deps.storage.get(assetId) : null
      if (!row || data === null) {
        throw new ImageGenError('INVALID_REQUEST', `reference asset unavailable: ${assetId}`)
      }
      references.push({ mimeType: row.mimeType, data })
    }

    let mask: { mimeType: string; data: Buffer } | undefined
    if (persisted.maskAssetId) {
      const row = (await this.deps.db.select().from(assets).where(and(eq(assets.id, persisted.maskAssetId), eq(assets.dramaId, dramaId))))[0]
      const data = row ? await this.deps.storage.get(persisted.maskAssetId) : null
      if (!row || data === null) {
        throw new ImageGenError('INVALID_REQUEST', `mask asset unavailable: ${persisted.maskAssetId}`)
      }
      mask = { mimeType: row.mimeType, data }
    }

    const referenceUrls = this.deps.config.publicBaseUrl && !persisted.attachmentReferences
      ? persisted.referenceAssetIds.map(
          (id) => `${this.deps.config.publicBaseUrl}/api/dramas/${encodeURIComponent(dramaId)}/assets/${id}`,
        )
      : undefined

    return {
      ...(persisted.model ? { model: persisted.model } : {}),
      prompt: persisted.composedPrompt ?? persisted.prompt,
      ...(persisted.negativePrompt ? { negativePrompt: persisted.negativePrompt } : {}),
      mode: persisted.mode,
      size: persisted.size,
      references,
      ...(mask ? { mask } : {}),
      ...(persisted.seed !== undefined ? { seed: persisted.seed } : {}),
      ...(persisted.quality ? { quality: persisted.quality } : {}),
      n: persisted.n,
      options: persisted.options,
      ...(referenceUrls ? { referenceUrls } : {}),
    }
  }

  private async finalizeJob(
    jobId: string,
    result: { kind: 'completed'; images: { data: Buffer; mimeType: string }[] },
  ): Promise<void> {
    const now = Date.now()
    const claimed = await this.deps.db
      .update(imageGenJobs)
      .set({ status: 'finalizing', leaseUntil: now + JOB_FINALIZE_LEASE_MS, updatedAt: now })
      .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.status, 'running')))
      .returning()
    const row = claimed[0]
    if (!row) return
    this.publishChanges(claimed)
    const persisted = row.requestJson as PersistedRequest
    const targetType = persisted.targetAssetType

    try {
      const assetIds: string[] = []
      for (const [index, image] of result.images.entries()) {
        const { assetId } = await storeAsset(
          { db: this.deps.db, storage: this.deps.storage },
          {
            dramaId: row.dramaId,
            type: targetType,
            buffer: image.data,
            mimeType: image.mimeType,
            assetId: derivedAssetId(jobId, `image:${index}`),
          },
        )
        assetIds.push(assetId)
      }
      const binding = parseEntityImageBinding(persisted.binding)
      const firstAsset = assetIds[0]
      const applyResultBinding = async () => {
        if (binding && firstAsset && this.applyBinding) {
          const threeViewReferenceId = isCharacterLookBinding(binding) && binding.lookAssetRole === 'three_view' && persisted.mode === 'image_to_image'
            ? persisted.referenceAssetIds[0]
            : undefined
          await this.applyBinding(row.dramaId, binding, firstAsset, 'generation', {
            alternatives: assetIds.slice(1),
            ...(threeViewReferenceId ? { expectedLookReference: {
              source: persisted.threeViewReference ?? 'reference', assetId: threeViewReferenceId,
            } } : {}),
          })
        }
      }
      const isLookImage = isCharacterLookBinding(binding)
      if (isLookImage) {
        if (binding.lookAssetRole === 'three_view') {
          await withAdmissionLock(this.deps.db, async () => {
            await this.assertThreeViewSource(row.dramaId, binding.entityId, persisted)
            await applyResultBinding()
          })
        } else {
          // Keep the front job finalizing until the new reference is visible to the three-view worker.
          await applyResultBinding()
        }
      }
      const finished = await this.deps.db
        .update(imageGenJobs)
        .set({
          status: 'succeeded',
          assetIdsJson: assetIds,
          leaseUntil: null,
          errorCode: null,
          errorMessage: null,
          updatedAt: Date.now(),
        })
        .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.status, 'finalizing')))
        .returning(jobChangeColumns)
      if (finished.length === 0) return

      if (!isLookImage) {
        try {
          await applyResultBinding()
        } catch (err) {
          console.error('[imagegen] binding apply failed:', err)
        }
      }
      // Notify after the entity binding has been attempted so a success refresh
      // can read the newly assigned asset from the server.
      this.publishChanges(finished)
    } catch (err) {
      const failed = await this.deps.db
        .update(imageGenJobs)
        .set({
          status: 'failed',
          leaseUntil: null,
          errorCode: isImageGenError(err) ? err.code : 'FINALIZE_ERROR',
          errorMessage: err instanceof Error ? err.message : String(err),
          updatedAt: Date.now(),
        })
        .where(and(eq(imageGenJobs.id, jobId), eq(imageGenJobs.status, 'finalizing')))
        .returning(jobChangeColumns)
      this.publishChanges(failed)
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
