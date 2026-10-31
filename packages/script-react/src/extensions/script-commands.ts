import { Extension } from '@tiptap/core'
import type { CommandProps, Editor } from '@tiptap/core'
import { Fragment, Slice } from '@tiptap/pm/model'
import { createId, createScene } from '@dreamloom/script-core'
import type {
  EntityDictionary,
  EpisodeId,
  IntExt,
  ScriptFormat,
  WorkspaceSession,
} from '@dreamloom/script-core'
import {
  LoroSyncPlugin,
  LoroUndoPlugin,
  ROOT_DOC_KEY,
  createNodeFromLoroObj,
  loroSyncPluginKey,
  redo as loroRedo,
  undo as loroUndo,
} from 'loro-prosemirror'
import type { LoroDocType } from 'loro-prosemirror'
import { ScriptTabCycleExtension } from './script-tab-cycle.js'
import { CharacterMentionSuggestion } from './character-mention.js'
import { BlockDragHandleExtension } from './block-drag-handle.js'
import { BlockConvertExtension } from './block-convert.js'
import { BlockPlaceholderExtension } from './block-placeholder.js'
import { CharacterCueLinkExtension } from './character-cue-link.js'
import { VirtualCursorExtension } from './virtual-cursor.js'
import { ScriptPagination } from '../pagination/pagination-plugin.js'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    setScriptFormat: {
      setScriptFormat: (format: ScriptFormat) => ReturnType
    }
    insertAction: {
      insertAction: () => ReturnType
    }
    insertCharacterCue: {
      insertCharacterCue: () => ReturnType
    }
    insertDialogue: {
      insertDialogue: () => ReturnType
    }
    insertTransition: {
      insertTransition: () => ReturnType
    }
    insertSubtitle: {
      insertSubtitle: () => ReturnType
    }
    createScene: {
      createScene: (heading: { intExt: IntExt; timeOfDay: string }) => ReturnType
    }
    undo: {
      undo: () => ReturnType
    }
    redo: {
      redo: () => ReturnType
    }
    refreshFromLoro: {
      refreshFromLoro: () => ReturnType
    }
  }
}

// ─── Presentation format ─────────────────────────────────────────────────────
//
// The format is a pure presentation preference: switching formats never mutates
// the semantic tree, block IDs or entity references (verified by tests).

export const ScriptFormatExtension = (initial: ScriptFormat) =>
  Extension.create({
    name: 'scriptFormat',
    addOptions() {
      return { format: initial }
    },
    addStorage() {
      return { format: this.options.format }
    },
    addCommands() {
      return {
        setScriptFormat:
          (format: ScriptFormat) =>
          () => {
            this.storage.format = format
            return true
          },
      }
    },
  })

// ─── Session bridge ──────────────────────────────────────────────────────────

export const SessionBridgeExtension = (
  session: WorkspaceSession,
  dictionary?: EntityDictionary | undefined,
) =>
  Extension.create({
    name: 'scriptSessionBridge',
    addStorage() {
      return { session, dictionary }
    },
  })

// ─── Loro bridge ─────────────────────────────────────────────────────────────

export const LoroBridgeExtension = (session: WorkspaceSession, episodeId: EpisodeId) => {
  const binding = session.getEditorBinding(episodeId)
  return Extension.create({
    name: 'loroBridge',
    addProseMirrorPlugins() {
      return [
        LoroSyncPlugin({
          doc: binding.doc as LoroDocType,
          containerId: binding.containerId,
        }),
        LoroUndoPlugin({ doc: binding.doc as LoroDocType }),
      ]
    },
  })
}

// ─── Semantic editor commands ────────────────────────────────────────────────

