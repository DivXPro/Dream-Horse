import { Extension } from '@tiptap/core'
import type { CommandProps, Editor } from '@tiptap/core'
import { createId, createScene } from '@dreamloom/screenplay-core'
import type {
  EntityDictionary,
  EpisodeId,
  IntExt,
  ScreenplayFormat,
  WorkspaceSession,
} from '@dreamloom/screenplay-core'
import {
  LoroSyncPlugin,
  LoroUndoPlugin,
  redo as loroRedo,
  undo as loroUndo,
} from 'loro-prosemirror'
import type { LoroDocType } from 'loro-prosemirror'
import { ScreenplayTabCycleExtension } from './screenplay-tab-cycle.js'
import { CharacterMentionSuggestion } from './character-mention.js'
import type { CharacterCardComponent } from './character-mention.js'
import { BlockDragHandleExtension } from './block-drag-handle.js'
import type { DragGhostOptions } from './block-drag-handle.js'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    setScreenplayFormat: {
      setScreenplayFormat: (format: ScreenplayFormat) => ReturnType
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
    createScene: {
      createScene: (heading: { intExt: IntExt; timeOfDay: string }) => ReturnType
    }
    undo: {
      undo: () => ReturnType
    }
    redo: {
      redo: () => ReturnType
    }
  }
}

// ─── Presentation format ─────────────────────────────────────────────────────
//
// The format is a pure presentation preference: switching formats never mutates
// the semantic tree, block IDs or entity references (verified by tests).

export const ScreenplayFormatExtension = (initial: ScreenplayFormat) =>
  Extension.create({
    name: 'screenplayFormat',
    addOptions() {
      return { format: initial }
    },
    addStorage() {
      return { format: this.options.format }
    },
    addCommands() {
      return {
        setScreenplayFormat:
          (format: ScreenplayFormat) =>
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
  characterCard?: CharacterCardComponent | undefined,
) =>
  Extension.create({
    name: 'screenplaySessionBridge',
    addStorage() {
      return { session, dictionary, characterCard }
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

export const ScreenplayCommandsExtension = (options: {
  session: WorkspaceSession
  episodeId: EpisodeId
}) =>
  Extension.create({
    name: 'screenplayCommands',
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
      }
    },
  })

export function createScreenplayExtensions(options: {
  session: WorkspaceSession
  episodeId: EpisodeId
  format?: ScreenplayFormat
  dictionary?: EntityDictionary | undefined
  /** Optional overrides for the block-drag ghost card. */
  dragGhost?: DragGhostOptions | undefined
  /**
   * Injected hover card for character mention tags. The package renders only
   * the popover shell; the card content is the consumer's component.
   */
  characterCard?: CharacterCardComponent | undefined
}): Extension[] {
  return [
    ScreenplayFormatExtension(options.format ?? 'hollywood'),
    SessionBridgeExtension(options.session, options.dictionary, options.characterCard),
    ScreenplayCommandsExtension(options),
    ScreenplayTabCycleExtension(),
    BlockDragHandleExtension.configure({ ghost: options.dragGhost }),
    LoroBridgeExtension(options.session, options.episodeId),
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
