import { z } from 'zod'
import { InteractiveProjectSnapshotSchema } from './interactive-project.js'

// ─── Branded identifiers ────────────────────────────────────────────────────
//
// Lightweight nominal branding: a plain string literal is assignable to any of
// these (handy for fixtures), but two distinct brands are not interchangeable
// (handy for preventing scene/block/entity ID mix-ups). The brand is optional
// at runtime; it exists only in the type system.

declare const __brand: unique symbol
type Brand<T extends string> = string & { readonly [__brand]?: T }

export type DramaId = Brand<'DramaId'>
export type EpisodeId = Brand<'EpisodeId'>
export type SceneId = Brand<'SceneId'>
export type BlockId = Brand<'BlockId'>
export type EntityId = Brand<'EntityId'>
export type CharacterId = Brand<'CharacterId'>
export type SetId = Brand<'SetId'>
export type WorldbuildingSettingId = Brand<'WorldbuildingSettingId'>
export type PropId = Brand<'PropId'>

export const DramaIdSchema: z.ZodType<DramaId> = z.string()
export const EpisodeIdSchema: z.ZodType<EpisodeId> = z.string()
export const SceneIdSchema: z.ZodType<SceneId> = z.string()
export const BlockIdSchema: z.ZodType<BlockId> = z.string()
export const EntityIdSchema: z.ZodType<EntityId> = z.string()
export const CharacterIdSchema: z.ZodType<CharacterId> = z.string()
export const SetIdSchema: z.ZodType<SetId> = z.string()
export const WorldbuildingSettingIdSchema: z.ZodType<WorldbuildingSettingId> = z.string()
export const PropIdSchema: z.ZodType<PropId> = z.string()

export type ShotId = Brand<'ShotId'>
export const ShotIdSchema: z.ZodType<ShotId> = z.string()

export type ProductionShotId = Brand<'ProductionShotId'>
export const ProductionShotIdSchema: z.ZodType<ProductionShotId> = z.string()

export type ProductionRollId = Brand<'ProductionRollId'>
export const ProductionRollIdSchema: z.ZodType<ProductionRollId> = z.string()

export type ProductionImageNodeId = Brand<'ProductionImageNodeId'>
export const ProductionImageNodeIdSchema: z.ZodType<ProductionImageNodeId> = z.string()

export type ProductionTextNodeId = Brand<'ProductionTextNodeId'>
export const ProductionTextNodeIdSchema: z.ZodType<ProductionTextNodeId> = z.string()

export type ProductionLabelNodeId = Brand<'ProductionLabelNodeId'>
export const ProductionLabelNodeIdSchema: z.ZodType<ProductionLabelNodeId> = z.string()

export type ProductionFieldNodeId = Brand<'ProductionFieldNodeId'>
export const ProductionFieldNodeIdSchema: z.ZodType<ProductionFieldNodeId> = z.string()

export const ProductionFieldColorSchema = z.enum([
  'neutral',
  'cyan',
  'lime',
  'purple',
  'orange',
  'red',
  'green',
  'pink',
  'teal',
])
export type ProductionFieldColor = z.infer<typeof ProductionFieldColorSchema>

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const ID_SUFFIX_LENGTH = 12

/**
 * Create a stable, prefix-scoped ID such as `scene_0a1b2c3d4e5f`.
 * IDs never depend on position, scene numbering, display format or lease policy.
 */
export function createId(prefix: string): string {
  let out = ''
  for (let i = 0; i < ID_SUFFIX_LENGTH; i++) {
    out += ID_ALPHABET.charAt(Math.floor(Math.random() * ID_ALPHABET.length))
  }
  return `${prefix}_${out}`
}

export function recoveredId(prefix: string, key: string): string {
  let hash = 14695981039346656037n
  for (const character of key) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(character.codePointAt(0)!)) * 1099511628211n)
  }
  const suffix = hash.toString(36).slice(-ID_SUFFIX_LENGTH).padStart(ID_SUFFIX_LENGTH, '0')
  return `${prefix}_${suffix}`
}

// ─── Presentation formats ────────────────────────────────────────────────────

/** 作品形态。与剧本排版格式（hollywood / asian）无关。 */
export const DramaMediumSchema = z.enum(['film', 'series', 'interactive'])
export type DramaMedium = z.infer<typeof DramaMediumSchema>

export const INTERACTIVE_SCRIPT_ID: EpisodeId = 'script'

export const ScriptFormatSchema = z.enum(['hollywood', 'asian'])
export type ScriptFormat = z.infer<typeof ScriptFormatSchema>

export const IntExtSchema = z.enum(['INT', 'EXT', 'INT_EXT', 'EXT_INT'])
export type IntExt = z.infer<typeof IntExtSchema>

// ─── Presentation format config ──────────────────────────────────────────────

export const SceneNumberingStyleSchema = z.enum(['decimal', 'asian'])
export type SceneNumberingStyle = z.infer<typeof SceneNumberingStyleSchema>

export const ScriptFormatConfigSchema = z.object({
  showSceneNumbers: z.boolean(),
  numberingStyle: SceneNumberingStyleSchema,
  startSceneNumber: z.number().int().min(0),
  skipIO: z.boolean(),
  sceneNumberPosition: z.enum(['left', 'right']),
  omittedText: z.string(),
  minimal: z.boolean(),
})
export type ScriptFormatConfig = z.infer<typeof ScriptFormatConfigSchema>

export const DEFAULT_FORMAT_CONFIG: ScriptFormatConfig = {
  showSceneNumbers: false,
  numberingStyle: 'decimal',
  startSceneNumber: 1,
  skipIO: false,
  sceneNumberPosition: 'left',
  omittedText: 'OMITTED',
  minimal: false,
}

