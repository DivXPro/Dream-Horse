import { z } from 'zod'

// ─── Branded identifiers ────────────────────────────────────────────────────
//
// Lightweight nominal branding: a plain string literal is assignable to any of
// these (handy for fixtures), but two distinct brands are not interchangeable
// (handy for preventing scene/block/entity ID mix-ups). The brand is optional
// at runtime; it exists only in the type system.

declare const __brand: unique symbol
type Brand<T extends string> = string & { readonly [__brand]?: T }

export type WorkspaceId = Brand<'WorkspaceId'>
export type EpisodeId = Brand<'EpisodeId'>
export type SceneId = Brand<'SceneId'>
export type BlockId = Brand<'BlockId'>
export type EntityId = Brand<'EntityId'>
export type CharacterId = Brand<'CharacterId'>
export type LocationId = Brand<'LocationId'>
export type PropId = Brand<'PropId'>

export const WorkspaceIdSchema: z.ZodType<WorkspaceId> = z.string()
export const EpisodeIdSchema: z.ZodType<EpisodeId> = z.string()
export const SceneIdSchema: z.ZodType<SceneId> = z.string()
export const BlockIdSchema: z.ZodType<BlockId> = z.string()
export const EntityIdSchema: z.ZodType<EntityId> = z.string()
export const CharacterIdSchema: z.ZodType<CharacterId> = z.string()
export const LocationIdSchema: z.ZodType<LocationId> = z.string()
export const PropIdSchema: z.ZodType<PropId> = z.string()

export type ShotId = Brand<'ShotId'>
export const ShotIdSchema: z.ZodType<ShotId> = z.string()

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

// ─── Presentation formats ────────────────────────────────────────────────────

export const ScriptFormatSchema = z.enum(['hollywood', 'asian'])
export type ScriptFormat = z.infer<typeof ScriptFormatSchema>

export const IntExtSchema = z.enum(['INT', 'EXT', 'INT_EXT'])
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

export const SCRIPT_BLOCK_TYPES = [
  'sceneHeading',
  'action',
  'characterCue',
  'parenthetical',
  'dialogue',
  'transition',
  'subtitle',
  'note',
] as const
export type ScriptBlockType = (typeof SCRIPT_BLOCK_TYPES)[number]

export const SceneStatusSchema = z.enum(['outline', 'draft', 'final', 'omitted'])
export type SceneStatus = z.infer<typeof SceneStatusSchema>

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
 *  format — they are industry-standard English by convention. `desc` is the
 *  picker's second-line explanation (always Chinese: it is UI help for the
 *  writer, not screenplay content). */
export const TRANSITION_KINDS: readonly {
  kind: TransitionKind
  en: string
  desc: string
}[] = [
  { kind: 'cut-to', en: 'CUT TO:', desc: '直接切换镜头，最常规的转场' },
  { kind: 'dissolve-to', en: 'DISSOLVE TO:', desc: '前一画面渐隐，与后一画面渐显交叠' },
  { kind: 'fade-in', en: 'FADE IN:', desc: '画面从黑场中渐渐显现，多用于开场' },
  { kind: 'fade-out', en: 'FADE OUT.', desc: '画面渐渐隐没至黑场，多用于结尾' },
  { kind: 'fade-to-black', en: 'FADE TO BLACK.', desc: '画面渐隐至全黑，再切入下一场' },
  { kind: 'jump-cut', en: 'JUMP CUT TO:', desc: '省略中间过程，同场景内时间跳跃' },
  { kind: 'wipe', en: 'WIPE TO:', desc: '新画面划过并取代旧画面' },
  { kind: 'match-cut', en: 'MATCH CUT TO:', desc: '以相似的形状或动作衔接镜头' },
  { kind: 'smash-cut', en: 'SMASH CUT TO:', desc: '毫无铺垫地突切到反差强烈的镜头' },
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
  locationId: LocationId | null
  timeOfDay: string
  status: SceneStatus
}

export const SceneHeadingNodeSchema = z.object({
  type: z.literal('sceneHeading'),
  blockId: BlockIdSchema,
  sceneId: SceneIdSchema,
  intExt: IntExtSchema,
  locationId: LocationIdSchema.nullable(),
  timeOfDay: z.string(),
  status: SceneStatusSchema.default('draft'),
  text: z.string(),
})
/**
 * An inline character mention inside a prose block. `index` is the UTF-16
 * offset in the block's plain `text` where the mention atom sits; the atom
 * itself contributes no characters to `text`. Only the character id is
 * stored — the display name is dictionary-resolved at render time.
 */
export const InlineMentionSchema = z.object({
  characterId: CharacterIdSchema,
  index: z.number().int().min(0),
})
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

