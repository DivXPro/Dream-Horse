import type { AuthorityRecord } from '@dreamerbird/workbench/collaboration'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { sql } from 'drizzle-orm'
import type { DramaMedium, DramaPrimaryLanguage, ReplaceEntityImageCommand, StageBlobRef } from '@dreamloom/script-core'
import { LOCAL_USER_ID } from '../local-user.js'

/** 用户表:单机版只有一行固定本地用户(种子见 src/identity.ts)。 */
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: integer('createdAt').notNull(),
})

/** 剧目注册表; :dramaId 路由参数经 tenancy 钩子校验注册后才放行。 */
export const dramas = sqliteTable('dramas', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default(LOCAL_USER_ID),
  name: text('name').notNull(),
  medium: text('medium', { enum: ['film', 'series', 'interactive'] }).$type<DramaMedium>().notNull().default('series'),
  primaryLanguage: text('primaryLanguage').$type<DramaPrimaryLanguage>(),
  createdAt: integer('createdAt').notNull(),
}, (t) => [index('dramas_user_idx').on(t.userId)])

/** 剧目访问控制。创建者列不代表共享权限，所有访问都检查此成员关系。 */
export const dramaMembers = sqliteTable('drama_members', {
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull(),
  role: text('role', { enum: ['owner', 'editor', 'viewer'] }).notNull(),
  createdAt: integer('createdAt').notNull(),
}, (t) => [
  primaryKey({ columns: [t.dramaId, t.userId] }),
  index('drama_members_user_idx').on(t.userId, t.dramaId),
])

export const productionPositions = sqliteTable('production_positions', {
  dramaId: text('dramaId').notNull().references(() => dramas.id, { onDelete: 'cascade' }),
  userId: text('userId').notNull(),
  episodeId: text('episodeId').notNull(),
  sceneId: text('sceneId').notNull(),
  rollId: text('rollId'),
}, (table) => [primaryKey({ columns: [table.dramaId, table.userId] })])

/** 剧集大纲的旁路数据。集名/顺序仍以 Loro 会话中的 episode 元数据为准。 */
export const seriesEpisodeOutlines = sqliteTable(
  'series_episode_outlines',
  {
    dramaId: text('dramaId').notNull(),
    episodeId: text('episodeId').notNull(),
    synopsis: text('synopsis').notNull().default(''),
    durationMinutes: integer('durationMinutes'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.dramaId, t.episodeId] }),
    index('series_episode_outlines_drama_updated_idx').on(t.dramaId, t.updatedAt),
  ],
)

/** 电影的全片概览。一张蓝图对应一部电影。 */
export const filmBlueprints = sqliteTable('film_blueprints', {
  dramaId: text('dramaId').primaryKey(),
  logline: text('logline').notNull().default(''),
  synopsis: text('synopsis').notNull().default(''),
  runtimeMinutes: integer('runtimeMinutes'),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})

/** 电影节拍。幕用 actLabel 分组，时间码只做节奏参考，不参与校验。 */
export const filmBeats = sqliteTable(
  'film_beats',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    actLabel: text('actLabel').notNull().default('第一幕'),
    sortOrder: integer('sortOrder').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    beatType: text('beatType'),
    approxMinute: integer('approxMinute'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [index('film_beats_drama_order_idx').on(t.dramaId, t.sortOrder)],
)

export const dramaSnapshot = sqliteTable('drama_snapshot', {
  dramaId: text('dramaId').primaryKey(),
  snapshotBytes: text('snapshotBytes').notNull(), // base64
  frontier: text('frontier').notNull(),
  version: text('version').notNull(), // base64
  createdAt: integer('createdAt').notNull(),
})

export const dramaUpdates = sqliteTable(
  'drama_updates',
  {
    dramaId: text('dramaId').notNull(),
    sequence: integer('sequence').notNull(),
    bytes: text('bytes').notNull(), // base64
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [primaryKey({ columns: [t.dramaId, t.sequence] })],
)

export const localPreferences = sqliteTable(
  'local_preferences',
  {
    dramaId: text('dramaId').notNull(),
    key: text('key').notNull(),
    value: text('value', { mode: 'json' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.dramaId, t.key] })],
)

export const characters = sqliteTable('characters', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull(),
  name: text('name').notNull(),
  bio: text('bio'),
  appearance: text('appearance'),
  age: integer('age'),
  gender: text('gender', { enum: ['male', 'female', 'other'] }),
  occupation: text('occupation'),
  color: text('color').notNull(),
  avatarAssetId: text('avatarAssetId'),
  voiceResourceId: text('voiceResourceId'),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})