// ─── Script block nodes ──────────────────────────────────────────────────────

export const INTERACTIVE_BLOCK_TYPES = [
  'choiceGroup',
  'choiceOption',
  'choiceJoin',
  'jump',
  'interactiveEnd',
] as const
export type InteractiveBlockType = (typeof INTERACTIVE_BLOCK_TYPES)[number]

export const SCRIPT_BLOCK_TYPES = [
  'sceneHeading',
  'action',
  'characterCue',
  'parenthetical',
  'dialogue',
  'transition',
  'subtitle',
  'note',
  ...INTERACTIVE_BLOCK_TYPES,
] as const
export type ScriptBlockType = (typeof SCRIPT_BLOCK_TYPES)[number]

// ─── Transitions ─────────────────────────────────────────────────────────────
//
// Transitions are structured: the block stores a `kind` enum, and the display
// text is derived per presentation format (a view concern) rather than stored.
// Blocks authored before this change have `kind: null` and keep their raw text.

export const TransitionKindSchema = z.enum([
  'cut-to',
  'dissolve-to',
  'fade-in',
  'fade-out',
  'fade-to-black',
  'jump-cut',
  'wipe',
  'match-cut',
  'smash-cut',
])
export type TransitionKind = z.infer<typeof TransitionKindSchema>

/** Canonical transition labels, in picker (most-common-first) order.
 *  Transitions always render the English term regardless of presentation
 *  format — they are industry-standard English by convention. `descKey`
 *  (e.g. `'transition.desc.cutTo'`) is the picker's second-line explanation;
 *  the display layer resolves it through the host's translation catalog. */
export const TRANSITION_KINDS: readonly {
  kind: TransitionKind
  en: string
  descKey: string
}[] = [
  { kind: 'cut-to', en: 'CUT TO:', descKey: 'transition.desc.cutTo' },
  { kind: 'dissolve-to', en: 'DISSOLVE TO:', descKey: 'transition.desc.dissolveTo' },
  { kind: 'fade-in', en: 'FADE IN:', descKey: 'transition.desc.fadeIn' },
  { kind: 'fade-out', en: 'FADE OUT.', descKey: 'transition.desc.fadeOut' },
  { kind: 'fade-to-black', en: 'FADE TO BLACK.', descKey: 'transition.desc.fadeToBlack' },
  { kind: 'jump-cut', en: 'JUMP CUT TO:', descKey: 'transition.desc.jumpCut' },
  { kind: 'wipe', en: 'WIPE TO:', descKey: 'transition.desc.wipe' },
  { kind: 'match-cut', en: 'MATCH CUT TO:', descKey: 'transition.desc.matchCut' },
  { kind: 'smash-cut', en: 'SMASH CUT TO:', descKey: 'transition.desc.smashCut' },
]

export function renderTransitionText(kind: TransitionKind): string {
  const entry = TRANSITION_KINDS.find((item) => item.kind === kind)
  if (!entry) throw new Error(`unknown transition kind: ${kind}`)
  return entry.en
}

export type SceneHeadingAttrs = {
  blockId: BlockId
  sceneId: SceneId
  intExt: IntExt
  setId: SetId | null
  timeOfDay: string
  omitted: boolean
}

export const SceneHeadingNodeSchema = z.object({
  type: z.literal('sceneHeading'),
  blockId: BlockIdSchema,
  sceneId: SceneIdSchema,
  intExt: IntExtSchema,
    setId: SetIdSchema.nullable().default(null),
  timeOfDay: z.string(),
  omitted: z.boolean().default(false),
  text: z.string(),
})
/**
 * An inline entity mention inside a prose block. `index` is the UTF-16
 * offset in the block's plain `text` where the mention atom sits; the atom
 * itself contributes no characters to `text`.
 *
 * Two shapes: a character mention stores only the character id — the
 * display name is dictionary-resolved at render time. A prop mention stores
 * a stable `propId` plus a `name` snapshot, so a deleted or renamed prop
 * can still render something meaningful (the snapshot) instead of a broken
 * reference.
 */
export const CharacterMentionSchema = z.object({
  characterId: CharacterIdSchema,
  index: z.number().int().min(0),
})
export const PropMentionSchema = z.object({
  propId: PropIdSchema,
  name: z.string(),
  index: z.number().int().min(0),
})
export const InlineMentionSchema = z.union([CharacterMentionSchema, PropMentionSchema])
export type InlineMention = z.infer<typeof InlineMentionSchema>
const mentionsField = z.array(InlineMentionSchema).optional()

export const ActionNodeSchema = z.object({
  type: z.literal('action'),
  blockId: BlockIdSchema,
  text: z.string(),
  mentions: mentionsField,
})
export const CharacterCueNodeSchema = z.object({
  type: z.literal('characterCue'),
  blockId: BlockIdSchema,
  characterId: CharacterIdSchema.nullable(),
  text: z.string(),
})
export const ParentheticalNodeSchema = z.object({
  type: z.literal('parenthetical'),
  blockId: BlockIdSchema,
  text: z.string(),
  mentions: mentionsField,
})
export const DialogueNodeSchema = z.object({
  type: z.literal('dialogue'),
  blockId: BlockIdSchema,
  text: z.string(),
  mentions: mentionsField,
})
export const TransitionNodeSchema = z.object({
  type: z.literal('transition'),
  blockId: BlockIdSchema,
  kind: TransitionKindSchema.nullable().default(null),
  text: z.string(),
})
export const SubtitleNodeSchema = z.object({
  type: z.literal('subtitle'),
  blockId: BlockIdSchema,
  text: z.string(),
  mentions: mentionsField,
})
export const NoteNodeSchema = z.object({
  type: z.literal('note'),
  blockId: BlockIdSchema,
  visibility: z.enum(['normal', 'inline']),
  text: z.string(),
  mentions: mentionsField,
})

