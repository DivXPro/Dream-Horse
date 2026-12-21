import { Extension } from '@tiptap/core'
import type { CommandProps } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { SCRIPT_BLOCK_TYPES, createId } from '@dreamloom/script-core'
import type { BlockId, ScriptBlockType } from '@dreamloom/script-core'
import { autoEditBlockPlugin, tagAutoEditBlock } from './auto-edit.js'
import { choiceGroupAt, setChoiceLineFormat } from './interactive-commands.js'
import { interactiveKey, interactiveStructure } from './interactive-structure.js'

const STRUCTURED_TARGETS = new Set<ScriptBlockType>([
  'sceneHeading',
  'characterCue',
  'transition',
])

// Laper 对齐的 Tab 映射（非 action 块，原地转换）：
// transition → sceneHeading → action；characterCue/note → action；
// parenthetical ↔ dialogue。action 的特例（空块走 wn 记忆、有内容插入
// 空 action 行）在命令实现中单独处理。
const TAB_CYCLE: Partial<Record<ScriptBlockType, ScriptBlockType>> = {
  transition: 'sceneHeading',
  sceneHeading: 'action',
  characterCue: 'action',
  note: 'action',
  subtitle: 'action',
  parenthetical: 'dialogue',
  dialogue: 'parenthetical',
}

// 回车映射（剧本写作惯例）：Enter 不分裂当前块，而是在下方新增「下一块」
// 并把光标移进去。默认 splitBlock 会在场次块里裂出第二个场次（连 sceneId
// 都复制），所以这里必须拦截。
const ENTER_NEXT: Partial<Record<ScriptBlockType, ScriptBlockType>> = {
  sceneHeading: 'action',
  characterCue: 'dialogue',
  dialogue: 'characterCue',
  parenthetical: 'dialogue',
  action: 'action',
  transition: 'sceneHeading',
  note: 'action',
  subtitle: 'action',
}

// 新格式块的默认 attrs：Tab 原地转换时传原 blockId，Enter 新增时传新 id。
// 目标类型的特有属性显式取默认值（Tiptap setNode 用 attrs 覆盖，不给的键
// 会沿用 schema 默认值，但 blockId 的默认值是 null，必须显式给出）。
function defaultAttrsForType(target: ScriptBlockType, blockId: string) {
  switch (target) {
    case 'sceneHeading':
      return {
        blockId,
        sceneId: createId('scene'),
        intExt: 'INT',
        setId: null,
        timeOfDay: '',
        omitted: false,
      }
    case 'characterCue':
      return { blockId, characterId: null }
    case 'transition':
      return { blockId, kind: null }
    case 'note':
      return { blockId, visibility: 'normal' }
    default:
      return { blockId }
  }
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    scriptTabCycle: {
      cycleBlockType: () => ReturnType
      insertNextBlock: () => ReturnType
      deleteStructuredBlockAtCaret: () => ReturnType
    }
  }
}