export const CHARACTER_LOOK_ASSET_ROLES = ['frontal', 'reference', 'three_view'] as const
export type CharacterLookAssetRole = (typeof CHARACTER_LOOK_ASSET_ROLES)[number]

/**
 * 角色定妆造型。一个角色可有多套;`isDefault` 造型是本期唯一参与生成的造型。
 * 默认造型的唯一性由部分唯一索引保证(仅约束 is_default 为真的行)。
 */
export const characterLooks = sqliteTable(
  'character_looks',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    characterId: text('characterId').notNull(),
    name: text('name').notNull(),
    stylingNote: text('stylingNote'),
    isDefault: integer('isDefault', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [
    index('character_looks_ws_character_idx').on(t.dramaId, t.characterId),
    // `WHERE is_default` 同时适用于 sqlite(1/0)与 Postgres(boolean)。
    uniqueIndex('character_looks_character_default_uidx')
      .on(t.characterId)
      .where(sql`${t.isDefault}`),
  ],
)

/** 造型与现有 assets 的关联;图片二进制仍由对象存储管理。 */
export const characterLookAssets = sqliteTable(
  'character_look_assets',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    lookId: text('lookId').notNull(),
    assetId: text('assetId').notNull(),
    role: text('role', { enum: CHARACTER_LOOK_ASSET_ROLES }).notNull(),
    sortOrder: integer('sortOrder').notNull(),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [
    index('character_look_assets_ws_look_idx').on(t.dramaId, t.lookId, t.sortOrder),
    index('character_look_assets_asset_idx').on(t.assetId),
  ],
)

export const sets = sqliteTable('sets', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  groupName: text('groupName'),
  imageAssetId: text('imageAssetId'),
  topViewAssetId: text('topViewAssetId'),
  multiViewAssetId: text('multiViewAssetId'),
  stageSceneId: text('stageSceneId').references(() => scene3dScenes.id, { onDelete: 'set null' }),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})

export const props = sqliteTable('props', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  category: text('category'),
  imageAssetId: text('imageAssetId'),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})

export const worldbuildingSettings = sqliteTable('worldbuilding_settings', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull(),
  name: text('name').notNull(),
  content: text('content').notNull(),
  sortOrder: integer('sortOrder').notNull(),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
}, (t) => [index('worldbuilding_settings_ws_order_idx').on(t.dramaId, t.sortOrder, t.createdAt)])

export const characterRelations = sqliteTable('character_relations', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull(),
  fromCharacterId: text('fromCharacterId').notNull(),
  toCharacterId: text('toCharacterId').notNull(),
  label: text('label').notNull(),
  createdAt: integer('createdAt').notNull(),
})

export const setRelations = sqliteTable('set_relations', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull(),
  fromSetId: text('fromSetId').notNull(),
  toSetId: text('toSetId').notNull(),
  label: text('label').notNull(),
  createdAt: integer('createdAt').notNull(),
})