export const JumpTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scene'), id: SceneIdSchema }),
  z.object({ kind: z.literal('block'), id: BlockIdSchema }),
])
export type JumpTarget = z.infer<typeof JumpTargetSchema>

export const ChoiceRulesSchema = z.object({
  once: z.boolean().default(false),
  fallback: z.boolean().default(false),
  conditions: z.record(z.string().min(1), z.boolean()).default({}),
  effects: z.record(z.string().min(1), z.boolean()).default({}),
})
export type ChoiceRules = z.infer<typeof ChoiceRulesSchema>

const ChoiceGroupNodeSchema = z.object({
  type: z.literal('choiceGroup'),
  blockId: BlockIdSchema,
  parentOptionId: BlockIdSchema.optional(),
  text: z.string(),
})
const ChoiceOptionNodeSchema = ChoiceRulesSchema.extend({
  type: z.literal('choiceOption'),
  blockId: BlockIdSchema,
  groupId: BlockIdSchema,
  text: z.string(),
})
const ChoiceJoinNodeSchema = z.object({
  type: z.literal('choiceJoin'),
  blockId: BlockIdSchema,
  groupId: BlockIdSchema,
  text: z.string().length(0).default(''),
})
const JumpNodeSchema = z.object({
  type: z.literal('jump'),
  blockId: BlockIdSchema,
  target: JumpTargetSchema.nullable().default(null),
  text: z.string().length(0).default(''),
})
const InteractiveEndNodeSchema = z.object({
  type: z.literal('interactiveEnd'),
  blockId: BlockIdSchema,
  text: z.string(),
})

const ScriptNodeObjectSchema = z.discriminatedUnion('type', [
  SceneHeadingNodeSchema,
  ActionNodeSchema,
  CharacterCueNodeSchema,
  ParentheticalNodeSchema,
  DialogueNodeSchema,
  TransitionNodeSchema,
  SubtitleNodeSchema,
  NoteNodeSchema,
  ChoiceGroupNodeSchema,
  ChoiceOptionNodeSchema,
  ChoiceJoinNodeSchema,
  JumpNodeSchema,
  InteractiveEndNodeSchema,
])

/** 旧快照把 OMITTED 存在 `status`，布景关联存在 `locationId`。 */
export const ScriptNodeSchema = z.preprocess((value) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
  const node = value as Record<string, unknown>
  if (node.type !== 'sceneHeading') return value
  const { locationId, status, ...current } = node
  return {
    ...current,
    ...(node.setId === undefined && locationId !== undefined ? { setId: locationId } : {}),
    ...(node.omitted === undefined && status === 'omitted' ? { omitted: true } : {}),
  }
}, ScriptNodeObjectSchema)
export type ScriptNode = z.infer<typeof ScriptNodeSchema>

// ─── Entities ────────────────────────────────────────────────────────────────

/**
 * Preset color palette for character avatars/cards. `name` is the stable
 * identifier stored on `Character.color`; `hex` is the presentation value.
 */
export const CHARACTER_COLOR_PRESETS = [
  { name: 'amber', hex: '#f5c518' },
  { name: 'gold', hex: '#eab308' },
  { name: 'tangerine', hex: '#ea580c' },
  { name: 'copper', hex: '#c2410c' },
  { name: 'clay', hex: '#c2703d' },
  { name: 'brown', hex: '#92400e' },
  { name: 'crimson', hex: '#b91c1c' },
  { name: 'cherry', hex: '#9f1239' },
  { name: 'rose', hex: '#e11d48' },
  { name: 'pink', hex: '#ec4899' },
  { name: 'magenta', hex: '#c026d3' },
  { name: 'plum', hex: '#a21caf' },
  { name: 'violet', hex: '#8b5cf6' },
  { name: 'purple', hex: '#7c3aed' },
  { name: 'indigo', hex: '#4f46e5' },
  { name: 'azure', hex: '#2563eb' },
  { name: 'ocean', hex: '#0369a1' },
  { name: 'cerulean', hex: '#0284c7' },
  { name: 'sky', hex: '#0ea5e9' },
  { name: 'cyan', hex: '#06b6d4' },
  { name: 'teal', hex: '#0d9488' },
  { name: 'emerald', hex: '#059669' },
  { name: 'forest', hex: '#15803d' },
  { name: 'moss', hex: '#4d7c0f' },
  { name: 'sage', hex: '#87a96b' },
  { name: 'olive', hex: '#6b7f2a' },
  { name: 'slate', hex: '#64748b' },
  { name: 'charcoal', hex: '#334155' },
] as const
export type CharacterColorPreset = (typeof CHARACTER_COLOR_PRESETS)[number]

export const DEFAULT_CHARACTER_COLOR = 'slate'

/** Resolve a stored `Character.color` preset name to its hex. Unknown names
 *  (legacy data) return undefined — callers decide the fallback. */
export const characterColorHex = (colorName: string): string | undefined =>
  CHARACTER_COLOR_PRESETS.find((preset) => preset.name === colorName)?.hex

/** Pick a character color preset name at random, preferring presets not
 *  already in `usedColors` so a drama of characters stays distinguishable.
 *  When every preset is taken, falls back to a uniformly random preset.
 *  `random` is injectable for deterministic tests. */