export const ScriptTabCycleExtension = (interactive = false, scoped = false) =>
  Extension.create({
    name: 'scriptTabCycle',
    addStorage() {
      // wn：上一次「转换落到 action」时的原类型（Laper 的 wn 记忆）。
      // blockId 绑定来源块，避免普通 action 误消费别的块留下的 wn。
      return {
        wn: null as ScriptBlockType | null,
        wnBlockId: null as string | null,
      }
    },
    addKeyboardShortcuts() {
      return {
        Tab: () => this.editor.commands.cycleBlockType(),
        Enter: () => this.editor.commands.insertNextBlock(),
        Backspace: () => this.editor.commands.deleteStructuredBlockAtCaret(),
      }
    },
    addProseMirrorPlugins() {
      // Structured blocks' raw text is either a DERIVED rendering of their
      // attrs (scene heading) or deliberately empty (kind-ed transition — its
      // display text derives from `kind`), not an editing surface: typing at
      // the caret would mutate the text, and the text→field fallback
      // (`resolveFields`) would then surface the typed characters inside the
      // 时段/布景 fields. Swallow text input and paste inside these blocks —
      // the pickers are the only editing path (mirrors whole-block
      // Backspace). The character cue is NOT covered: its raw text IS the
      // character name. A legacy transition (kind null) keeps free editing.
      const insideReadonlyStructuredText = (view: EditorView, from: number) => {
        const $from = view.state.doc.resolve(from)
        if ($from.depth !== 1) return false
        const parent = $from.parent
        if (parent.type.name === 'sceneHeading') return true
        return parent.type.name === 'transition' && parent.attrs.kind !== null
      }
      return [
        autoEditBlockPlugin,
        new Plugin({
          key: new PluginKey('emptyScriptFallback'),
          appendTransaction: (transactions, _oldState, newState) => {
            if (!transactions.some((tr) => tr.docChanged)) return null
            if (newState.doc.childCount !== 1) return null
            const only = newState.doc.firstChild
            // 空文档填充/defaultBlockAt 造出的裸 sceneHeading:整块换成带 id 的
            // 空 action(单场空文档的 UX 入口应是 action)。
            if (
              only?.type.name === 'sceneHeading' &&
              !(only.attrs.blockId && only.attrs.sceneId)
            ) {
              const actionType = newState.schema.nodes.action
              if (!actionType) return null
              const action = actionType.create({ blockId: createId('block') })
              const tr = newState.tr.replaceWith(0, newState.doc.content.size, action)
              tr.setSelection(TextSelection.create(tr.doc, 1))
              return tr
            }
            // 裸 action(blockId 缺失,同上是 createAndFill 无 attrs 建块的产出):
            // 补发稳定 id,单块文档永远有身份。
            if (only?.type.name === 'action' && !only.attrs.blockId) {
              const tr = newState.tr.setNodeMarkup(0, undefined, {
                ...only.attrs,
                blockId: createId('block'),
              })
              tr.setSelection(TextSelection.create(tr.doc, 1))
              return tr
            }
            return null
          },
        }),
        // 多块文档里的裸 sceneHeading 兜底补 id(单块场景归 emptyScriptFallback
        // 管,这里跳过避免两个 appendTransaction 改同一块)。到达路径举例:
        // 粘贴带 data-block-type 但缺 data-* id 的场次头 HTML(parseHTML 给出
        // null id)、defaultBlockAt 类路径的漏网之鱼。只补缺失字段,已有 id
        // 原样保留——重铸会让挂在 sceneId 下的分镜/制片数据变孤儿。
        new Plugin({
          key: new PluginKey('healIdLessSceneHeadings'),
          appendTransaction: (transactions, _oldState, newState) => {
            if (!transactions.some((tr) => tr.docChanged)) return null
            if (newState.doc.childCount === 1) return null
            let tr: Transaction | null = null
            newState.doc.forEach((node, pos) => {
              if (node.type.name !== 'sceneHeading') return
              if (node.attrs.blockId && node.attrs.sceneId) return
              tr ??= newState.tr
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                blockId: node.attrs.blockId ?? createId('block'),
                sceneId: node.attrs.sceneId ?? createId('scene'),
              })
            })
            return tr
          },
        }),
        new Plugin({
          key: new PluginKey('structuredReadonlyText'),
          props: {
            handleTextInput: (view, from) => insideReadonlyStructuredText(view, from),
            handlePaste: (view) =>
              insideReadonlyStructuredText(view, view.state.selection.from),
          },
        }),
        // Tab cycling must keep working while an option picker popup is open:
        // the popup holds the focus, so ProseMirror's own keymap never sees
        // the key. A document-level capture listener reroutes Tab from inside
        // a popup into the same command; the conversion swaps the node view,
        // which unmounts (closes) the popup itself. A popup whose picker opts
        // into `onTab` (carrying `data-tab-skip`) owns its Tab — the listener
        // stays out so the parent field flow can advance instead.
        new Plugin({
          key: new PluginKey('popupTabCycle'),
          view: () => {
            const onKeyDown = (event: KeyboardEvent) => {
              if (event.key !== 'Tab' || event.shiftKey) return
              const target = event.target as HTMLElement | null
              const popup = target?.closest?.('.dl-option-popup')
              if (!popup || popup.hasAttribute('data-tab-skip')) return
              event.preventDefault()
              this.editor.commands.cycleBlockType()
            }
            document.addEventListener('keydown', onKeyDown, true)
            return {
              destroy: () => document.removeEventListener('keydown', onKeyDown, true),
            }
          },
        }),
      ]
    },
    addCommands() {
      return {
        // Enter finishes the current block and appends the "next" block of
        // screenplay convention below it (ENTER_NEXT), caret moved inside.
        // The current block is never split; range selections and unmapped
        // blocks fall through to the default keymap.
        insertNextBlock:
          () =>
          ({ state, chain }: CommandProps) => {
            const { selection } = state
            const selectedHeading = scoped && selection instanceof NodeSelection &&
              selection.node.type.name === 'sceneHeading'
            if (!selection.empty && !selectedHeading) return false
            const { $from } = selection
            if ($from.depth < 1 && !selectedHeading) return false
            const node = selectedHeading ? selection.node : $from.node(1)
            const next = ENTER_NEXT[node.type.name as ScriptBlockType]
            const target = next === 'sceneHeading' && (scoped || interactiveStructure(state.doc).depth[$from.index(0)]! > 0)
              ? 'action'
              : next
            if (!target) return false
            const insertPos = selectedHeading ? selection.to : $from.after(1)
            const newBlockId = createId('block')
            return chain()
              .insertContentAt(insertPos, {
                type: target,
                attrs: defaultAttrsForType(target, newBlockId),
              })
              .setTextSelection(insertPos + 1)
              // A freshly created structured block opens its picker sequence
              // (see auto-edit.ts); prose targets stay plain.
              .command(({ tr }) => {
                if (STRUCTURED_TARGETS.has(target)) tagAutoEditBlock(tr, newBlockId)
                return true
              })
              .focus()
              .run()
          },
        // Backspace with the caret anywhere inside a structured block (scene
        // heading, character cue, kind-ed transition) deletes the WHOLE block
        // in one transaction (undo restores it via LoroUndoPlugin) — the
        // structured fields are the editing path, so char-level backspace is
        // deliberately not offered inside these blocks. A legacy transition
        // (kind null) keeps char-level editing.
        //
        // An empty prose block is also removed whole. In particular, at the
        // start of the document Tiptap's default Backspace reaches
        // `clearNodes()` (the empty first block is not a paragraph), which
        // replaces the node and drops its `blockId` instead of deleting it.
        // The remaining single empty block is kept as the schema's required
        // placeholder. Range selections and non-empty prose fall through.
        deleteStructuredBlockAtCaret:
          () =>
          ({ state, tr, dispatch }: CommandProps) => {
            const { selection } = state
            if (!selection.empty) return false
            const { $from } = selection
            if ($from.depth !== 1) return false
            const block = $from.parent
            const name = block.type.name
            if (scoped && name === 'sceneHeading') return true
            const structured =
              name === 'sceneHeading' ||
              name === 'characterCue' ||
              (name === 'transition' && block.attrs.kind !== null)
            const emptyProse = !structured && block.isTextblock && block.content.size === 0
            if (!structured && !emptyProse) return false
            if (emptyProse && state.doc.childCount === 1) return true
            if (dispatch) {
              const actionType = state.schema.nodes.action
              if (state.doc.childCount === 1 && actionType) {
                tr.replaceWith(
                  0,
                  state.doc.content.size,
                  actionType.create({ blockId: createId('block') }),
                )
                tr.setSelection(TextSelection.create(tr.doc, 1))
              } else {
                const from = $from.before(1)
                tr.delete(from, $from.after(1))
                const caret = from === 0 ? 1 : from - 1
                tr.setSelection(TextSelection.create(tr.doc, caret))
              }
            }
            return true
          },
        cycleBlockType:
          () =>
          ({ state, tr, chain, commands, editor, view, dispatch }: CommandProps) => {
            const { $from, empty } = state.selection
            if ($from.depth < 1) return false
            const node = $from.node(1)
            const type = node.type.name as ScriptBlockType
            if (!(SCRIPT_BLOCK_TYPES as readonly string[]).includes(type)) return false
            if (interactive && !editor.isEditable) return false
            if (scoped && type === 'sceneHeading') {
              if (state.doc.childCount === 1) return commands.insertNextBlock()
              if (dispatch) tr.setSelection(Selection.near(state.doc.resolve($from.after(1)), 1))
              return true
            }

            // action 特例（对齐 Laper）：
            // - 普通有内容 action：下方插入空 action 行，光标移入。
            // - 由 Tab 循环转来的 action：继续原地换格式；有内容时同样不能
            //   再插入新块，否则类型循环会在 action 处中断。
            if (type === 'action') {
              const blockId = (node.attrs.blockId as string | null) ?? createId('block')
              const fromTabCycle =
                this.storage.wn !== null && this.storage.wnBlockId === blockId
              if (node.content.size > 0 && !fromTabCycle) {
                const insertPos = $from.after(1)
                return chain()
                  .insertContentAt(insertPos, {
                    type: 'action',
                    attrs: { blockId: createId('block') },
                  })
                  .setTextSelection(insertPos + 1)
                  .focus()
                  .run()
              }
              const afterCue = fromTabCycle && this.storage.wn === 'characterCue'
              this.storage.wn = null
              this.storage.wnBlockId = null
              if (interactive && afterCue && empty) {
                const index = $from.index(0)
                const group = choiceGroupAt(state.doc, index)
                const atOptionEnd = group?.options.some(({ start, end }) => start < index && end === index + 1)
                if (dispatch) setChoiceLineFormat(tr, $from.before(1), atOptionEnd ? group?.blockId : undefined)
                return true
              }
              const target: ScriptBlockType = afterCue ? 'transition' : 'characterCue'
              // 源块可能没有 blockId(粘贴/拖入的块走 schema 默认 null):转换
              // 必须补发,否则产出缺稳定 id 的结构化块,导出时直接炸。
              return chain()
                .setNode(target, defaultAttrsForType(target, blockId))
                .command(({ tr }) => {
                  if (STRUCTURED_TARGETS.has(target)) tagAutoEditBlock(tr, blockId)
                  return true
                })
                .focus()
                .run()
            }

            const blockId = (node.attrs.blockId as BlockId | null) ?? createId('block')
            if (interactive && empty && type === 'choiceOption') {
              const { groups, options } = interactiveStructure(state.doc)
              const option = options.get(blockId)
              const siblings = option && groups.get(option.groupId)?.options
              const { once, fallback, conditions, effects } = node.attrs
              const hasRules = once || fallback || Object.keys(conditions ?? {}).length || Object.keys(effects ?? {}).length
              if (node.content.size || hasRules || !option || !siblings ||
                siblings[0] === option || option.end !== option.start + 1) {
                return commands.continueInteractiveBlock()
              }
              if (dispatch) setChoiceLineFormat(tr, $from.before(1))
              return true
            }

            const group = interactive && empty && type === 'choiceGroup'
              ? interactiveStructure(state.doc).groups.get(blockId)
              : undefined
            const draftJoin = group && !node.content.size && group.join === group.start + 1
              ? interactiveStructure(state.doc).rows[group.join]
              : undefined
            if (interactive && empty && type === 'choiceGroup' && !draftJoin) return commands.continueInteractiveBlock()
            const next = draftJoin ? 'transition' : TAB_CYCLE[type]
            const target = next === 'sceneHeading' && (scoped || interactiveStructure(state.doc).depth[$from.index(0)]! > 0)
              ? 'action'
              : next
            if (!target) return false

            if (target === 'action') {
              this.storage.wn = type
              this.storage.wnBlockId = blockId
            }
            const converted = chain()
              .command(({ tr, state }) => {
                const pos = $from.before(1)
                tr.setNodeMarkup(pos, state.schema.nodes[target], defaultAttrsForType(target, blockId))
                if (draftJoin) {
                  tr.delete(draftJoin.pos, draftJoin.pos + draftJoin.node.nodeSize)
                  tr.setMeta(interactiveKey, { edit: true })
                }
                // A scene heading's raw text is the DERIVED rendering of its
                // structured fields — converting the block away must not turn
                // that rendering into plain text (unlike a cue, whose text IS
                // the character name). Drop the content instead.
                if (type === 'sceneHeading') {
                  const converted = tr.doc.nodeAt(pos)
                  if (converted && converted.content.size > 0) {
                    tr.delete(pos + 1, pos + converted.nodeSize - 1)
                  }
                  tr.setSelection(TextSelection.create(tr.doc, pos + 1))
                }
                return true
              })
              .command(({ tr }) => {
                if (STRUCTURED_TARGETS.has(target)) tagAutoEditBlock(tr, blockId)
                return true
              })
              .run()

            if (converted && dispatch && !view.hasFocus()) {
              const ownerDocument = view.dom.ownerDocument
              const previousFocus = ownerDocument.activeElement
              queueMicrotask(() => {
                if (editor.isDestroyed) return
                const activeElement = ownerDocument.activeElement
                if (activeElement !== ownerDocument.body && activeElement !== previousFocus) return
                view.focus()
                editor.commands.scrollIntoView()
              })
            }
            return converted
          },
      }
    },
  })