export const assets = sqliteTable('assets', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull(),
  type: text('type', {
    enum: ['character_avatar', 'character_styling', 'character_look_composite', 'set_image', 'location_image', 'prop_image', 'storyboard_shot', 'production_shot', 'production_image', 'production_style_reference', 'production_video', 'shot_video', 'video_last_frame', 'video_preview_frame', 'reference_audio'],
  }).notNull(),
  // The storage object key is the asset id itself (see src/storage/).
  mimeType: text('mimeType').notNull(),
  width: integer('width'),
  height: integer('height'),
  sourceVideoAssetId: text('sourceVideoAssetId').references((): AnySQLiteColumn => assets.id, { onDelete: 'set null' }),
  createdAt: integer('createdAt').notNull(),
}, (t) => [index('assets_source_video_idx').on(t.sourceVideoAssetId)])

export const entityImageVersions = sqliteTable('entity_image_versions', {
  sequence: integer('sequence').primaryKey({ autoIncrement: true }),
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull(),
  entityId: text('entityId').notNull(),
  slot: text('slot').$type<ReplaceEntityImageCommand['slot']>().notNull(),
  assetId: text('assetId').notNull().references(() => assets.id, { onDelete: 'cascade' }),
}, (t) => [
  uniqueIndex('entity_image_versions_slot_asset_uidx').on(t.dramaId, t.slot, t.entityId, t.assetId),
  index('entity_image_versions_asset_idx').on(t.assetId),
])

export const mediaDirectories = sqliteTable('media_directories', {
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull(),
  id: text('id').notNull(),
  name: text('name').notNull(),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('createdAt').notNull(),
}, (t) => [primaryKey({ columns: [t.dramaId, t.userId, t.id] })])

export const mediaEntries = sqliteTable('media_entries', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull().references(() => dramas.id, { onDelete: 'cascade' }),
  userId: text('userId').notNull(),
  title: text('title').notNull(),
  createdAt: integer('createdAt').notNull(),
}, (t) => [index('media_entries_user_idx').on(t.userId, t.createdAt), index('media_entries_drama_idx').on(t.dramaId)])

export const mediaEntryAssets = sqliteTable('media_entry_assets', {
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull(),
  entryId: text('entryId').notNull().references(() => mediaEntries.id, { onDelete: 'cascade' }),
  assetId: text('assetId').notNull().references(() => assets.id, { onDelete: 'cascade' }),
  role: text('role', { enum: ['frontal', 'reference', 'three_view', 'main', 'top_view', 'multi_view'] }),
  position: integer('position').notNull(),
}, (t) => [
  primaryKey({ columns: [t.entryId, t.assetId] }),
  index('media_entry_assets_asset_idx').on(t.assetId),
])

export const mediaDirectoryEntries = sqliteTable('media_directory_entries', {
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull(),
  directoryId: text('directoryId').notNull(),
  entryId: text('entryId').notNull().references(() => mediaEntries.id, { onDelete: 'cascade' }),
}, (t) => [
  primaryKey({ columns: [t.entryId, t.directoryId] }),
  index('media_directory_entries_user_idx').on(t.userId, t.directoryId),
])

export const VIDEO_GEN_JOB_STATUSES = [
  'queued',
  'preparing_subject',
  'submitting_video',
  'running',
  'finalizing',
  'succeeded',
  'failed',
] as const
export type VideoGenJobStatus = (typeof VIDEO_GEN_JOB_STATUSES)[number]