export function pickCharacterColor(
  usedColors: readonly string[],
  random: () => number = Math.random,
): string {
  const used = new Set(usedColors)
  const fresh = CHARACTER_COLOR_PRESETS.filter((preset) => !used.has(preset.name))
  const pool = fresh.length > 0 ? fresh : [...CHARACTER_COLOR_PRESETS]
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!.name
}

/**
 * Fixed gender options for characters. `value` is what `Character.gender`
 * stores; `labelKey` (e.g. `'gender.male'`) is resolved by the display layer
 * through the host's translation catalog. Gender is a closed set on purpose —
 * free-form profile trivia used to live in the removed custom-attributes
 * feature; profile fields are first-class schema citizens now.
 */
export const CHARACTER_GENDER_OPTIONS = [
  { value: 'male', labelKey: 'gender.male' },
  { value: 'female', labelKey: 'gender.female' },
  { value: 'other', labelKey: 'gender.other' },
] as const
export type CharacterGender = (typeof CHARACTER_GENDER_OPTIONS)[number]['value']

/** All gender values, for selectors that iterate `value` directly. */
export const CHARACTER_GENDER_VALUES: readonly CharacterGender[] = ['male', 'female', 'other']

const CHARACTER_GENDER_LABELS: Record<CharacterGender, string> = {
  male: '男',
  female: '女',
  other: '其他',
}

/** @deprecated The display layer should resolve `labelKey` through the host's
 * translation catalog instead of this hardcoded Chinese label map. Retained
 * for legacy callers until they migrate. */
export const characterGenderLabel = (gender: CharacterGender): string =>
  CHARACTER_GENDER_LABELS[gender] ?? gender

export const CharacterLookAssetSchema = z.object({
  assetId: z.string(),
  role: z.enum(['frontal', 'reference', 'three_view']),
  sortOrder: z.number().int().min(0),
}).strict()

export const CharacterLookSchema = z.object({
  id: z.string(),
  name: z.string(),
  stylingNote: z.string().optional(),
  isDefault: z.boolean(),
  assets: z.array(CharacterLookAssetSchema),
}).strict()
export type CharacterLook = z.infer<typeof CharacterLookSchema>
export type CharacterLookAsset = z.infer<typeof CharacterLookAssetSchema>

export const CharacterSchema = z.object({
  id: CharacterIdSchema,
  name: z.string(),
  color: z.string(),
  avatarAssetId: z.string().optional(),
  bio: z.string().optional(),
  /** 形象描述 — physical appearance, as opposed to bio (角色小传). */
  appearance: z.string().optional(),
  /** 当前默认造型；服化道描述与造型图片只在造型数据中维护。 */
  look: CharacterLookSchema.optional(),
  age: z.number().optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  /** 职业/身份. */
  occupation: z.string().optional(),
  createdAt: z.number(),
}).strict()
export type Character = z.infer<typeof CharacterSchema>

export const SetSchema = z
  .object({
    id: SetIdSchema,
    name: z.string(),
    description: z.string().optional(),
    imageAssetId: z.string().optional(),
    /** 俯视布局图 asset id — 以堪景主图派生,供多视角锁定平面关系。 */
    topViewAssetId: z.string().optional(),
    multiViewAssetId: z.string().optional(),
    stageSceneId: z.string().min(1).max(128).optional(),
    groupName: z.string().optional(),
    createdAt: z.number(),
  })
  .strict()
export type Set = z.infer<typeof SetSchema>

export const WorldbuildingSettingSchema = z.object({
  id: WorldbuildingSettingIdSchema,
  name: z.string().trim().min(1),
  content: z.string(),
  sortOrder: z.number().int().min(0),
  createdAt: z.number(),
}).strict()
export type WorldbuildingSetting = z.infer<typeof WorldbuildingSettingSchema>

export const PropSchema = z
  .object({
    id: PropIdSchema,
    name: z.string(),
    description: z.string().optional(),
    category: z.string().optional(),
    imageAssetId: z.string().optional(),
    createdAt: z.number(),
  })
  .strict()
export type Prop = z.infer<typeof PropSchema>

/** Explicit image provider/model choice; omitted nodes follow the current default. */
export const ImageModelSelectionSchema = z.object({
  provider: z.string().min(1).max(200),
  model: z.string().min(1).max(200),
})
export type ImageModelSelection = z.infer<typeof ImageModelSelectionSchema>

/**
 * A storyboard shot. Metadata lives inside the drama CRDT (see
 * DramaSnapshot.shots); `number` is derived from scene/shot order at
 * render time and intentionally not stored. Optional camera fields stay
 * strings — they are presentation labels, not an enum, so writers can type
 * free-form values later without a migration.
 */
export const ShotSchema = z.object({
  id: ShotIdSchema,
  episodeId: EpisodeIdSchema,
  sceneId: SceneIdSchema,
  /** Display order within the scene. */
  order: z.number().int().min(0),
  framing: z.string().optional(),
  angle: z.string().optional(),
  movement: z.string().optional(),
  lens: z.string().optional(),
  durationMs: z.number().optional(),
  description: z.string(),
  /** Inline mentions: offsets into `description` (UTF-16). */
  mentions: z.array(InlineMentionSchema).optional(),
  assetId: z.string().optional(),
  stageReferenceAssetId: z.string().min(1).optional(),
  /** Storyboard-image provider/model; a stale explicit choice blocks generation. */
  modelSelection: ImageModelSelectionSchema.optional(),
  canvasX: z.number().optional(),
  canvasY: z.number().optional(),
  createdAt: z.number(),
})
export type Shot = z.infer<typeof ShotSchema>

