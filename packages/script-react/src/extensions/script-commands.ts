import { Extension } from '@tiptap/core'
import type { CommandProps, Editor } from '@tiptap/core'
import { redo as sceneRedo, undo as sceneUndo } from '@tiptap/pm/history'
import { Fragment, Slice } from '@tiptap/pm/model'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { createId, createScene } from '@dreamloom/script-core'
import type {
  EntityDictionary,
  EpisodeId,
  IntExt,
  SceneId,
  ScriptFormat,
  DramaSession,
} from '@dreamloom/script-core'
import {
  LoroSyncPlugin,
  LoroUndoPlugin,
  createNodeFromLoroObj,
  loroSyncPluginKey,
  redo as loroRedo,
  undo as loroUndo,
} from 'loro-prosemirror'
import type { LoroDocType, LoroNode, LoroNodeMapping } from 'loro-prosemirror'
import { ScriptTabCycleExtension } from './script-tab-cycle.js'
import { EntityMentionSuggestion } from './entity-mention-suggestion.js'
import { BlockDragHandleExtension } from './block-drag-handle.js'
import { SelectionActionsExtension } from './selection-actions.js'
import { BlockConvertExtension } from './block-convert.js'
import { BlockPlaceholderExtension } from './block-placeholder.js'
import { PreviewTextExtension } from './preview-text.js'
import { ChangeDiffExtension } from './change-diff.js'
import { CharacterCueLinkExtension } from './character-cue-link.js'
import { VirtualCursorExtension } from './virtual-cursor.js'
import { StructuredCaretExtension } from './structured-caret.js'
import { InteractiveCommandsExtension } from './interactive-commands.js'
import { InteractiveStructureExtension } from './interactive-structure.js'
import { isSceneEditorWrite, SceneScopeExtension } from './scene-scope.js'
import { SCENE_HEADING_FIELDS_META } from './heading-editor/apply-fields.js'
import { CHARACTER_CUE_LINK_APPLY_META } from './character-cue-link.js'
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
  session: DramaSession,
  dictionary?: EntityDictionary | undefined,
  sceneId?: SceneId | undefined,
) =>
  Extension.create({
    name: 'scriptSessionBridge',
    addStorage() {
      return { session, dictionary, sceneId }
    },
  })

// ─── Session-side write bridge ───────────────────────────────────────────────
//
// loro-prosemirror 的 Loro→PM 重建只响应「非本地来源或 undo」的事件;
// session 侧写入(agent 客户端工具 create_scene / append_blocks /
// update_block / delete_block / move_block,统一走
// DramaSession.transaction(origin='local'))发出的事件被绑定层忽略,已挂载
// 的编辑器永远收不到——侧栏投影直接读 Loro 会更新,正文却停留在旧快照
// (极端情况正文整块空白,刷新页面 init 全量重建才恢复)。这里订阅本集
// script 容器,按 origin 识别这类写入,用与绑定自带重建相同的路径(全量
// createNodeFromLoroObj + 换新内部 mapping)把 Loro 灌回 PM。判别:
//   loroSyncPlugin / sys:init → 绑定自己的 PM→Loro 回写 / init,跳过本视图的写入
//   undo                      → 绑定自己重建
//   非 local(import/checkout) → 绑定自己重建
//   其余 local(origin='local')→ session 侧写入,绑定忽略,由这里重建

const SESSION_WRITE_BRIDGE_KEY = new PluginKey('sessionWriteBridge')

function rebuildPmFromSessionWrite(view: EditorView) {
  const sync = loroSyncPluginKey.getState(view.state)
  if (!sync || view.isDestroyed || !sync.containerId) return
  const container = sync.doc.getContainerById(sync.containerId) as LoroNode | undefined
  if (!container) return
  // 全新 mapping:createNodeFromLoroObj 会为每个 Loro 容器登记它新建出的 PM
  // 节点;旧 mapping 里的节点属于被替换掉的旧文档,继续留用会让后续增量
  // 同步(PM→Loro)按旧节点找容器而错位。
  const mapping: LoroNodeMapping = new Map()
  const node = createNodeFromLoroObj(view.state.schema, container, mapping)
  const tr = view.state.tr.replace(
    0,
    view.state.doc.content.size,
    new Slice(Fragment.from(node), 0, 0),
  )
  // update-state 分支会把新 mapping 合并回绑定状态(与绑定 init 时一致)。
  // 与绑定自带重建(updateNodeOnLoroEvent)相同的取舍:docChanged 会让绑定的
  // appendTransaction 追加一次 PM→Loro 核对回写,内容已相等,实际零写入。
  tr.setMeta(loroSyncPluginKey, { type: 'update-state', state: { mapping } })
  view.dispatch(tr)
}