export const videoGenJobs = sqliteTable(
  'video_gen_jobs',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    provider: text('provider').notNull(),
    model: text('model'),
    status: text('status', { enum: VIDEO_GEN_JOB_STATUSES }).notNull(),
    requestJson: text('requestJson', { mode: 'json' }).notNull(),
    assetIdsJson: text('assetIdsJson', { mode: 'json' }),
    attempt: integer('attempt').default(0).notNull(),
    leaseUntil: integer('leaseUntil'),
    /** 尾帧接力: last frame extracted from the first finalized video asset. */
    lastFrameAssetId: text('lastFrameAssetId'),
    providerTaskId: text('providerTaskId'),
    /** 审计快照(设计 7.3):原始/规范化/最终提交提示词分开保存。 */
    prompt: text('prompt'),
    composedPrompt: text('composedPrompt'),
    providerPrompt: text('providerPrompt'),
    promptEngine: text('promptEngine'),
    /** 使用的主体资源、造型、素材版本与最终 Provider 引用 ID。 */
    subjectBindingsJson: text('subjectBindingsJson', { mode: 'json' }),
    /** 主体降级原因(素材不足、Provider 不支持等)。 */
    subjectDegradedJson: text('subjectDegradedJson', { mode: 'json' }),
    errorCode: text('errorCode'),
    errorMessage: text('errorMessage'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [index('video_gen_jobs_ws_created_idx').on(t.dramaId, t.createdAt)],
)
export const VIDEO_PROVIDER_RESOURCE_KINDS = ['subject', 'voice'] as const
export const VIDEO_PROVIDER_RESOURCE_STATUSES = ['queued', 'processing', 'succeeded', 'failed'] as const

/** Drama-scoped subject/voice resources created on a video provider. */
export const videoProviderResources = sqliteTable(
  'video_provider_resources',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    provider: text('provider').notNull(),
    kind: text('kind', { enum: VIDEO_PROVIDER_RESOURCE_KINDS }).notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: text('status', { enum: VIDEO_PROVIDER_RESOURCE_STATUSES }).notNull(),
    providerTaskId: text('providerTaskId'),
    externalId: text('externalId'),
    origin: text('origin', { enum: ['custom', 'provider_preset'] }).notNull().default('custom'),
    sampleAssetId: text('sampleAssetId'),
    characterId: text('characterId'),
    /** 主体对应的定妆造型;历史记录允许为空。 */
    lookId: text('lookId'),
    /** 身份图、造型图及其顺序的规范化内容指纹。 */
    sourceRevision: text('sourceRevision'),
    /** Provider 区域与凭据环境的不可逆配置指纹。 */
    providerConfigHash: text('providerConfigHash'),
    /** 异步调度与重试信息。 */
    attemptCount: integer('attemptCount').notNull().default(0),
    nextAttemptAt: integer('nextAttemptAt'),
    sourceAssetIdsJson: text('sourceAssetIdsJson', { mode: 'json' }),
    errorCode: text('errorCode'),
    errorMessage: text('errorMessage'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [
    index('video_provider_resources_ws_kind_idx').on(t.dramaId, t.kind, t.createdAt),
    index('video_provider_resources_ws_character_idx').on(t.dramaId, t.characterId),
    uniqueIndex('video_provider_resources_preset_idx').on(
      t.dramaId,
      t.provider,
      t.kind,
      t.origin,
      t.externalId,
    ),
    uniqueIndex('video_provider_resources_subject_version_uidx').on(
      t.dramaId,
      t.provider,
      t.providerConfigHash,
      t.characterId,
      t.lookId,
      t.sourceRevision,
    ),
    index('video_provider_resources_due_idx').on(t.status, t.nextAttemptAt),
  ],
)


export const providerSettings = sqliteTable(
  'provider_settings',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull(),
    payload: text('payload').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [index('provider_settings_drama_idx').on(t.dramaId)],
)

export const artStyles = sqliteTable('art_styles', {
  id: text('id').notNull(),
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  film: text('film').notNull(),
  imagePrompt: text('imagePrompt').notNull(),
  videoPrompt: text('videoPrompt').notNull(),
  referenceImage: text('referenceImage'),
  archived: integer('archived', { mode: 'boolean' }).notNull(),
  createdAt: integer('createdAt').notNull(),
}, (table) => [primaryKey({ columns: [table.dramaId, table.userId, table.id] })])

export const IMAGE_GEN_JOB_STATUSES = ['queued', 'running', 'finalizing', 'succeeded', 'failed'] as const
export type ImageGenJobStatus = (typeof IMAGE_GEN_JOB_STATUSES)[number]

export const imageGenJobs = sqliteTable(
  'image_gen_jobs',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    editReferenceUserId: text('editReferenceUserId'),
    provider: text('provider').notNull(),
    model: text('model'),
    status: text('status', { enum: IMAGE_GEN_JOB_STATUSES }).notNull(),
    requestJson: text('requestJson', { mode: 'json' }).notNull(),
    assetIdsJson: text('assetIdsJson', { mode: 'json' }),
    attempt: integer('attempt').default(0).notNull(),
    leaseUntil: integer('leaseUntil'),
    providerTaskId: text('providerTaskId'),
    errorCode: text('errorCode'),
    errorMessage: text('errorMessage'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [
    index('image_gen_jobs_ws_created_idx').on(t.dramaId, t.createdAt),
    index('image_gen_jobs_edit_references_idx').on(t.dramaId, t.editReferenceUserId, t.status, t.updatedAt, t.id),
  ],
)

export const agentSessions = sqliteTable(
  'agent_sessions',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    // 归属用户:单机版恒为固定本地用户(见 src/identity.ts);不加 FK——
    // sqlite 外键开启时不允许 ADD COLUMN 带 REFERENCES 的非 NULL 默认值。
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    title: text('title').notNull(),
    provider: text('provider'),
    model: text('model'),
    modelOverride: integer('modelOverride', { mode: 'boolean' }).notNull().default(false),
    /** Non-null when the session is pinned; newer pinned sessions sort first. */
    pinnedAt: integer('pinnedAt'),
    /** Non-null when archived: hidden from the active history list. */
    archivedAt: integer('archivedAt'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [index('agent_sessions_ws_updated_idx').on(t.dramaId, t.updatedAt)],
)

export const agentMessages = sqliteTable(
  'agent_messages',
  {
    id: text('id').primaryKey(),
    sessionId: text('sessionId')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'assistant', 'system'] }).notNull(),
    /** UIMessage parts 全量(文本 + tool 调用 + 结果),JSON 序列化。 */
    partsJson: text('partsJson', { mode: 'json' }).notNull(),
    /** 隐性引用等 UIMessage metadata;不进入聊天文本展示。 */
    metadataJson: text('metadataJson', { mode: 'json' }),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [index('agent_messages_session_idx').on(t.sessionId, t.createdAt)],
)

export const agentMcpCredentials = sqliteTable(
  'agent_mcp_credentials',
  {
    refreshTokenHash: text('refreshTokenHash').primaryKey(),
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull(),
    sessionId: text('sessionId').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
    scopes: text('scopes', { mode: 'json' }).$type<string[]>().notNull(),
    expiresAt: integer('expiresAt').notNull(),
    oauthBinding: text('oauthBinding'),
    oauthFamilyId: text('oauthFamilyId'),
    rotatedAt: integer('rotatedAt'),
  },
  (table) => [
    index('agent_mcp_credentials_session_idx').on(table.sessionId),
    index('agent_mcp_credentials_expiry_idx').on(table.expiresAt),
    index('agent_mcp_credentials_oauth_family_idx').on(table.oauthFamilyId),
  ],
)

export const agentMcpOAuthRequests = sqliteTable(
  'agent_mcp_oauth_requests',
  {
    requestHash: text('requestHash').primaryKey(),
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull(),
    sessionId: text('sessionId').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
    scopes: text('scopes', { mode: 'json' }).$type<string[]>().notNull(),
    binding: text('binding').notNull(),
    redirectUri: text('redirectUri').notNull(),
    challenge: text('challenge').notNull(),
    state: text('state'),
    approved: integer('approved', { mode: 'boolean' }).notNull(),
    expiresAt: integer('expiresAt').notNull(),
  },
  (table) => [
    index('agent_mcp_oauth_requests_session_idx').on(table.sessionId),
    index('agent_mcp_oauth_requests_expiry_idx').on(table.expiresAt),
  ],
)

export const agentAttachments = sqliteTable(
  'agent_attachments',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    sessionId: text('sessionId').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
    storageKey: text('storageKey').notNull().unique(),
    originalName: text('originalName').notNull(),
    mimeType: text('mimeType').notNull(),
    sizeBytes: integer('sizeBytes').notNull(),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [
    index('agent_attachments_ws_session_idx').on(t.dramaId, t.sessionId),
    index('agent_attachments_session_created_idx').on(t.sessionId, t.createdAt),
  ],
)

export const agentAttachmentQuotaReservations = sqliteTable('agent_attachment_quota_reservations', {
  sessionId: text('sessionId').primaryKey().references(() => agentSessions.id, { onDelete: 'cascade' }),
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull().default(LOCAL_USER_ID),
  reservedBytes: integer('reservedBytes').notNull(),
})

export const scene3dCloneGroups = sqliteTable('scene3d_clone_groups', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull().default(LOCAL_USER_ID),
  state: text('state', { enum: ['pending', 'committed'] }).notNull().default('pending'),
  createdAt: integer('createdAt').notNull(),
  committedAt: integer('committedAt'),
})

export const scene3dScenes = sqliteTable(
  'scene3d_scenes',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    name: text('name').notNull(),
    scope: text('scope', { enum: ['drama', 'global'] }).notNull(),
    sourceSceneId: text('sourceSceneId'),
    coverVersion: text('coverVersion'),
    coverLocked: integer('coverLocked', { mode: 'boolean' }).notNull().default(false),
    coverJpeg: text('coverJpeg'),
    collaboration: integer('collaboration', { mode: 'boolean' }).notNull().default(false),
    stateJson: text('stateJson', { mode: 'json' }),
    stateVersion: integer('stateVersion').notNull().default(1),
    blobRefsJson: text('blobRefsJson', { mode: 'json' })
      .$type<StageBlobRef[]>()
      .notNull()
      .default([]),
    referenceOperationId: text('referenceOperationId').notNull().default(''),
    libraryEntryIdsJson: text('libraryEntryIdsJson', { mode: 'json' })
      .$type<string[]>()
      .notNull(),
    cloneGroupId: text('cloneGroupId').references(() => scene3dCloneGroups.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull().default(1),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [
    index('scene3d_scenes_ws_scope_idx').on(t.dramaId, t.scope),
    index('scene3d_scenes_clone_group_idx').on(t.cloneGroupId),
  ],
)

// Presence of this row distinguishes protocol 4 from legacy shared scenes.
// Keep the pre-upgrade document intact until the activation is rolled back.
type SceneBackup = Pick<typeof scene3dScenes.$inferSelect,
  'stateJson' | 'stateVersion' | 'blobRefsJson' | 'libraryEntryIdsJson' | 'revision'>

export const scene3dAuthorities = sqliteTable('scene3d_authorities', {
  sceneId: text('sceneId').primaryKey().references(() => scene3dScenes.id, { onDelete: 'cascade' }),
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull(),
  backupJson: text('backupJson', { mode: 'json' }).$type<SceneBackup>().notNull(),
  createdAt: integer('createdAt').notNull(),
})

// The host scene revision points to the current version. Restoring a version
// starts a new SDK incarnation without rewinding the host revision.
function authorityVersionTable<T extends string>(name: T, parent: AnySQLiteColumn) {
  return sqliteTable(
    name,
    {
      sceneId: text('sceneId').notNull().references(() => parent, { onDelete: 'cascade' }),
      dramaId: text('dramaId').notNull(),
      userId: text('userId').notNull(),
      revision: integer('revision').notNull(),
      incarnation: text('incarnation').notNull(),
      authorityRevision: integer('authorityRevision').notNull(),
      reservedFence: integer('reservedFence').notNull(),
      recordJson: text('recordJson', { mode: 'json' }).$type<AuthorityRecord>().notNull(),
      createdAt: integer('createdAt').notNull(),
    },
    (t) => [primaryKey({ columns: [t.sceneId, t.revision] })],
  )
}

export const scene3dAuthorityVersions = authorityVersionTable('scene3d_authority_versions', scene3dAuthorities.sceneId)
export const scene3dArchivedVersions = authorityVersionTable('scene3d_archived_versions', scene3dScenes.id)

// Trusted recovery point retained through subsequent private saves and
// reactivations. Its reference operation remains pinned until scene deletion.
export const scene3dAuthorityArchives = sqliteTable('scene3d_authority_archives', {
  referenceOperationId: text('referenceOperationId').primaryKey(),
  sceneId: text('sceneId').notNull().references(() => scene3dScenes.id, { onDelete: 'cascade' }),
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull(),
  revision: integer('revision').notNull(),
  recordJson: text('recordJson', { mode: 'json' }).$type<AuthorityRecord>().notNull(),
  blobRefsJson: text('blobRefsJson', { mode: 'json' }).$type<StageBlobRef[]>().notNull(),
  libraryEntryIdsJson: text('libraryEntryIdsJson', { mode: 'json' }).$type<string[]>().notNull(),
  createdAt: integer('createdAt').notNull(),
}, (t) => [index('scene3d_authority_archives_scene_idx').on(t.sceneId)])

export const scene3dPatchReceipts = sqliteTable(
  'scene3d_patch_receipts',
  {
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull(),
    sceneId: text('sceneId').notNull().references(() => scene3dScenes.id, { onDelete: 'cascade' }),
    commitId: text('commitId').notNull(),
    requestHash: text('requestHash').notNull(),
    revision: integer('revision').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.dramaId, t.sceneId, t.userId, t.commitId] }),
    index('scene3d_patch_receipts_scene_idx').on(t.sceneId),
  ],
)