export const MAX_PRODUCTION_SHOT_REFERENCE_FRAMES = 9

/**
 * A production-side storyboard shot (制片分镜): fully independent from the
 * script-side `Shot` — a different role's view of the scene. Created blank or
 * referencing a script shot (`sourceShotId` is provenance only, never synced).
 * Each production shot can carry a sketch (`imageAssetId`); canvas node positions live on the owning
 * `ProductionRoll.nodePositions`, never on the shot.
 */
export const ProductionShotSchema = z.object({
  id: ProductionShotIdSchema,
  episodeId: EpisodeIdSchema,
  sceneId: SceneIdSchema,
  /** 所属胶片;旧快照缺省时由加载迁移按场合成单卷补齐。 */
  rollId: ProductionRollIdSchema.optional(),
  /** Display order within the roll (卷内顺序). */
  order: z.number().int().min(0),
  /** 制片视角分镜文本,独立编辑。 */
  text: z.string(),
  /** Inline mentions: offsets into `text` (UTF-16),与剧本分镜同一约定。 */
  mentions: z.array(InlineMentionSchema).optional(),
  /** 用于视频时间轴。 */
  durationMs: z.number().optional(),
  /** 该分镜的分镜图。 */
  imageAssetId: z.string().optional(),
  stageReferenceAssetId: z.string().min(1).optional(),
  openingImageSource: z.enum(['rendered', 'stage']).optional(),
  referenceFrameAssetIds: z.array(z.string().min(1)).max(MAX_PRODUCTION_SHOT_REFERENCE_FRAMES - 1).optional(),
  /**
   * 从卷内图片节点连入的有序参考帧(起幅在前)。
   * 缺省表示旧数据;空数组表示新制连线已明确全部断开,不回落到静态图。
   */
  referenceFrameNodeIds: z.array(ProductionImageNodeIdSchema).max(MAX_PRODUCTION_SHOT_REFERENCE_FRAMES).optional(),
  sketchSource: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('canvas'), nodeId: ProductionImageNodeIdSchema }),
    z.object({ kind: z.literal('storyboard') }),
    z.object({ kind: z.literal('production') }),
    z.object({ kind: z.literal('resource') }),
    z.object({ kind: z.literal('empty') }),
  ]).optional(),
  /** 该分镜图的显式模型;缺省时跟随当前默认。 */
  modelSelection: ImageModelSelectionSchema.optional(),
  referenceNodeIds: z.array(z.string()).optional(),
  /** 创建时引用的剧本分镜,仅溯源,不联动。 */
  sourceShotId: ShotIdSchema.optional(),
  createdAt: z.number(),
})
export type ProductionShot = z.infer<typeof ProductionShotSchema>

export const MAX_PRODUCTION_SHOTS_PER_ROLL = 24

/** 模型单次可生成的一段视频的上限(秒);一卷的分镜时长加总不得超过它。 */
export const ROLL_MAX_SEC = 60

/** 胶片总时长的可选预设(秒),最大即 ROLL_MAX_SEC。 */
export const ROLL_BUDGET_OPTIONS = [5, 8, 10, 15, 30, 45, 60] as const

/** 胶片总时长预算的缺省值(秒)。 */
export const DEFAULT_ROLL_BUDGET_SEC = 15

/** A user-owned image node within one production roll. */
export const ProductionImageEditorPointSchema = z.object({
  x: z.number(),
  y: z.number(),
})
export type ProductionImageEditorPoint = z.infer<typeof ProductionImageEditorPointSchema>

export const ProductionImageEditorStrokeSchema = z.object({
  color: z.string(),
  width: z.number().positive(),
  points: z.array(ProductionImageEditorPointSchema).min(1),
})
export type ProductionImageEditorStroke = z.infer<typeof ProductionImageEditorStrokeSchema>

const ProductionImageEditorLayerBaseSchema = {
  id: z.string(),
  name: z.string().optional(),
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
  opacity: z.number().min(0).max(1),
  blendMode: z.enum([
    'source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
    'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference',
    'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'lighter',
  ]).optional(),
  background: z.string().optional(),
}

const ProductionImageEditorTransformSchema = {
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
  aspectLocked: z.boolean().optional(),
}

export const ProductionImageEditorImageLayerSchema = z.object({
  ...ProductionImageEditorLayerBaseSchema,
  ...ProductionImageEditorTransformSchema,
  type: z.literal('image'),
  assetId: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.number(),
  adjustments: z.object({
    exposure: z.number().optional(),
    contrast: z.number().optional(),
    highlights: z.number().optional(),
    shadows: z.number().optional(),
    saturation: z.number().optional(),
    tint: z.number().optional(),
    temperature: z.number().optional(),
    blur: z.number().optional(),
    pixelSize: z.number().optional(),
    filter: z.enum(['none', 'grayscale', 'sepia', 'invert', 'emboss', 'posterize']).optional(),
    keyColor: z.string().optional(),
    keyTolerance: z.number().optional(),
  }).optional(),
  eraserStrokes: z.array(ProductionImageEditorStrokeSchema).optional(),
  pixelRemovals: z.array(z.object({
    x: z.number(),
    y: z.number(),
    tolerance: z.number(),
  })).optional(),
})
export type ProductionImageEditorImageLayer = z.infer<
  typeof ProductionImageEditorImageLayerSchema
>