function createSessionWriteBridgePlugin() {
  return new Plugin({
    key: SESSION_WRITE_BRIDGE_KEY,
    view: (view) => {
      const sync = loroSyncPluginKey.getState(view.state)
      if (!sync?.containerId) return {}
      const container = sync.doc.getContainerById(sync.containerId)
      if (!container) return {}
      const unsubscribe = container.subscribe((event) => {
        if (view.isDestroyed) return
        if (event.by !== 'local') return
        const origin = event.origin
        if (origin === 'undo' || origin === 'sys:init') return
        if (origin === 'loroSyncPlugin' && !isSceneEditorWrite(sync.doc)) return
        rebuildPmFromSessionWrite(view)
      })
      return { destroy: () => unsubscribe() }
    },
  })
}

// ─── Loro bridge ─────────────────────────────────────────────────────────────

export const LoroBridgeExtension = (session: DramaSession, episodeId: EpisodeId) => {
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
        createSessionWriteBridgePlugin(),
      ]
    },
  })
}

// ─── Semantic editor commands ────────────────────────────────────────────────

export const ScriptCommandsExtension = (options: {
  session: DramaSession
  episodeId: EpisodeId
  sceneId?: SceneId | undefined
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
            if (options.sceneId !== undefined) return false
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
            if (options.sceneId !== undefined) {
              return this.editor.isEditable && sceneUndo(state, dispatch && dispatchSceneHistory(this.editor))
            }
            return loroUndo(state, dispatch)
          },
        redo:
          () =>
          ({ tr, state, dispatch }: CommandProps) => {
            tr.setMeta('preventDispatch', true)
            if (options.sceneId !== undefined) {
              return this.editor.isEditable && sceneRedo(state, dispatch && dispatchSceneHistory(this.editor))
            }
            return loroRedo(state, dispatch)
          },
      }
    },
  })

function dispatchSceneHistory(editor: Editor) {
  return (tr: Transaction) => {
    tr.setMeta(SCENE_HEADING_FIELDS_META, true)
    tr.setMeta(CHARACTER_CUE_LINK_APPLY_META, true)
    editor.view.dispatch(tr)
  }
}

/**
 * Ordinary block deletion removes sceneHeading nodes through ProseMirror.
 * Associated storyboard/production rows live in separate Loro maps, so this
 * extension notices scene ids that disappeared from the document and prunes
 * their child rows once the script sync has committed.
 */
export const SceneDataCascadeExtension = (session: DramaSession) =>
  Extension.create({
    name: 'sceneDataCascade',
    onTransaction({ transaction }) {
      if (!transaction.docChanged) return
      const before = sceneIdsInDocument(transaction.before)
      if (before.size === 0) return
      const after = sceneIdsInDocument(transaction.doc)
      const removed = [...before].filter((sceneId) => !after.has(sceneId))
      if (removed.length === 0) return
      queueMicrotask(() => {
        const orphaned = removed.filter((sceneId) => session.getScene(sceneId) === undefined)
        if (orphaned.length > 0) session.deleteSceneData(orphaned)
      })
    },
  })

function sceneIdsInDocument(doc: ProseMirrorNode): Set<SceneId> {
  const ids = new Set<SceneId>()
  doc.descendants((node) => {
    if (node.type.name !== 'sceneHeading') return
    const sceneId = node.attrs['sceneId']
    if (typeof sceneId === 'string' && sceneId) ids.add(sceneId as SceneId)
  })
  return ids
}

export function createScriptExtensions(options: {
  session: DramaSession
  episodeId: EpisodeId
  sceneId?: SceneId | undefined
  format?: ScriptFormat
  interactive?: boolean
  dictionary?: EntityDictionary | undefined
}): Extension[] {
  const { session, episodeId, sceneId } = options
  const scoped = sceneId !== undefined
  return [
    ScriptFormatExtension(options.format ?? 'hollywood'),
    SessionBridgeExtension(session, options.dictionary, sceneId),
    ScriptCommandsExtension(options),
    ...(scoped ? [] : [InteractiveCommandsExtension]),
    InteractiveStructureExtension,
    ScriptTabCycleExtension(!scoped && options.interactive, scoped),
    BlockDragHandleExtension.configure({ scoped }),
    SelectionActionsExtension,
    PreviewTextExtension,
    BlockConvertExtension.configure({ scoped }),
    BlockPlaceholderExtension.configure({ interactive: !scoped && (options.interactive ?? false) }),
    VirtualCursorExtension,
    StructuredCaretExtension,
    ChangeDiffExtension,
    CharacterCueLinkExtension,
    ...(scoped
      ? [SceneScopeExtension(session, episodeId, sceneId)]
      : [LoroBridgeExtension(session, episodeId), SceneDataCascadeExtension(session)]),
    ScriptPagination(options.format ?? 'hollywood'),
    // The unified @ mention suggestion needs the dictionary to list entities.
    ...(options.dictionary ? [EntityMentionSuggestion] : []),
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