export const scene3dLibraryEntries = sqliteTable(
  'scene3d_library_entries',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    kind: text('kind', { enum: ['model', 'pose', 'animation'] }).notNull(),
    name: text('name').notNull(),
    scope: text('scope', { enum: ['drama', 'global'] }).notNull(),
    sourceEntryId: text('sourceEntryId'),
    entryJson: text('entryJson', { mode: 'json' }).notNull(),
    blobRefsJson: text('blobRefsJson', { mode: 'json' })
      .$type<StageBlobRef[]>()
      .notNull()
      .default([]),
    referenceOperationId: text('referenceOperationId').notNull().default(''),
    cloneGroupId: text('cloneGroupId').references(() => scene3dCloneGroups.id, { onDelete: 'cascade' }),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [
    index('scene3d_library_entries_ws_scope_idx').on(t.dramaId, t.scope),
    index('scene3d_library_entries_clone_group_idx').on(t.cloneGroupId),
  ],
)

export const scene3dBlobs = sqliteTable('scene3d_blobs', {
  id: text('id').primaryKey(),
  dramaId: text('dramaId').notNull(),
  userId: text('userId').notNull().default(LOCAL_USER_ID),
  sha256: text('sha256').notNull(),
  mimeType: text('mimeType').notNull(),
  sizeBytes: integer('sizeBytes').notNull(),
  storageKey: text('storageKey').notNull(),
  createdAt: integer('createdAt').notNull(),
})

