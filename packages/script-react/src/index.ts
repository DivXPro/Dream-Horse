export {
  createScriptEditor,
  destroyScriptEditor,
} from './editor/create-script-editor.js'
export type { CreateScriptEditorOptions } from './editor/create-script-editor.js'
export { DEFAULT_FORMAT_CONFIG } from '@dreamloom/script-core'
export {
  acceptSuggestion,
  createCharacterAndAssignCue,
  createSetAndAssignToScene,
  createMemoryEntityDictionary,
} from '@dreamloom/script-core'
export type { EntityDictionary, EntitySeed } from '@dreamloom/script-core'
export {
  deriveSceneNumber,
  formatClassName,
  parseHeadingFields,
  renderCharacterCueText,
  renderEpisodeText,
  renderSceneHeading,
  renderSceneHeadingText,
} from './editor/format.js'
export type { HeadingFields } from './editor/format.js'
export type { SceneRef } from './editor/format.js'
export { locateBlock, locateScene, locateSceneHeading } from './editor/locate-scene.js'
export { ScriptNodes } from './extensions/script-nodes.js'
export { CHANGE_DIFF_KEY, ChangeDiffExtension } from './extensions/change-diff.js'
export type { ChangeDiffMode } from './extensions/change-diff.js'
export type { BlockChangeSet, TextDiffSegment } from './extensions/text-diff.js'
export {
  BLOCK_TYPE_LABELS,
  blockTypeLabel,
  CONVERTIBLE_BLOCK_TYPES,
} from './extensions/block-convert.js'
export type { ConvertibleBlockType } from './extensions/block-convert.js'
export {
  getScriptLanguage,
  registerScriptLabels,
  setScriptLanguage,
  subscribeScriptLabels,
  tDomain,
  tEditor,
  useScriptLanguage,
} from './i18n/index.js'
export type {
  EditorLabelKey,
  ScriptDomainLabels,
  ScriptLanguage,
} from './i18n/index.js'
export type {
  BlockDragStyles,
  DragChromeStyle,
  DragGhostOptions,
  DragHandleStyle,
} from './extensions/block-drag-handle.js'
export {
  getScriptComponents,
  registerScriptComponents,
  subscribeScriptComponents,
} from './component-registry.js'
export type {
  CreatePropArgs,
  PaperStyle,
  PropActions,
  ScriptComponents,
} from './component-registry.js'
export type {
  CharacterCardComponent,
  CharacterCardProps,
} from './extensions/character-mention.js'
export {
  CharacterMention,
  CharacterMentionSuggestion,
  EntityMentionSuggestion,
  mentionSuggestionPluginKey,
} from './extensions/character-mention.js'
export { PropMention } from './extensions/prop-mention.js'
export type { PropCardComponent, PropCardProps } from './extensions/prop-mention.js'
export { resolvePropName } from './extensions/prop-name.js'
export type { PickerComponents } from './extensions/heading-editor/pickers.js'
export type { TimeOfDayKey } from './extensions/heading-editor/constants.js'
export { OptionSelect } from './extensions/heading-editor/OptionSelect.js'
export {
  INT_EXT_VALUES,
  TIME_OF_DAY_OPTIONS,
  intExtLabel,
  intExtLabelKey,
  intExtOptions,
  isPresetTimeOfDay,
  presetTimeOfDayFor,
  timeOfDayBucket,
  timeOfDayLabel,
  timeOfDayLabelKey,
  timeOfDayOptions,
} from './extensions/heading-editor/constants.js'
export type {
  OptionItem,
  OptionSelectComponent,
  OptionSelectProps,
} from './extensions/heading-editor/OptionSelect.js'
export { EntityCombobox } from './extensions/heading-editor/EntityCombobox.js'
export type {
  EntityComboboxComponent,
  EntityComboboxProps,
  EntityRef,
} from './extensions/heading-editor/EntityCombobox.js'
export {
  createScriptExtensions,
  findCurrentScene,
} from './extensions/script-commands.js'
export { PAGINATION_CONFIGS } from './pagination/pagination-config.js'
export type { PaginationConfig } from './pagination/pagination-config.js'
export {
  ScriptPagination,
  scriptPaginationPluginKey,
} from './pagination/pagination-plugin.js'
export { DefaultCharacterCard } from './components/DefaultCharacterCard.js'
export { HoverScrollText } from './components/HoverScrollText.js'
export { HookSidebar } from './components/HookSidebar.js'
export type { HookSidebarProps } from './components/HookSidebar.js'
export { FormatPanel } from './components/FormatPanel.js'
export type {
  FormatPanelComponent,
  FormatPanelProps,
} from './components/FormatPanel.js'
export { SelectionActionBar, SelectionActionBarHost } from './components/SelectionActionBar.js'
export type {
  SelectionActionBarComponent,
  SelectionActionBarProps,
  SelectionActionId,
  SelectionRect,
  SelectionSnapshot,
  SelectionTone,
} from './components/SelectionActionBar.js'
export {
  SELECTION_CHANGE_EVENT,
  SelectionActionsExtension,
  measureSelectionRect,
  readSelection,
  selectBlockRange,
  selectBlockRanges,
  selectionActionsPluginKey,
} from './extensions/selection-actions.js'
export type { BlockRangeTarget, SelectionChangeDetail } from './extensions/selection-actions.js'
export { PreviewTextExtension, previewTextPluginKey } from './extensions/preview-text.js'
export type { PreviewText } from './extensions/preview-text.js'
export { ScriptEditor } from './components/ScriptEditor.js'
export type { ScriptEditorProps, ScriptEditorTextStyle } from './components/ScriptEditor.js'
export { ScriptScenePreview } from './components/ScriptScenePreview.js'
export type { ScriptScenePreviewProps } from './components/ScriptScenePreview.js'
export { ScriptOutline } from './components/ScriptOutline.js'
export { useScriptEditor } from './hooks/useScriptEditor.js'
export { useScriptFormatConfig } from './hooks/useScriptFormatConfig.js'
export type { UseScriptEditorOptions, UseScriptEditorResult } from './hooks/useScriptEditor.js'
export { useScriptProjection } from './hooks/useScriptProjection.js'
export { useEntityDictionary } from './hooks/useEntityDictionary.js'
export { useWriteLease } from './hooks/useWriteLease.js'
export type { LockScope, WriteLease } from './types.js'
