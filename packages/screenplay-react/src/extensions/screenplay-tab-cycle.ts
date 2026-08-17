import { Extension } from '@tiptap/core'
import type { CommandProps } from '@tiptap/core'
import { SCREENPLAY_BLOCK_TYPES, createId } from '@dreamloom/screenplay-core'
import type { ScreenplayBlockType } from '@dreamloom/screenplay-core'

// Laper 对齐的 Tab 映射（非 action 块，原地转换）：
// transition → sceneHeading → action；characterCue/note → action；
// parenthetical ↔ dialogue。action 的特例（空块走 wn 记忆、有内容插入
// 空 action 行）在命令实现中单独处理。
const TAB_CYCLE: Partial<Record<ScreenplayBlockType, ScreenplayBlockType>> = {
  transition: 'sceneHeading',
  sceneHeading: 'action',
  characterCue: 'action',
  note: 'action',
  parenthetical: 'dialogue',
  dialogue: 'parenthetical',
}

// 原地转换只换类型：保留原 blockId，目标类型的特有属性显式取默认值
// （Tiptap setNode 用 attrs 覆盖，不给的键会沿用 schema 默认值，但 blockId
// 的默认值是 null，必须显式保留）。
function attrsForTabTarget(target: ScreenplayBlockType, blockId: string) {
  switch (target) {
    case 'sceneHeading':
      return {
        blockId,
        sceneId: createId('scene'),
        intExt: 'INT',
        locationId: null,
        timeOfDay: '',
        status: 'draft',
      }
    case 'characterCue':
      return { blockId, characterId: null }
    case 'note':
      return { blockId, visibility: 'normal' }
    default:
      return { blockId }
  }
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    screenplayTabCycle: {
      cycleBlockType: () => ReturnType
      deleteStructuredBlockAtCaret: () => ReturnType
    }
  }
}

export const ScreenplayTabCycleExtension = () =>
  Extension.create({
    name: 'screenplayTabCycle',
    addStorage() {
      // wn：上一次「转换落到 action」时的原类型（Laper 的 wn 记忆）。
      // 空 action 按 Tab 时消费：wn === 'characterCue' → transition，
      // 否则 → characterCue。
      return { wn: null as ScreenplayBlockType | null }
    },
    addKeyboardShortcuts() {
      return {
        Tab: () => this.editor.commands.cycleBlockType(),
        Backspace: () => this.editor.commands.deleteStructuredBlockAtCaret(),
      }
    },
    addCommands() {
      return {
        // Backspace with the caret anywhere inside a structured block (scene
        // heading, character cue) deletes the WHOLE block in one transaction
        // (undo restores it via LoroUndoPlugin) — the structured fields are
        // the editing path, so char-level backspace is deliberately not
        // offered inside these blocks. Range selections and other blocks
        // fall through to default.
        deleteStructuredBlockAtCaret:
          () =>
          ({ state, tr, dispatch }: CommandProps) => {
            const { selection } = state
            if (!selection.empty) return false
            const { $from } = selection
            if ($from.depth !== 1) return false
            const block = $from.parent
            if (block.type.name !== 'sceneHeading' && block.type.name !== 'characterCue') {
              return false
            }
            if (dispatch) {
              tr.delete($from.before(1), $from.after(1))
            }
            return true
          },
        cycleBlockType:
          () =>
          ({ state, chain }: CommandProps) => {
            const { $from } = state.selection
            if ($from.depth < 1) return false
            const node = $from.node(1)
            const type = node.type.name as ScreenplayBlockType
            if (!(SCREENPLAY_BLOCK_TYPES as readonly string[]).includes(type)) return false

            // action 特例（对齐 Laper）：
            // - 有内容：下方插入空 action 行，光标移入，不触碰 wn。
            // - 空块：消费 wn —— 刚从 characterCue 转来 → transition，否则 → characterCue。
            if (type === 'action') {
              if (node.content.size > 0) {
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
              const target: ScreenplayBlockType =
                this.storage.wn === 'characterCue' ? 'transition' : 'characterCue'
              this.storage.wn = null
              return chain()
                .setNode(target, attrsForTabTarget(target, node.attrs.blockId as string))
                .focus()
                .run()
            }

            const target = TAB_CYCLE[type]
            if (!target) return false

            if (target === 'action') this.storage.wn = type

            return chain()
              .setNode(target, attrsForTabTarget(target, node.attrs.blockId as string))
              .focus()
              .run()
          },
      }
    },
  })