export const scene3dBlobGrants = sqliteTable(
  'scene3d_blob_grants',
  {
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    blobId: text('blobId').notNull()
      .references(() => scene3dBlobs.id, { onDelete: 'cascade' }),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.dramaId, t.blobId] }),
    index('scene3d_blob_grants_blob_idx').on(t.blobId),
  ],
)

export const scene3dWriteOperations = sqliteTable(
  'scene3d_write_operations',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    ownerType: text('ownerType', { enum: ['scene', 'library_entry'] }).notNull(),
    ownerId: text('ownerId').notNull(),
    state: text('state', { enum: ['pending', 'committed'] }).notNull().default('pending'),
    cloneGroupId: text('cloneGroupId').references(() => scene3dCloneGroups.id, { onDelete: 'cascade' }),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [
    index('scene3d_write_operations_owner_idx').on(t.ownerType, t.ownerId),
    index('scene3d_write_operations_clone_group_idx').on(t.cloneGroupId),
  ],
)

export const scene3dBlobRefs = sqliteTable(
  'scene3d_blob_refs',
  {
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    ownerType: text('ownerType', { enum: ['scene', 'library_entry'] }).notNull(),
    ownerId: text('ownerId').notNull(),
    blobId: text('blobId').notNull()
      .references(() => scene3dBlobs.id),
    role: text('role', { enum: ['model', 'animation', 'thumbnail', 'texture'] }).notNull(),
    operationId: text('operationId').notNull().default('')
      .references(() => scene3dWriteOperations.id),
    cacheState: text('cacheState', { enum: ['pending', 'committed'] })
      .notNull()
      .default('pending'),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerType, t.ownerId, t.blobId, t.role, t.operationId] }),
    index('scene3d_blob_refs_owner_idx').on(t.ownerType, t.ownerId),
    index('scene3d_blob_refs_blob_idx').on(t.blobId),
  ],
)