export const ProductionImageEditorTextLayerSchema = z.object({
  ...ProductionImageEditorLayerBaseSchema,
  ...ProductionImageEditorTransformSchema,
  type: z.literal('text'),
  text: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive().optional(),
  fontSize: z.number().positive(),
  color: z.string(),
  rotation: z.number(),
  fontFamily: z.string().optional(),
  fontWeight: z.enum(['normal', '500', '600', 'bold']).optional(),
  italic: z.boolean().optional(),
  lineHeight: z.number().positive().optional(),
  letterSpacing: z.number().optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
})
export type ProductionImageEditorTextLayer = z.infer<
  typeof ProductionImageEditorTextLayerSchema
>

export const ProductionImageEditorShapeSchema = z.enum([
  'rectangle',
  'ellipse',
  'triangle',
])
export type ProductionImageEditorShape = z.infer<
  typeof ProductionImageEditorShapeSchema
>

export const ProductionImageEditorShapeLayerSchema = z.object({
  ...ProductionImageEditorLayerBaseSchema,
  ...ProductionImageEditorTransformSchema,
  type: z.literal('shape'),
  shape: ProductionImageEditorShapeSchema,
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.number(),
  fill: z.string().optional(),
  stroke: z.string().optional(),
  strokeWidth: z.number().nonnegative().optional(),
  cornerRadius: z.number().nonnegative().optional(),
})
export type ProductionImageEditorShapeLayer = z.infer<
  typeof ProductionImageEditorShapeLayerSchema
>

export const ProductionImageEditorVectorLayerSchema = z.object({
  ...ProductionImageEditorLayerBaseSchema,
  ...ProductionImageEditorTransformSchema,
  type: z.literal('vector'),
  /** Normalized 0..1 anchors; width/height keep transform edits lossless. */
  points: z.array(ProductionImageEditorPointSchema).min(1),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.number(),
  closed: z.boolean().optional(),
  fill: z.string().optional(),
  stroke: z.string(),
  strokeWidth: z.number().positive(),
  tension: z.number().min(0).max(1).optional(),
})
export type ProductionImageEditorVectorLayer = z.infer<
  typeof ProductionImageEditorVectorLayerSchema
>

export const ProductionImageEditorBrushLayerSchema = z.object({
  ...ProductionImageEditorLayerBaseSchema,
  ...ProductionImageEditorTransformSchema,
  type: z.literal('brush'),
  strokes: z.array(ProductionImageEditorStrokeSchema),
  x: z.number().optional(),
  y: z.number().optional(),
  rotation: z.number().optional(),
  scaleX: z.number().positive().optional(),
  scaleY: z.number().positive().optional(),
})
export type ProductionImageEditorBrushLayer = z.infer<
  typeof ProductionImageEditorBrushLayerSchema
>

export const ProductionImageEditorLayerSchema = z.discriminatedUnion('type', [
  ProductionImageEditorImageLayerSchema,
  ProductionImageEditorTextLayerSchema,
  ProductionImageEditorShapeLayerSchema,
  ProductionImageEditorVectorLayerSchema,
  ProductionImageEditorBrushLayerSchema,
])
export type ProductionImageEditorLayer = z.infer<typeof ProductionImageEditorLayerSchema>

/** Editable document behind a composite image card. Coordinates are in source pixels. */
export const ProductionImageEditorDocumentSchema = z.object({
  version: z.literal(1),
  width: z.number().positive(),
  height: z.number().positive(),
  sourceAssetId: z.string().optional(),
  sourceNodeId: ProductionImageNodeIdSchema.optional(),
  background: z.string().nullable().optional(),
  margin: z.number().nonnegative().optional(),
  showMargin: z.boolean().optional(),
  snapping: z.boolean().optional(),
  aspectLocked: z.boolean().optional(),
  layers: z.array(ProductionImageEditorLayerSchema),
})
export type ProductionImageEditorDocument = z.infer<
  typeof ProductionImageEditorDocumentSchema
>

export const ProductionImageNodeSchema = z.object({
  id: ProductionImageNodeIdSchema,
  /** 用户可编辑的参考图名称;旧节点缺省时按创建顺序显示「图片 N」。 */
  name: z.string().optional(),
  /** 卡片来源:生图、上传或图片编辑器合成;旧节点缺省按生图卡片处理。 */
  kind: z.enum(['generate', 'upload', 'composite']).optional(),
  prompt: z.string(),
  /** 该节点后续生成图片时使用的输出画幅;不控制卡片按原图比例显示。 */
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4']).optional(),
  /** 该节点的显式图片模型;缺省时跟随当前默认。 */
  modelSelection: ImageModelSelectionSchema.optional(),
  imageAssetId: z.string().optional(),
  /** Camera Studio scene that exported this card into the roll. */
  sourceStageId: z.string().optional(),
  /** 生成/上传过的图片版本(含当前图),按时间顺序;旧节点缺省。 */
  imageVersionAssetIds: z.array(z.string()).optional(),
  /** 显式引用的其他图片节点产物;生成时作为 image-to-image 参考。 */
  referenceAssetIds: z.array(z.string()).optional(),
  /** 画布连线接入的源节点 id(图片/角色/布景/道具);生成时解析为实际参考图。 */
  referenceNodeIds: z.array(z.string()).optional(),
  /** 合成卡的可继续编辑文档;普通图片节点缺省。 */
  editor: ProductionImageEditorDocumentSchema.optional(),
  createdAt: z.number(),
  /** Legacy display/edit timestamp; not an async operation guard. */
  updatedAt: z.number(),
  /** 当前上传/生图操作的随机令牌;旧节点缺省,首次操作时补发。 */
  operationId: z.string().optional(),
})
export type ProductionImageNode = z.infer<typeof ProductionImageNodeSchema>

