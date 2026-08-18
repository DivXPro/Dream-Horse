export {
  createScriptEditor,
  destroyScriptEditor,
} from './editor/create-script-editor.js'
export type { CreateScriptEditorOptions } from './editor/create-script-editor.js'
export { DEFAULT_FORMAT_CONFIG } from '@dreamloom/screenplay-core'
export {
  acceptSuggestion,
  createCharacterAndAssignCue,
  createLocationAndAssignToScene,
  createMemoryEntityDictionary,
} from '@dreamloom/screenplay-core'
export type { EntityDictionary, EntitySeed } from '@dreamloom/screenplay-core'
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
export { ScreenplayNodes } from './extensions/screenplay-nodes.js'
export type { DragGhostOptions } from './extensions/block-drag-handle.js'
export type {
  CharacterCardComponent,
  CharacterCardProps,
} from './extensions/character-mention.js'
export {
  createScreenplayExtensions,
  findCurrentScene,
} from './extensions/screenplay-commands.js'
export { ScriptEditor } from './components/ScriptEditor.js'
export type { ScriptEditorProps } from './components/ScriptEditor.js'
export { ScriptOutline } from './components/ScriptOutline.js'
export { ScriptToolbar } from './components/ScriptToolbar.js'
export { useScriptEditor } from './hooks/useScriptEditor.js'
export { useScriptFormatConfig } from './hooks/useScriptFormatConfig.js'
export type { UseScriptEditorOptions, UseScriptEditorResult } from './hooks/useScriptEditor.js'
export { useScriptProjection } from './hooks/useScriptProjection.js'
export { useEntityDictionary } from './hooks/useEntityDictionary.js'
export { useWriteLease } from './hooks/useWriteLease.js'
export type { LockScope, WriteLease } from './types.js'