export const scene3dSceneLibraryEntries = sqliteTable(
  'scene3d_scene_library_entries',
  {
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    sceneId: text('sceneId').notNull()
      .references(() => scene3dScenes.id, { onDelete: 'cascade' }),
    entryId: text('entryId').notNull()
      .references(() => scene3dLibraryEntries.id, { onDelete: 'restrict' }),
    operationId: text('operationId').notNull()
      .references(() => scene3dWriteOperations.id),
    cacheState: text('cacheState', { enum: ['pending', 'committed'] })
      .notNull()
      .default('pending'),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sceneId, t.entryId, t.operationId] }),
    index('scene3d_scene_library_entries_scene_idx').on(t.sceneId),
    index('scene3d_scene_library_entries_entry_idx').on(t.entryId),
  ],
)

/**
 * 一批 AI / 手动改动。批次是变更历史的聚合单位,`source` 决定它出现在
 * Agent 信息流的哪张卡片上;`baseVersion` / `version` 是 Loro version vector
 * 的 base64,用于检测上报缺口。
 */
export const scriptEditBatch = sqliteTable(
  'script_edit_batch',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    episodeId: text('episodeId').notNull(),
    source: text('source').notNull(), // manual | quick-action | agent | revert
    instruction: text('instruction'),
    agentMessageId: text('agentMessageId'),
    toolName: text('toolName'),
    revertOf: text('revertOf'),
    baseVersion: text('baseVersion').notNull(),
    version: text('version').notNull(),
    complete: integer('complete', { mode: 'boolean' }).notNull().default(true),
    startedAt: integer('startedAt').notNull(),
    finishedAt: integer('finishedAt').notNull(),
  },
  (t) => [index('script_edit_batch_drama_idx').on(t.dramaId, t.episodeId, t.startedAt)],
)

/** 块级事件:`beforeJson` / `afterJson` 存完整块节点 + 位置锚点。 */
export const scriptEditEvent = sqliteTable(
  'script_edit_event',
  {
    id: text('id').primaryKey(),
    dramaId: text('dramaId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    batchId: text('batchId')
      .notNull()
      .references(() => scriptEditBatch.id, { onDelete: 'cascade' }),
    episodeId: text('episodeId').notNull(),
    sceneId: text('sceneId'),
    blockId: text('blockId').notNull(),
    kind: text('kind').notNull(), // insert | update | delete
    beforeJson: text('beforeJson'),
    afterJson: text('afterJson'),
    // 事件在所属批次内的 0 基位置。主键 id 与插入顺序都不保证可移植的顺序
    // (Postgres 没有 rowid 语义),所以重建必须显式按 sequence 排序。
    sequence: integer('sequence').notNull().default(0),
  },
  (t) => [
    index('script_edit_event_batch_idx').on(t.batchId),
    index('script_edit_event_drama_idx').on(t.dramaId, t.episodeId),
  ],
)