/** A user-owned text node within one production roll, used to compose prompts and notes. */
export const ProductionTextNodeSchema = z.object({
  id: ProductionTextNodeIdSchema,
  /** 用户可编辑名称;缺省时按创建顺序显示「文本 N」。 */
  name: z.string().optional(),
  text: z.string(),
  /** TXT/MD 两种编辑与展示模式。 */
  format: z.enum(['plain', 'markdown']).optional(),
  /** 画布连线接入的源节点 id(文本/图片/角色/布景/道具)。 */
  referenceNodeIds: z.array(z.string()).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type ProductionTextNode = z.infer<typeof ProductionTextNodeSchema>

/** A free-floating canvas annotation that does not participate in generation or connections. */
export const ProductionLabelNodeSchema = z.object({
  id: ProductionLabelNodeIdSchema,
  text: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type ProductionLabelNode = z.infer<typeof ProductionLabelNodeSchema>

/** A named canvas container that groups related nodes and moves them together. */
export const ProductionFieldNodeSchema = z.object({
  id: ProductionFieldNodeIdSchema,
  /** 缺省按当前语言显示「Field」。 */
  name: z.string().optional(),
  width: z.number().positive(),
  height: z.number().positive(),
  color: ProductionFieldColorSchema.optional(),
  /** 容器内节点的完整画布 id;坐标仍记录在 nodePositions(绝对坐标)。 */
  nodeIds: z.array(z.string()).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
export type ProductionFieldNode = z.infer<typeof ProductionFieldNodeSchema>

export const ProductionStageNodeSchema = z.object({
  /** The ID of an existing Camera Studio scene in the same drama. */
  id: z.string(),
  name: z.string(),
  createdAt: z.number(),
})
export type ProductionStageNode = z.infer<typeof ProductionStageNodeSchema>

export const ProductionVideoNodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  assetId: z.string(),
  sourceStageId: z.string().optional(),
  createdAt: z.number(),
})
export type ProductionVideoNode = z.infer<typeof ProductionVideoNodeSchema>

/**
 * A production roll (胶片): one scene can hold several rolls; each roll is one
 * video generation unit — its shots are the segment descriptions of a single
 * generated video (Σ durations ≤ roll.budgetSec ≤ ROLL_MAX_SEC).
 */
export const ProductionRollSchema = z.object({
  id: ProductionRollIdSchema,
  episodeId: EpisodeIdSchema,
  sceneId: SceneIdSchema,
  /** Display order within the scene (场内顺序). */
  order: z.number().int().min(0),
  /** 自定义名称;缺省展示「胶片 N」。 */
  name: z.string().optional(),
  /** 整卷总时长预算(秒),取值见 ROLL_BUDGET_OPTIONS;缺省 = ROLL_MAX_SEC。分镜时长加总不得超过它。 */
  budgetSec: z.number().int().min(1).max(ROLL_MAX_SEC).optional(),
  /** 本卷拍摄时长(秒);缺省时按各分镜时长自动计算。 */
  shootDurationSec: z.number().int().min(1).max(60).optional(),
  /** 参考资源模式;旧快照缺省为 Agent,每次生成动态选择。 */
  referenceMode: z.enum(['agent', 'manual']).optional(),
  /** 本卷拍摄参数;未设置的字段逐字段继承共享 ProductionSettings。空串表示显式无风格。 */
  artStyle: z.string().optional(),
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', 'adaptive']).optional(),
  resolution: z.enum(['480p', '720p', '768p', '1080p', '2k', '4k']).optional(),
  /** 是否把整卷分镜拼成参考图;缺省 true,旧卷保持既有行为。关闭后改用首帧参考。 */
  useStoryboardReference: z.boolean().optional(),
  provider: z.string().min(1).max(200).optional(),
  /** 本卷显式选择的视频模型;缺省时由拍摄 Provider 的默认档位决定。 */
  model: z.string().min(1).max(200).optional(),
  productionLevel: z.enum(['classic', 'ultra']).optional(),
  /** 历史版本里选中的成片 asset id. */
  videoSelectedAssetId: z.string().optional(),
  /** 本卷独立的 flow 节点坐标;未拖动的节点可继承 SceneProduction 旧场级坐标。 */
  nodePositions: z
    .record(z.string(), z.object({ x: z.number(), y: z.number() }))
    .optional(),
  /** 仅从本卷画布隐藏的素材节点 id;不删除实体或剧本引用。 */
  hiddenNodeIds: z.array(z.string()).optional(),
  /** 通过画布工具条手动添加到本卷的素材节点 id(自动推导之外的补充)。 */
  addedNodeIds: z.array(z.string()).optional(),
  /** 本卷用户创建的图片节点;旧快照缺省为空。 */
  imageNodes: z.array(ProductionImageNodeSchema).optional(),
  /** 本卷用户创建的文本节点;旧快照缺省为空。 */
  textNodes: z.array(ProductionTextNodeSchema).optional(),
  /** 本卷画布上的 Label 标注;旧快照缺省为空。 */
  labelNodes: z.array(ProductionLabelNodeSchema).optional(),
  /** 本卷画布上的 Field 分组容器;旧快照缺省为空。 */
  fieldNodes: z.array(ProductionFieldNodeSchema).optional(),
  stageNodes: z.array(ProductionStageNodeSchema).optional(),
  videoNodes: z.array(ProductionVideoNodeSchema).optional(),
  /** 显式连到拍摄节点的图片/文本节点 id。 */
  shootReferenceNodeIds: z.array(z.string()).optional(),
  /** 从拍摄节点断开、暂不参与视频参考的自动素材实体节点 id。 */
  shootExcludedNodeIds: z.array(z.string()).optional(),
  createdAt: z.number(),
})
export type ProductionRoll = z.infer<typeof ProductionRollSchema>

/**
 * A scene is a derived projection over `sceneHeading` block nodes; it is never
 * stored as an independently authoritative table.
 */
export type Scene = {
  id: SceneId
  episodeId: EpisodeId
  headingBlockId: BlockId
  setId: SetId | null
  order: number
  omitted: boolean
}

export type SceneDisplay = Scene & { headingText: string }

// ─── Drama snapshot ──────────────────────────────────────────────────────

/**
 * Per-scene production state: nodePositions 仅作旧数据的布局兼容基线,
 * 新拖动写入 ProductionRoll.nodePositions。
 * continuity/keyframeMode/videoSelectedAssetId 是旧快照中的场级字段;
 * 前者已废弃,加载迁移只保留读取兼容并从场级记录清除;videoSelectedAssetId
 * 会迁移到合成卷。storyboardAssetId/excludedFromProduction 已停止解析。
 */
export const SceneProductionSchema = z.object({
  sceneId: SceneIdSchema,
  /** 旧字段,读取见 ProductionRoll.videoSelectedAssetId。 */
  videoSelectedAssetId: z.string().optional(),
  /** 已废弃:仅用于解析旧快照,加载时清除。 */
  continuity: z.enum(['natural', 'lastFrame']).optional(),
  /** 已废弃:仅用于解析旧快照,加载时清除。 */
  keyframeMode: z.enum(['firstShot', 'manual']).optional(),
  /** 旧场级画布坐标:仅作各卷未覆盖节点的兼容基线。 */
  nodePositions: z
    .record(z.string(), z.object({ x: z.number(), y: z.number() }))
    .optional(),
})
export type SceneProduction = z.infer<typeof SceneProductionSchema>

/** Film-level production settings (美术风格/清晰度/制作水平/胶片时长预算). */
export const ProductionSettingsSchema = z.object({
  artStyle: z.string().optional(),
  resolution: z.enum(['480p', '720p', '768p', '1080p', '2k', '4k']).optional(),
  provider: z.string().min(1).max(200).optional(),
  /** 共享默认视频模型;胶片可用 ProductionRoll.model 单卷覆盖。 */
  model: z.string().min(1).max(200).optional(),
  productionLevel: z.enum(['classic', 'ultra']).optional(),
  /** 画幅比例;未设置时客户端不传,保留服务端 adaptive/默认行为。 */
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', 'adaptive']).optional(),
  /** 胶片总时长预算(秒);各镜头时长之和必须正好等于它。 */
  budgetSec: z.number().int().min(1).max(60),
})
export type ProductionSettings = z.infer<typeof ProductionSettingsSchema>

export const DEFAULT_PRODUCTION_SETTINGS: ProductionSettings = { budgetSec: DEFAULT_ROLL_BUDGET_SEC }

export const EpisodeSnapshotSchema = z.object({
  episodeId: EpisodeIdSchema,
  title: z.string(),
  order: z.number().int().nonnegative().optional(),
  blocks: z.array(ScriptNodeSchema),
})
export type EpisodeSnapshot = z.infer<typeof EpisodeSnapshotSchema>

export function isCanvasWorkspaceId(id: string): boolean {
  return /^canvas-[a-f0-9]{64}$/.test(id)
}

export const CanvasCardSchema = z.object({
  id: z.string(),
  createdAt: z.number().optional(),
  operationId: z.string().optional(),
  format: ProductionTextNodeSchema.shape.format,
  imageVersionAssetIds: ProductionImageNodeSchema.shape.imageVersionAssetIds,
  referenceAssetIds: ProductionImageNodeSchema.shape.referenceAssetIds,
  kind: z.enum(['stage', 'image', 'video', 'audio', 'text', 'imageGen', 'videoGen', 'imageEdit']),
  position: z.object({ x: z.number(), y: z.number() }),
  name: z.string().optional(),
  stageId: z.string().optional(),
  assetId: z.string().optional(),
  editor: ProductionImageEditorDocumentSchema.optional(),
  text: z.string().optional(),
  inputs: z.array(z.string()),
  imageModel: ImageModelSelectionSchema.optional(),
  videoModel: z.string().optional(),
  videoMode: z.enum(['reference', 'frames', 'extend']).optional(),
  aspectRatio: z.string().optional(),
  durationSec: z.number().optional(),
  resolution: z.string().optional(),
  jobId: z.string().optional(),
  error: z.string().optional(),
})
export type CanvasCard = z.infer<typeof CanvasCardSchema>

export const DramaSnapshotSchema = z.object({
  dramaId: DramaIdSchema,
  canvasCards: z.record(CanvasCardSchema).optional(),
  episodes: z.record(EpisodeIdSchema, EpisodeSnapshotSchema),
  shots: z.record(ShotIdSchema, ShotSchema).optional(),
  storyboardSketchByScene: z.record(SceneIdSchema, z.boolean()).optional(),
  productionShots: z.record(ProductionShotIdSchema, ProductionShotSchema).optional(),
  productionRolls: z.record(ProductionRollIdSchema, ProductionRollSchema).optional(),
  production: z.record(SceneIdSchema, SceneProductionSchema).optional(),
  productionSettings: ProductionSettingsSchema.optional(),
  interactiveProject: InteractiveProjectSnapshotSchema.optional(),
})
export type DramaSnapshot = z.infer<typeof DramaSnapshotSchema>