export const ScriptCommandsExtension = (options: {
  session: WorkspaceSession
  episodeId: EpisodeId
}) =>
  Extension.create({
    name: 'scriptCommands',
    addKeyboardShortcuts() {
      // `Mod-` resolves to Cmd on macOS and Ctrl elsewhere
      // (prosemirror-keymap), covering both platforms' habits:
      // Cmd/Ctrl+Z undo; Cmd+Shift+Z (Mac) and Ctrl+Y (PC) redo.
      return {
        'Mod-z': () => this.editor.commands.undo(),
        'Mod-y': () => this.editor.commands.redo(),
        'Mod-Shift-z': () => this.editor.commands.redo(),
      }
    },
    addCommands() {
      return {
        insertAction:
          () =>
          ({ chain }: CommandProps) =>
            chain()
              .insertContent({ type: 'action', attrs: { blockId: createId('block') } })
              .run(),
        insertCharacterCue:
          () =>
          ({ chain }: CommandProps) =>
            chain()
              .insertContent({ type: 'characterCue', attrs: { blockId: createId('block') } })
              .run(),
        insertDialogue:
          () =>
          ({ chain }: CommandProps) =>
            chain()
              .insertContent({ type: 'dialogue', attrs: { blockId: createId('block') } })
              .run(),
        insertTransition:
          () =>
          ({ chain }: CommandProps) =>
            chain()
              .insertContent({ type: 'transition', attrs: { blockId: createId('block') } })
              .run(),
        insertSubtitle:
          () =>
          ({ chain }: CommandProps) =>
            chain()
              .insertContent({ type: 'subtitle', attrs: { blockId: createId('block') } })
              .run(),
        createScene:
          (heading: { intExt: IntExt; timeOfDay: string }) =>
          () => {
            const current = findCurrentScene(this.editor)
            const result = current
              ? createScene(options.session, {
                  episodeId: options.episodeId,
                  afterSceneId: current.sceneId,
                  heading,
                })
              : createScene(options.session, {
                  episodeId: options.episodeId,
                  heading,
                })
            return result.ok
          },
        // Undo/redo are driven by Loro's UndoManager, not PM history. The Loro
        // UndoManager already re-renders the view, so prevent Tiptap from
        // dispatching its own (now-stale) snapshot transaction afterwards.
        undo:
          () =>
          ({ tr, state, dispatch }: CommandProps) => {
            tr.setMeta('preventDispatch', true)
            return loroUndo(state, dispatch)
          },
        redo:
          () =>
          ({ tr, state, dispatch }: CommandProps) => {
            tr.setMeta('preventDispatch', true)
            return loroRedo(state, dispatch)
          },
        // Rebuild the ProseMirror document from the current Loro container.
        // LoroSyncPlugin ignores ordinary `local` commits (typing is already
        // applied in PM), so commands that mutate blocks outside the editor
        // (scene deletion) must call this to make the body follow.
        refreshFromLoro:
          () =>
          ({ tr, state, dispatch }: CommandProps) => {
            const sync = loroSyncPluginKey.getState(state)
            if (!sync) return false
            const container = sync.containerId
              ? sync.doc.getContainerById(sync.containerId)
              : sync.doc.getMap(ROOT_DOC_KEY)
            if (!container) return false
            sync.mapping.clear()
            const rebuilt = createNodeFromLoroObj(state.schema, container as never, sync.mapping)
            const content = Array.isArray(rebuilt) ? rebuilt : [rebuilt]
            tr.replace(0, state.doc.content.size, new Slice(Fragment.fromArray(content), 0, 0))
            // Treat it as an external rebuild; do not echo the replacement
            // back into Loro (the container is already authoritative).
            tr.setMeta(loroSyncPluginKey, { type: 'non-local-updates' })
            if (dispatch) dispatch(tr)
            return true
          },
      }
    },
  })

/**
 * Scene deletion mutates the script tree outside ProseMirror. LoroSyncPlugin
 * ignores such local commits by design, so this extension watches the
 * session's delete revision and rebuilds the editor document when it changes
 * (covers both outline actions and Agent client tools).
 */
export const DeleteRefreshExtension = (session: WorkspaceSession) =>
  Extension.create({
    name: 'deleteRefresh',
    onCreate() {
      let revision = session.getDeleteRevision()
      const unsubscribe = session.subscribe(() => {
        const next = session.getDeleteRevision()
        if (next === revision) return
        revision = next
        this.editor.commands.refreshFromLoro()
      })
      ;(this.storage as { unsubscribe?: () => void }).unsubscribe = unsubscribe
    },
    onDestroy() {
      ;(this.storage as { unsubscribe?: () => void }).unsubscribe?.()
    },
  })

export function createScriptExtensions(options: {
  session: WorkspaceSession
  episodeId: EpisodeId
  format?: ScriptFormat
  dictionary?: EntityDictionary | undefined
}): Extension[] {
  return [
    ScriptFormatExtension(options.format ?? 'hollywood'),
    SessionBridgeExtension(options.session, options.dictionary),
    ScriptCommandsExtension(options),
    ScriptTabCycleExtension(),
    BlockDragHandleExtension,
    BlockConvertExtension,
    BlockPlaceholderExtension,
    VirtualCursorExtension,
    CharacterCueLinkExtension,
    LoroBridgeExtension(options.session, options.episodeId),
    DeleteRefreshExtension(options.session),
    ScriptPagination(options.format ?? 'hollywood'),
    // The @ mention suggestion needs the dictionary to list characters.
    ...(options.dictionary ? [CharacterMentionSuggestion] : []),
  ]
}

export function findCurrentScene(editor: Editor): { sceneId: string } | undefined {
  const pos = editor.state.selection.from
  let current: { sceneId: string } | undefined
  editor.state.doc.descendants((node, nodePos) => {
    if (node.type.name === 'sceneHeading' && nodePos <= pos) {
      current = { sceneId: node.attrs.sceneId as string }
    }
    return true
  })
  return current
}
