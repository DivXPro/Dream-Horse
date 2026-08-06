import { useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { useEffect, useMemo } from 'react'
import type { EpisodeId, ScreenplayFormat, WorkspaceSession } from '@dreamloom/screenplay-core'
import { ScreenplayNodes } from '../extensions/screenplay-nodes.js'
import { createScreenplayExtensions } from '../extensions/screenplay-commands.js'

export type UseScriptEditorOptions = {
  session: WorkspaceSession
  episodeId: EpisodeId
  format: ScreenplayFormat
  editable?: boolean
}

/**
 * Owns one Loro/Tiptap editor per `{ session, episodeId }`. Format and
 * editability changes are applied in place; only a new session or episode
 * recreates the editor, and it is destroyed on unmount.
 */
export function useScriptEditor(options: UseScriptEditorOptions): Editor {
  const { session, episodeId, format, editable } = options

  const extensions = useMemo(
    () => [...ScreenplayNodes, ...createScreenplayExtensions({ session, episodeId })],
    [session, episodeId],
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

  return editor
}