export const ScriptNodeSchema = z.discriminatedUnion('type', [
  SceneHeadingNodeSchema,
  ActionNodeSchema,
  CharacterCueNodeSchema,
  ParentheticalNodeSchema,
  DialogueNodeSchema,
  TransitionNodeSchema,
  SubtitleNodeSchema,
  NoteNodeSchema,
])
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
 *  already in `usedColors` so a workspace of characters stays distinguishable.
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
 * stores; `label` is the UI presentation. Gender is a closed set on purpose —
 * free-form profile trivia used to live in the removed custom-attributes
 * feature; profile fields are first-class schema citizens now.
 */
export const CHARACTER_GENDER_OPTIONS = [
  { value: 'male', label: '男' },
  { value: 'female', label: '女' },
  { value: 'other', label: '其他' },
] as const
export type CharacterGender = (typeof CHARACTER_GENDER_OPTIONS)[number]['value']

export const characterGenderLabel = (gender: CharacterGender): string =>
  CHARACTER_GENDER_OPTIONS.find((option) => option.value === gender)?.label ?? gender

export const CharacterSchema = z.object({
  id: CharacterIdSchema,
  name: z.string(),
  color: z.string(),
  avatarAssetId: z.string().optional(),
  bio: z.string().optional(),
  /** 形象描述 — physical appearance, as opposed to bio (人物小传). */
  appearance: z.string().optional(),
  /** 服化道描述 — 妆造/服装/配饰/整体造型风格(Laper「服化道提示词」). */
  stylingNote: z.string().optional(),
  /** 定妆照/服化道参考图 asset id. */
  stylingAssetId: z.string().optional(),
  age: z.number().optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  /** 职业/身份. */
  occupation: z.string().optional(),
  createdAt: z.number(),
})
export type Character = z.infer<typeof CharacterSchema>

export const LocationSchema = z
  .object({
    id: LocationIdSchema,
    name: z.string(),
    description: z.string().optional(),
    imageAssetId: z.string().optional(),
    groupName: z.string().optional(),
    createdAt: z.number(),
  })
  .strict()
export type Location = z.infer<typeof LocationSchema>

export const PropSchema = z.object({
  id: PropIdSchema,
  name: z.string(),
  description: z.string().optional(),
  category: z.string().optional(),
  createdAt: z.number(),
})
export type Prop = z.infer<typeof PropSchema>

/**
 * A storyboard shot. Metadata lives inside the workspace CRDT (see
 * WorkspaceSnapshot.shots); `number` is derived from scene/shot order at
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
  /** Inline character mentions: offsets into `description` (UTF-16). */
  mentions: z.array(InlineMentionSchema).optional(),
  assetId: z.string().optional(),
  canvasX: z.number().optional(),
  canvasY: z.number().optional(),
  createdAt: z.number(),
})
export type Shot = z.infer<typeof ShotSchema>

/**
 * A scene is a derived projection over `sceneHeading` block nodes; it is never
 * stored as an independently authoritative table.
 */
export type Scene = {
  id: SceneId
  episodeId: EpisodeId
  headingBlockId: BlockId
  locationId: LocationId | null
  order: number
  status: SceneStatus
}

// ─── Workspace snapshot ──────────────────────────────────────────────────────

/**
 * Per-scene production state (制片胶卷): the roll is derived from the scene,
 * this record carries only what generation produces — the finalized roll
 * storyboard image, the selected video version, and the continuity mode.
 */
export const SceneProductionSchema = z.object({
  sceneId: SceneIdSchema,
  /** 分镜图定稿 — the roll-level storyboard image used as the video's first frame. */
  storyboardAssetId: z.string().optional(),
  /** 历史版本里选中的成片 asset id. */
  videoSelectedAssetId: z.string().optional(),
  /** 接力设置:尾帧接力 = previous roll's last frame as this roll's first frame. */
  continuity: z.enum(['natural', 'lastFrame']).optional(),
})
export type SceneProduction = z.infer<typeof SceneProductionSchema>

/** Film-level production settings (美术风格/清晰度/制作水平/胶卷时长预算). */
export const ProductionSettingsSchema = z.object({
  artStyle: z.string().optional(),
  resolution: z.enum(['480p', '720p', '1080p']).optional(),
  productionLevel: z.enum(['classic', 'ultra']).optional(),
  /** 胶卷总时长预算(秒);各镜头时长之和必须正好等于它。 */
  budgetSec: z.number().int().min(1).max(60),
})
export type ProductionSettings = z.infer<typeof ProductionSettingsSchema>

export const DEFAULT_PRODUCTION_SETTINGS: ProductionSettings = { budgetSec: 15 }

export const EpisodeSnapshotSchema = z.object({
  episodeId: EpisodeIdSchema,
  title: z.string(),
  blocks: z.array(ScriptNodeSchema),
})
export type EpisodeSnapshot = z.infer<typeof EpisodeSnapshotSchema>

export const WorkspaceSnapshotSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  episodes: z.record(EpisodeIdSchema, EpisodeSnapshotSchema),
  shots: z.record(ShotIdSchema, ShotSchema).optional(),
  production: z.record(SceneIdSchema, SceneProductionSchema).optional(),
  productionSettings: ProductionSettingsSchema.optional(),
})
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>
