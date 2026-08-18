import { Editor } from '@tiptap/core'
import type {
  EntityDictionary,
  EpisodeId,
  ScreenplayFormat,
  WorkspaceSession,
} from '@dreamloom/screenplay-core'
import { Fragment, createElement, useSyncExternalStore } from 'react'
import { createContentComponent } from '@tiptap/react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { ScreenplayNodes } from '../extensions/screenplay-nodes.js'
import { createScreenplayExtensions } from '../extensions/screenplay-commands.js'
import type { DragGhostOptions } from '../extensions/block-drag-handle.js'
import type { CharacterCardComponent } from '../extensions/character-mention.js'

export type CreateScriptEditorOptions = {
  session: WorkspaceSession
  episodeId: EpisodeId
  format: ScreenplayFormat
  /** Optional external entity dictionary for the structured editors. */
  dictionary?: EntityDictionary
  /** Optional overrides for the block-drag ghost card. */
  dragGhost?: DragGhostOptions
  /** Injected hover card component for character mention tags. */
  characterCard?: CharacterCardComponent
  element?: HTMLElement
}

type ContentComponent = ReturnType<typeof createContentComponent>

type EditorWithReactNodeViews = Editor & {
  contentComponent?: ContentComponent | null
  isEditorContentInitialized?: boolean
}

/**
 * React node-view portal host. `ReactNodeViewRenderer` renders its components
 * through `editor.contentComponent` — the renderers register a portal that the
 * content component exposes to React. Without a mounted React tree reading
 * those portals, the node-view DOM stays empty. This tiny component is that
 * tree; the portals mount into each node view's own wrapper element.
 */
function NodeViewPortals({ contentComponent }: { contentComponent: ContentComponent }) {
  const renderers = useSyncExternalStore(
    contentComponent.subscribe,
    contentComponent.getSnapshot,
    contentComponent.getServerSnapshot,
  )
  return createElement(Fragment, null, ...Object.values(renderers))
}

/**
 * Create a Tiptap editor bound to one episode's Loro container. React
 * components only ever receive the editor through `useScriptEditor`; the
 * Loro binding itself stays inside this module.
 */
export function createScriptEditor(options: CreateScriptEditorOptions): Editor {
  const element = options.element ?? document.createElement('div')
  // Create the editor WITHOUT mounting so the React node-view machinery
  // (`contentComponent`) can be installed first. `ReactNodeViewRenderer`
  // mounts its components as portals read by a React content component; node
  // views created before that component exists would render empty.
  const editor = new Editor({
    extensions: [...ScreenplayNodes, ...createScreenplayExtensions(options)],
    element: null as unknown as HTMLElement,
  }) as EditorWithReactNodeViews
  const contentComponent = createContentComponent()
  editor.contentComponent = contentComponent
  editor.isEditorContentInitialized = true
  const host = document.createElement('div')
  host.style.display = 'none'
  element.appendChild(host)
  const root: Root = createRoot(host)
  // Mount the node views first (they register their portals with
  // `contentComponent`), then flush the portal host synchronously so the
  // node-view DOM is populated before `createScriptEditor` returns.
  editor.mount(element)
  flushSync(() => root.render(createElement(NodeViewPortals, { contentComponent })))
  return editor as Editor
}

export function destroyScriptEditor(editor: Editor): void {
  editor.destroy()
}
