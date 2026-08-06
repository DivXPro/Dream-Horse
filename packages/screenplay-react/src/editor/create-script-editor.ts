import { Editor } from '@tiptap/core'
import type { EpisodeId, ScreenplayFormat, WorkspaceSession } from '@dreamloom/screenplay-core'
import { ScreenplayNodes } from '../extensions/screenplay-nodes.js'
import { createScreenplayExtensions } from '../extensions/screenplay-commands.js'

export type CreateScriptEditorOptions = {
  session: WorkspaceSession
  episodeId: EpisodeId
  format: ScreenplayFormat
  element?: HTMLElement
}

/**
 * Create a Tiptap editor bound to one episode's Loro container. React
 * components only ever receive the editor through `useScriptEditor`; the
 * Loro binding itself stays inside this module.
 */
export function createScriptEditor(options: CreateScriptEditorOptions): Editor {
  const element = options.element ?? document.createElement('div')
  return new Editor({
    element,
    extensions: [...ScreenplayNodes, ...createScreenplayExtensions(options)],
  })
}

export function destroyScriptEditor(editor: Editor): void {
  editor.destroy()
}
