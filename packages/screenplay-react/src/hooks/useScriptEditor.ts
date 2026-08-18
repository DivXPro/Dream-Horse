import { useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { useEffect, useMemo } from 'react'
import { createMemoryEntityDictionary } from '@dreamloom/screenplay-core'
import type {
  EntityDictionary,
  EpisodeId,
  EpisodeProjection,
  ScreenplayFormat,
  WorkspaceSession,
} from '@dreamloom/screenplay-core'
import { ScreenplayNodes } from '../extensions/screenplay-nodes.js'
import { createScreenplayExtensions } from '../extensions/screenplay-commands.js'
import type { DragGhostOptions } from '../extensions/block-drag-handle.js'
import type { CharacterCardComponent } from '../extensions/character-mention.js'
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
  session: WorkspaceSession
  episodeId: EpisodeId
  format: ScreenplayFormat
  editable?: boolean
  /** External entity store; the projection renders against it when present. */
  entityDictionary?: EntityDictionary | undefined
  /** Optional overrides for the block-drag ghost card. */
  dragGhost?: DragGhostOptions | undefined
  /** Injected hover card component for character mention tags. */
  characterCard?: CharacterCardComponent | undefined
}

export type UseScriptEditorResult = {
  editor: Editor
  projection: EpisodeProjection
}

/**
 * Owns one Loro/Tiptap editor per `{ session, episodeId }`. Format and
 * editability changes are applied in place; only a new session or episode
 * recreates the editor, and it is destroyed on unmount. The episode projection
 * is derived alongside the editor so the outline renders against the same
 * dictionary (or the empty default).
 */
export function useScriptEditor(options: UseScriptEditorOptions): UseScriptEditorResult {
  const {
    session,
    episodeId,
    format,
    editable,
    entityDictionary,
    dragGhost,
    characterCard,
  } = options

  const extensions = useMemo(
    () => [
      ...ScreenplayNodes,
      ...createScreenplayExtensions({
        session,
        episodeId,
        dictionary: entityDictionary,
        dragGhost,
        characterCard,
      }),
    ],
    [session, episodeId, entityDictionary, dragGhost, characterCard],
  )

  const editor = useEditor(
    {
      extensions,
      editable: editable ?? true,
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
    },
    [session, episodeId],
  )

  useEffect(() => {
    editor?.commands.setScreenplayFormat(format)
  }, [editor, format])

  useEffect(() => {
    editor?.setEditable(editable ?? true)
  }, [editor, editable])

  const projection = useScriptProjection(session, entityDictionary ?? EMPTY_DICTIONARY, episodeId)

  return { editor, projection }
}
