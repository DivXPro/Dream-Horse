import { useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { useEffect, useMemo } from 'react'
import { createMemoryEntityDictionary } from '@dreamloom/script-core'
import type {
  EntityDictionary,
  EpisodeId,
  EpisodeProjection,
  SceneId,
  ScriptFormat,
  DramaSession,
} from '@dreamloom/script-core'
import { ScriptNodes } from '../extensions/script-nodes.js'
import { createScriptExtensions } from '../extensions/script-commands.js'
import { useScriptProjection } from './useScriptProjection.js'

/**
 * Read-only fallback for the episode projection when no external dictionary is
 * wired. Shared module-level so every editor without a dictionary renders
 * against the same empty store; it is never written to (entity-creating
 * commands are gated on the raw `entityDictionary` prop), so dangling
 * references resolve to `null`.
 */
const EMPTY_DICTIONARY = createMemoryEntityDictionary()

export type UseScriptEditorOptions = {
  session: DramaSession
  episodeId: EpisodeId
  sceneId?: SceneId | undefined
  format: ScriptFormat
  editable?: boolean
  interactive?: boolean
  /** External entity store; the projection renders against it when present. */
  entityDictionary?: EntityDictionary | undefined
}

export type UseScriptEditorResult = {
  editor: Editor
  projection: EpisodeProjection
}

/**
 * Owns one Loro/Tiptap editor per session, episode and optional scene.
 * Format and editability changes are applied in place. The episode projection
 * and the editor share the entity dictionary.
 */
export function useScriptEditor(options: UseScriptEditorOptions): UseScriptEditorResult {
  const { session, episodeId, sceneId, format, editable, interactive = false, entityDictionary } = options

  // format 只决定扩展的初始版式(分页几何);之后的切换由下方 effect 原地同步,
  // 不重建编辑器,所以 format 刻意不进 deps。
  const extensions = useMemo(
    () => [
      ...ScriptNodes,
      ...createScriptExtensions({ session, episodeId, sceneId, format, interactive, dictionary: entityDictionary }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, episodeId, sceneId, entityDictionary, interactive],
  )

  const editor = useEditor(
    {
      extensions,
      editable: editable ?? true,
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
    },
    [session, episodeId, sceneId, interactive],
  )

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    editor.commands.setScriptFormat(format)
    // 分页几何跟随版式:换页宽/页高配置并强制全量重测(缓存块高已失效)。
    editor.commands.setPaginationFormat(format)
  }, [editor, format])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    editor.setEditable(editable ?? true)
  }, [editor, editable])

  const projection = useScriptProjection(session, entityDictionary ?? EMPTY_DICTIONARY, episodeId)

  return { editor, projection }
}
