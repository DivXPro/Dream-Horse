import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { StageBlobRef } from '@dreamloom/script-core'
import { LOCAL_USER_ID } from '../identity.js'

/** 用户表:单机版只有一行固定本地用户(种子见 src/identity.ts)。 */
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: integer('createdAt').notNull(),
})

/** 工作区注册表; :workspaceId 路由参数经 tenancy 钩子校验注册后才放行。 */
export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default(LOCAL_USER_ID),
  name: text('name').notNull(),
  createdAt: integer('createdAt').notNull(),
}, (t) => [index('workspaces_user_idx').on(t.userId)])

export const workspaceSnapshot = sqliteTable('workspace_snapshot', {
  workspaceId: text('workspaceId').primaryKey(),
  snapshotBytes: text('snapshotBytes').notNull(), // base64
  frontier: text('frontier').notNull(),
  version: text('version').notNull(), // base64
  createdAt: integer('createdAt').notNull(),
})

export const workspaceUpdates = sqliteTable(
  'workspace_updates',
  {
    workspaceId: text('workspaceId').notNull(),
    sequence: integer('sequence').notNull(),
    bytes: text('bytes').notNull(), // base64
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.sequence] })],
)

export const localPreferences = sqliteTable(
  'local_preferences',
  {
    workspaceId: text('workspaceId').notNull(),
    key: text('key').notNull(),
    value: text('value', { mode: 'json' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] })],
)

export const characters = sqliteTable('characters', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  name: text('name').notNull(),
  bio: text('bio'),
  appearance: text('appearance'),
  age: integer('age'),
  gender: text('gender', { enum: ['male', 'female', 'other'] }),
  occupation: text('occupation'),
  color: text('color').notNull(),
  avatarAssetId: text('avatarAssetId'),
  stylingNote: text('stylingNote'),
  stylingAssetId: text('stylingAssetId'),
  stylingThreeViewAssetId: text('stylingThreeViewAssetId'),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})

export const locations = sqliteTable('locations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  groupName: text('groupName'),
  imageAssetId: text('imageAssetId'),
  multiViewAssetId: text('multiViewAssetId'),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})

export const props = sqliteTable('props', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  category: text('category'),
  imageAssetId: text('imageAssetId'),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})

export const worldSettings = sqliteTable('world_settings', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  name: text('name').notNull(),
  content: text('content').notNull(),
  sortOrder: integer('sortOrder').notNull(),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
}, (t) => [index('world_settings_ws_order_idx').on(t.workspaceId, t.sortOrder, t.createdAt)])

export const characterRelations = sqliteTable('character_relations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  fromCharacterId: text('fromCharacterId').notNull(),
  toCharacterId: text('toCharacterId').notNull(),
  label: text('label').notNull(),
  createdAt: integer('createdAt').notNull(),
})

export const locationRelations = sqliteTable('location_relations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  fromLocationId: text('fromLocationId').notNull(),
  toLocationId: text('toLocationId').notNull(),
  label: text('label').notNull(),
  createdAt: integer('createdAt').notNull(),
})

export const assets = sqliteTable('assets', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  type: text('type', {
    enum: ['character_avatar', 'character_styling', 'location_image', 'prop_image', 'storyboard_shot', 'production_shot', 'shot_video', 'video_last_frame', 'reference_audio'],
  }).notNull(),
  // The storage object key is the asset id itself (see src/storage/).
  mimeType: text('mimeType').notNull(),
  width: integer('width'),
  height: integer('height'),
  createdAt: integer('createdAt').notNull(),
})

export const VIDEO_GEN_JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const
export type VideoGenJobStatus = (typeof VIDEO_GEN_JOB_STATUSES)[number]

