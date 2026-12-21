export * from './schema.js'
export {
  InteractiveActionSchema,
  InteractiveAspectRatioSchema,
  DEFAULT_INTERACTIVE_ASPECT_RATIO,
  InteractiveChallengeSchema,
  InteractiveCheckSchema,
  InteractiveChoiceWindowSchema,
  InteractiveDrawChallengeSchema,
  InteractiveDrawOutcomeSchema,
  InteractiveEdgePatchSchema,
  InteractiveEdgeSchema,
  InteractiveEffectSchema,
  InteractiveFlowSchema,
  InteractiveFollowUpSchema,
  InteractiveNodeInputSchema,
  InteractiveNodePatchSchema,
  InteractiveNodeSchema,
  InteractivePluginRefSchema,
  InteractiveProjectSchema,
  InteractiveRuleSchema,
  InteractiveTemplateSchema,
  InteractiveUnlockChallengeSchema,
  InteractiveVariableSchema,
  NodeRefSchema,
  getInteractiveFlowSceneIds,
  interactiveFrameSize,
  isInteractiveFallback,
  isInteractiveSceneNode,
  matchesNodeRef,
  nextInteractiveNodePosition,
  resolveInteractiveSceneRef,
} from './interactive-project.js'
export type {
  InteractiveAction,
  InteractiveAspectRatio,
  InteractiveChallenge,
  InteractiveCheck,
  InteractiveChoiceWindow,
  InteractiveDrawChallenge,
  InteractiveDrawOutcome,
  InteractiveEdge,
  InteractiveEdgePatch,
  InteractiveEffect,
  InteractiveFlow,
  InteractiveFollowUp,
  InteractiveFollowUpOption,
  InteractiveGraphNode,
  InteractiveJumpNode,
  InteractiveNode,
  InteractiveNodePatch,
  InteractivePluginRef,
  InteractivePathBinding,
  InteractivePathResponse,
  InteractivePluginValue,
  InteractiveProject,
  InteractiveResultRef,
  InteractiveRule,
  InteractiveTemplate,
  InteractiveUnlockChallenge,
  InteractiveVariable,
  NodeRef,
} from './interactive-project.js'
export { indexChoiceGroups, isChoiceBoundary, isInteractiveBlock } from './choice-groups.js'
export type { ChoiceGroupRange, ChoiceOptionRange } from './choice-groups.js'
export { compileScreenplay, playScreenplay } from './screenplay-playtest.js'
export type {
  ScreenplayChoice,
  ScreenplayCompilation,
  ScreenplayIssue,
  ScreenplayLine,
  ScreenplayPlayback,
  ScreenplayProgram,
  ScreenplaySelection,
  ScriptBlockLocation,
} from './screenplay-playtest.js'
export * from './resource-ref.js'
export * from './script-task.js'
export * from './todo-list.js'
export * from './work-heading.js'
export * from './agent-budget.js'
export * from './stage.js'
export * from './art-styles.js'
export { seedFeatureFilm, seedFeatureFilmEntities } from './fixtures.js'
export {
  DramaSession as DramaDocument,
  DramaSession,
  createDramaSession,
  createInitialDramaSession,
  exportDramaSnapshot,
} from './drama.js'
export type { EditorBinding } from './drama.js'
export {
  CommandError,
  appendBlocks,
  createCharacterAndAssignCue,
  createEpisode,
  createSetAndAssignToScene,
  createScene,
  deleteBlock,
  deleteEpisode,
  formatSceneHeadingText,
  moveBlock,
  redo,
  renameEpisode,
  setSceneOmitted,
  undo,
  updateBlockText,
  updateBlockTextRange,
  updateBlockTextRanges,
} from './commands.js'
export type { AppendBlockInput, AppendBlocksResult, CommandResult } from './commands.js'
export {
  getEpisodeProjection,
  getSceneProjection,
  getDramaStats,
  setPreferredFormat,
} from './projection.js'
export type {
  EpisodeProjection,
  ProjectionWarning,
  SceneProjection,
  DramaStats,
} from './projection.js'
export { computeEntityStats, computeDramaEntityStats } from './entity-stats.js'
export type {
  CharacterStats,
  EntitySceneRef,
  EntityStats,
  SetStats,
} from './entity-stats.js'
export {
  DRAMA_CONTENT_LANGUAGES,
  DRAMA_PRIMARY_LANGUAGES,
  composePromptLanguage,
  detectDramaContentLanguage,
  isDramaContentLanguage,
  isDramaPrimaryLanguage,
} from './language.js'
export { collectStoryboardReferences, preferredCharacterCostume, STORYBOARD_PROMPT_TEXT } from './storyboard-references.js'
export type { DramaContentLanguage, DramaPrimaryLanguage } from './language.js'
export {
  characterLookImageCommand,
  characterLookImageKinds,
  characterLookJobRefId,
} from './character-look-image.js'
export type { CharacterLookImageCommand } from './character-look-image.js'
export { entityImageJobCommand, imageGenerationDescriptionMaxLength, replaceEntityImageCommand, setImageFields, setImageKinds, setImageSourceChanges } from './entity-image.js'
export type { EntityImageJobCommand, ReplaceEntityImageCommand, SetImageKind } from './entity-image.js'
export { COMPACTION_UPDATE_BYTES, COMPACTION_UPDATE_COUNT, shouldCompact } from './storage/compactor.js'
export { DramaNotFoundError, DramaSnapshotInvalidError } from './errors.js'
export {
  attachPersistence,
  openDramaStore,
  restoreDrama,
  snapshotRowFromSession,
} from './storage/indexeddb-store.js'
export { createHttpDramaStore } from './storage/http-store.js'
export { createHttpAssetStore, createHttpEntityStore } from './storage/http-entity-store.js'
export type { AssetStore } from './storage/http-entity-store.js'
export { base64ToBytes, bytesToBase64 } from './storage/http-protocol.js'
export type {
  PersistenceHandle,
  PersistenceStatus,
  PreferenceRow,
  SnapshotRow,
  SuggestionRow,
  UpdateRow,
  DramaStore,
} from './storage/indexeddb-store.js'
export type { RestoreWarning } from './drama.js'
export {
  ParserClient,
  acceptSuggestion,
  parseScript,
  rejectSuggestion,
} from './parser/parse-script.js'
export type {
  ParserInput,
  ParserSuggestion,
  ParserSuggestionKind,
} from './parser/types.js'
export { InMemoryUpdateBus, LocalOnlyTransport } from './sync/transport.js'
export type { ScriptSyncTransport } from './sync/transport.js'
export {
  LeaseManager,
  assertCanMoveBlock,
  createRecoveryDraft,
} from './sync/lease.js'
export type {
  AcquireResult,
  LockScope,
  UserId,
  WriteLease,
} from './sync/lease.js'
export { UNKNOWN_CHARACTER_NAME, resolveCharacterName } from './character-name.js'
export {
  composeCharacterAvatarPrompt,
  hasCharacterPresentationLine,
  stripCharacterPresentationLine,
} from './character-avatar-prompt.js'
export { displayBlockText } from './script-block-text.js'
export { canonicalShotSetting, SHOT_SETTING_FIELDS, SHOT_SETTING_KEYS } from './shot-settings.js'
export type { ShotSettingKey } from './shot-settings.js'
export {
  createMemoryEntityDictionary,
} from './entity-dictionary.js'
export type { EntityDictionary, EntitySeed } from './entity-dictionary.js'
export {
  createMemoryEntityStore,
} from './entity-store.js'
export type { EntityRefreshKind, EntityRelation, EntityStore } from './entity-store.js'
export { parseMentionMarkers } from './mention-markers.js'
export type { MentionMarkerParse } from './mention-markers.js'
export { resolveInlineMentionText } from './inline-mentions.js'
export {
  diffBlockIndex,
  indexDramaBlocks,
  indexEpisodeBlocks,
  orderedLocations,
  revertEvents,
} from './script-history.js'
export type { BlockIndex, BlockLocation, ScriptEditEvent } from './script-history.js'
export { HISTORY_SCALES, bucketStart, bucketWidthMs, groupIntoBuckets } from './history-buckets.js'
export type { HistoryBucket, HistoryScale } from './history-buckets.js'
export {
  CameraAgentError,
  cameraAgentErrorCodes,
  cameraAgentInputs,
  cameraPreviewLimits,
  parseCameraAgentCommand,
  matchesStageEdit,
  parseCameraAgentResult,
} from './camera-agent.js'
export { cameraProductionDestinationSchema } from './camera-agent.js'
export type { CameraProductionDestination, CameraProductionExport, CameraProductionReceipt, SaveCameraProductionExport } from './camera-agent.js'
export { appendProductionMedia } from './production-media.js'
export {
  createProductionShotOpeningImage,
  productionShotImageState,
  productionShotStageOpening,
  productionShotReferenceFrames,
  productionShotReferenceNodeIds,
  resolveProductionShotImage,
  type ProductionShotReferenceFrame,
} from './production-shot-image.js'
export type {
  CameraAgentCapability,
  CameraAgentCommand,
  CameraAgentErrorCode,
  CameraAgentExecutor,
  CameraAgentResult,
  CameraAgentScope,
} from './camera-agent.js'

export { requiresStageAuthority, type AssetOperation, type SnapshotOperation } from './camera-agent.js'