export const videoGenJobs = sqliteTable(
  'video_gen_jobs',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
    provider: text('provider').notNull(),
    model: text('model'),
    status: text('status', { enum: VIDEO_GEN_JOB_STATUSES }).notNull(),
    requestJson: text('requestJson', { mode: 'json' }).notNull(),
    assetIdsJson: text('assetIdsJson', { mode: 'json' }),
    /** 尾帧接力: last frame extracted from the first finalized video asset. */
    lastFrameAssetId: text('lastFrameAssetId'),
    providerTaskId: text('providerTaskId'),
    errorCode: text('errorCode'),
    errorMessage: text('errorMessage'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [index('video_gen_jobs_ws_created_idx').on(t.workspaceId, t.createdAt)],
)
export const VIDEO_PROVIDER_RESOURCE_KINDS = ['subject', 'voice'] as const
export const VIDEO_PROVIDER_RESOURCE_STATUSES = ['processing', 'succeeded', 'failed'] as const

/** Workspace-scoped subject/voice resources created on a video provider. */
export const videoProviderResources = sqliteTable(
  'video_provider_resources',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
    provider: text('provider').notNull(),
    kind: text('kind', { enum: VIDEO_PROVIDER_RESOURCE_KINDS }).notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: text('status', { enum: VIDEO_PROVIDER_RESOURCE_STATUSES }).notNull(),
    providerTaskId: text('providerTaskId'),
    externalId: text('externalId'),
    characterId: text('characterId'),
    sourceAssetIdsJson: text('sourceAssetIdsJson', { mode: 'json' }),
    errorCode: text('errorCode'),
    errorMessage: text('errorMessage'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [
    index('video_provider_resources_ws_kind_idx').on(t.workspaceId, t.kind, t.createdAt),
    index('video_provider_resources_ws_character_idx').on(t.workspaceId, t.characterId),
  ],
)


export const providerSettings = sqliteTable(
  'provider_settings',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
    userId: text('userId').notNull(),
    payload: text('payload').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [index('provider_settings_workspace_idx').on(t.workspaceId)],
)

export const IMAGE_GEN_JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const
export type ImageGenJobStatus = (typeof IMAGE_GEN_JOB_STATUSES)[number]

export const imageGenJobs = sqliteTable(
  'image_gen_jobs',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
    provider: text('provider').notNull(),
    model: text('model'),
    status: text('status', { enum: IMAGE_GEN_JOB_STATUSES }).notNull(),
    requestJson: text('requestJson', { mode: 'json' }).notNull(),
    assetIdsJson: text('assetIdsJson', { mode: 'json' }),
    providerTaskId: text('providerTaskId'),
    errorCode: text('errorCode'),
    errorMessage: text('errorMessage'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [index('image_gen_jobs_ws_created_idx').on(t.workspaceId, t.createdAt)],
)

export const agentSessions = sqliteTable(
  'agent_sessions',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
    // 归属用户:单机版恒为固定本地用户(见 src/identity.ts);不加 FK——
    // sqlite 外键开启时不允许 ADD COLUMN 带 REFERENCES 的非 NULL 默认值。
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    title: text('title').notNull(),
    provider: text('provider'),
    model: text('model'),
    createdAt: integer('createdAt').notNull(),
    updatedAt: integer('updatedAt').notNull(),
  },
  (t) => [index('agent_sessions_ws_updated_idx').on(t.workspaceId, t.updatedAt)],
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
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [index('agent_messages_session_idx').on(t.sessionId, t.createdAt)],
)

export const agentAttachments = sqliteTable(
  'agent_attachments',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    sessionId: text('sessionId').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
    storageKey: text('storageKey').notNull().unique(),
    originalName: text('originalName').notNull(),
    mimeType: text('mimeType').notNull(),
    sizeBytes: integer('sizeBytes').notNull(),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [
    index('agent_attachments_ws_session_idx').on(t.workspaceId, t.sessionId),
    index('agent_attachments_session_created_idx').on(t.sessionId, t.createdAt),
  ],
)

export const agentAttachmentQuotaReservations = sqliteTable('agent_attachment_quota_reservations', {
  sessionId: text('sessionId').primaryKey().references(() => agentSessions.id, { onDelete: 'cascade' }),
  workspaceId: text('workspaceId').notNull(),
  userId: text('userId').notNull().default(LOCAL_USER_ID),
  reservedBytes: integer('reservedBytes').notNull(),
})

export const scene3dCloneGroups = sqliteTable('scene3d_clone_groups', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  userId: text('userId').notNull().default(LOCAL_USER_ID),
  state: text('state', { enum: ['pending', 'committed'] }).notNull().default('pending'),
  createdAt: integer('createdAt').notNull(),
  committedAt: integer('committedAt'),
})

export const scene3dScenes = sqliteTable(
  'scene3d_scenes',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    name: text('name').notNull(),
    scope: text('scope', { enum: ['workspace', 'global'] }).notNull(),
    sourceSceneId: text('sourceSceneId'),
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
    index('scene3d_scenes_ws_scope_idx').on(t.workspaceId, t.scope),
    index('scene3d_scenes_clone_group_idx').on(t.cloneGroupId),
  ],
)

export const scene3dLibraryEntries = sqliteTable(
  'scene3d_library_entries',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    kind: text('kind', { enum: ['model', 'pose', 'animation'] }).notNull(),
    name: text('name').notNull(),
    scope: text('scope', { enum: ['workspace', 'global'] }).notNull(),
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
    index('scene3d_library_entries_ws_scope_idx').on(t.workspaceId, t.scope),
    index('scene3d_library_entries_clone_group_idx').on(t.cloneGroupId),
  ],
)

export const scene3dBlobs = sqliteTable('scene3d_blobs', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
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
    workspaceId: text('workspaceId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    blobId: text('blobId').notNull()
      .references(() => scene3dBlobs.id, { onDelete: 'cascade' }),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.blobId] }),
    index('scene3d_blob_grants_blob_idx').on(t.blobId),
  ],
)

export const scene3dWriteOperations = sqliteTable(
  'scene3d_write_operations',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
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
    workspaceId: text('workspaceId').notNull(),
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
    workspaceId: text('workspaceId').notNull(),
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
