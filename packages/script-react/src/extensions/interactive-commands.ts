import { Extension } from '@tiptap/core'
import { Fragment } from '@tiptap/pm/model'
import type { Schema } from '@tiptap/pm/model'
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { loroSyncPluginKey, loroUndoPluginKey } from 'loro-prosemirror'
import { createId, isInteractiveBlock } from '@dreamloom/script-core'
import type { BlockId, ChoiceRules, JumpTarget } from '@dreamloom/script-core'
import {
  bindChoiceParents,
  duplicateScriptNodes,
  interactiveKey,
  interactiveStructure,
} from './interactive-structure.js'

type InsertableInteraction = 'choiceGroup' | 'jump' | 'interactiveEnd'
export type InteractiveWritingCommand = InsertableInteraction | 'choiceOption' | 'choiceJoin'
const TEXT_UNDO_MERGE_MS = 1000

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    interactiveScreenplay: {
      insertInteractiveBlock: (kind: InsertableInteraction) => ReturnType
      writeInteractiveLine: (kind: InteractiveWritingCommand) => ReturnType
      continueInteractiveBlock: () => ReturnType
      setJumpTarget: (blockId: BlockId, target: JumpTarget) => ReturnType
      setChoiceRules: (blockId: BlockId, rules: ChoiceRules) => ReturnType
      addChoiceOption: (groupId: BlockId) => ReturnType
      moveChoiceOption: (optionId: BlockId, direction: -1 | 1) => ReturnType
      duplicateChoiceGroup: (groupId: BlockId) => ReturnType
      removeInteractiveBlock: (blockId: BlockId) => ReturnType
    }
  }
}

function createBlock(schema: Schema, type: string, attrs: Record<string, unknown> = {}) {
  return schema.nodes[type]!.create({ blockId: createId('block'), ...attrs })
}

function createOption(schema: Schema, groupId: BlockId) {
  return [createBlock(schema, 'choiceOption', { groupId }), createBlock(schema, 'action')]
}

export function setChoiceLineFormat(tr: Transaction, position: number, optionGroupId?: BlockId) {
  const { schema } = tr.doc.type
  const source = tr.doc.nodeAt(position)!
  const blockId = (source.attrs.blockId as BlockId | null) ?? createId('block')
  if (optionGroupId) {
    tr.setNodeMarkup(position, schema.nodes.choiceOption, { blockId, groupId: optionGroupId })
  } else {
    tr.setNodeMarkup(position, schema.nodes.choiceGroup, { blockId })
    tr.insert(position + source.nodeSize, createBlock(schema, 'choiceJoin', { groupId: blockId }))
  }
  tr.setSelection(TextSelection.create(tr.doc, position + 1))
  tr.setMeta(interactiveKey, { edit: true }).scrollIntoView()
}

export function choiceGroupAt(doc: EditorState['doc'], index: number) {
  return [...interactiveStructure(doc).groups.values()]
    .find((group) => group.start < index && index < group.join)
}

export function interactiveLine(state: EditorState) {
  const { $from, empty } = state.selection
  if (!empty || $from.depth !== 1 || $from.parent.type.name !== 'action' || $from.parentOffset !== $from.parent.content.size) return null
  const text = $from.parent.firstChild
  if ($from.parent.childCount !== 1 || !text?.isText) return null
  const match = /^[/／]([^\s/／]*)$/u.exec(text.text!)
  if (!match) return null
  return {
    from: $from.before(1),
    to: $from.after(1),
    query: match[1]!.toLowerCase(),
    groupId: choiceGroupAt(state.doc, $from.index(0))?.blockId,
  }
}

function continueInAction(tr: Transaction, position: number) {
  if (tr.doc.nodeAt(position)?.type.name !== 'action') {
    tr.insert(position, createBlock(tr.doc.type.schema, 'action'))
  }
  tr.setSelection(TextSelection.create(tr.doc, position + 1)).scrollIntoView()
}

function insertionPosition(state: EditorState): number {
  const end = state.selection.$to
  const block = end.depth === 0 ? end.nodeBefore : end.node(1)
  if (block?.type.name === 'choiceGroup') {
    const structure = interactiveStructure(state.doc)
    const group = structure.groups.get(block.attrs.blockId as BlockId)
    const join = group && structure.rows[group.join]
    if (join) return join.pos + join.node.nodeSize
  }
  return end.depth === 0 ? end.pos : end.after(1)
}

export const InteractiveCommandsExtension = Extension.create({
  name: 'interactiveCommands',
  priority: 110,
  addStorage() {
    return { separateNextEdit: false }
  },
  dispatchTransaction({ transaction, next }) {
    if (transaction.docChanged && !transaction.getMeta(loroSyncPluginKey)) {
      const previous = interactiveStructure(transaction.before)
      bindChoiceParents(transaction, (blockId) =>
        previous.rows[previous.byId.get(blockId) ?? -1]?.node.type.name !== 'choiceGroup',
      )
    }
    const structureEdit = transaction.getMeta(interactiveKey)?.edit === true
    const undo = loroUndoPluginKey.getState(this.editor.state)?.undoManager
    if (
      !undo || !transaction.docChanged || transaction.getMeta(loroSyncPluginKey) ||
      (!structureEdit && !this.storage.separateNextEdit)
    ) {
      next(transaction)
      return
    }
    const before = this.editor.state.doc
    undo.setMergeInterval(0)
    try {
      next(transaction)
      if (this.editor.state.doc !== before) this.storage.separateNextEdit = structureEdit
    } finally {
      undo.setMergeInterval(TEXT_UNDO_MERGE_MS)
    }
  },
  addCommands() {
    return {
      writeInteractiveLine: (kind) => ({ editor, state, tr, dispatch }) => {
        const line = interactiveLine(state)
        if (!editor.isEditable || !line) return false
        const structure = interactiveStructure(state.doc)
        const group = line.groupId ? structure.groups.get(line.groupId) : undefined
        if ((kind === 'choiceOption' || kind === 'choiceJoin') && !group) return false
        if (!dispatch) return true

        if (kind === 'choiceOption' || kind === 'choiceJoin') {
          const join = structure.rows[group!.join]!
          tr.delete(line.from, line.to)
          const position = tr.mapping.map(join.pos)
          if (kind === 'choiceOption') {
            tr.insert(position, createOption(state.schema, group!.blockId))
            tr.setSelection(TextSelection.create(tr.doc, position + 1))
          } else {
            continueInAction(tr, position + join.node.nodeSize)
          }
        } else if (kind === 'choiceGroup') {
          tr.delete(line.from + 1, line.to - 1)
          setChoiceLineFormat(tr, line.from)
          return true
        } else {
          const block = createBlock(state.schema, kind)
          tr.replaceWith(line.from, line.to, block)
          tr.setSelection(kind === 'jump'
            ? NodeSelection.create(tr.doc, line.from)
            : TextSelection.create(tr.doc, line.from + 1))
        }
        tr.setMeta(interactiveKey, { edit: true }).scrollIntoView()
        return true
      },
      continueInteractiveBlock: () => ({ editor, state, tr, view, dispatch }) => {
        if (!editor.isEditable || view.composing) return false
        if (state.selection instanceof NodeSelection &&
            (state.selection.node.type.name === 'jump' || state.selection.node.type.name === 'choiceJoin')) {
          if (dispatch) continueInAction(tr, state.selection.to)
          return true
        }
        const { $from, empty } = state.selection
        if (!empty || $from.depth !== 1) return false
        const type = $from.parent.type.name
        if (type !== 'choiceGroup' && type !== 'choiceOption' && type !== 'interactiveEnd') return false
        const at = $from.after(1)
        const next = state.doc.nodeAt(at)
        const blockId = $from.parent.attrs.blockId as BlockId
        const firstOption = type === 'choiceGroup' && next?.type.name === 'choiceJoin' && next.attrs.groupId === blockId
        if (type === 'choiceGroup' && next?.type.name !== 'choiceOption' && !firstOption) return true
        if (!dispatch) return true
        if (type !== 'interactiveEnd') {
          const folded = new Set(interactiveKey.getState(state)?.folded)
          folded.delete(blockId)
          tr.setMeta(interactiveKey, { folded, edit: firstOption })
        }
        if (firstOption) {
          tr.insert(at, createBlock(state.schema, 'choiceOption', { groupId: blockId }))
        } else if (type === 'interactiveEnd' || (
          type === 'choiceOption' && (!next || next.type.name === 'choiceJoin' || next.type.name === 'choiceOption')
        )) {
          tr.insert(at, createBlock(state.schema, 'action'))
        }
        const following = tr.doc.nodeAt(at)
        tr.setSelection(following?.isTextblock
          ? TextSelection.create(tr.doc, at + 1)
          : NodeSelection.create(tr.doc, at)).scrollIntoView()
        return true
      },
      setJumpTarget: (blockId, target) => ({ editor, state, tr, dispatch }) => {
        const { byId, rows } = interactiveStructure(state.doc)
        const row = rows[byId.get(blockId) ?? -1]
        if (!editor.isEditable || row?.node.type.name !== 'jump') return false
        if (dispatch) {
          tr.setNodeAttribute(row.pos, 'target', target)
          tr.setSelection(NodeSelection.create(tr.doc, row.pos)).scrollIntoView()
          tr.setMeta(interactiveKey, { edit: true })
        }
        return true
      },
      setChoiceRules: (blockId, rules) => ({ editor, state, tr, dispatch }) => {
        const { byId, rows } = interactiveStructure(state.doc)
        const row = rows[byId.get(blockId) ?? -1]
        if (!editor.isEditable || row?.node.type.name !== 'choiceOption') return false
        if (dispatch) {
          tr.setNodeMarkup(row.pos, undefined, { ...row.node.attrs, ...rules })
          tr.setMeta(interactiveKey, { edit: true })
        }
        return true
      },
      insertInteractiveBlock: (kind) => ({ editor, state, tr, dispatch }) => {
        if (!editor.isEditable) return false
        if (!dispatch) return true
        const position = insertionPosition(state)
        const block = createBlock(state.schema, kind)
        const blockId = block.attrs.blockId as BlockId
        const nodes = kind === 'choiceGroup'
          ? [
              block,
              ...createOption(state.schema, blockId),
              ...createOption(state.schema, blockId),
              createBlock(state.schema, 'choiceJoin', { groupId: blockId }),
            ]
          : [block]
        const next = state.doc.nodeAt(position)
        if (kind === 'choiceGroup' && (!next || next.type.name === 'sceneHeading')) {
          nodes.push(createBlock(state.schema, 'action'))
        }
        tr.insert(position, Fragment.fromArray(nodes))
        tr.setSelection(kind === 'jump'
          ? NodeSelection.create(tr.doc, position)
          : TextSelection.create(tr.doc, position + 1))
        tr.setMeta(interactiveKey, { edit: true })
        return true
      },
      addChoiceOption: (groupId) => ({ editor, state, tr, dispatch }) => {
        const structure = interactiveStructure(state.doc)
        const group = structure.groups.get(groupId)
        if (!editor.isEditable || !group) return false
        if (!dispatch) return true
        const position = structure.rows[group.join]!.pos
        const folded = new Set(interactiveKey.getState(state)?.folded)
        folded.delete(groupId)
        tr.insert(position, createOption(state.schema, groupId))
        tr.setSelection(TextSelection.create(tr.doc, position + 1))
        tr.setMeta(interactiveKey, { edit: true, folded })
        return true
      },
      moveChoiceOption: (blockId, direction) => ({ editor, state, tr, dispatch }) => {
        const structure = interactiveStructure(state.doc)
        const option = structure.options.get(blockId)
        const group = option && structure.groups.get(option.groupId)
        if (!editor.isEditable || !option || !group) return false
        const index = group.options.indexOf(option)
        const sibling = group.options[index + direction]
        if (!sibling) return false
        if (!dispatch) return true
        const left = direction === -1 ? sibling : option
        const right = direction === -1 ? option : sibling
        const leftPos = structure.rows[left.start]!.pos
        const rightPos = structure.rows[right.start]!.pos
        const end = structure.rows[right.end]!.pos
        const leftContent = state.doc.slice(leftPos, rightPos).content
        const rightContent = state.doc.slice(rightPos, end).content
        tr.replaceWith(leftPos, end, rightContent.append(leftContent))
        tr.setSelection(TextSelection.create(
          tr.doc,
          leftPos + (direction === 1 ? rightContent.size : 0) + 1,
        ))
        tr.setMeta(interactiveKey, { edit: true })
        return true
      },
      duplicateChoiceGroup: (groupId) => ({ editor, state, tr, dispatch }) => {
        const structure = interactiveStructure(state.doc)
        const group = structure.groups.get(groupId)
        if (!editor.isEditable || !group) return false
        if (!dispatch) return true
        const join = structure.rows[group.join]!
        const at = join.pos + join.node.nodeSize
        const copy = structure.rows.slice(group.start, group.join + 1).map(({ node }) => node)
        tr.insert(at, duplicateScriptNodes(copy))
        tr.setSelection(TextSelection.create(tr.doc, at + 1))
        tr.setMeta(interactiveKey, { edit: true })
        return true
      },
      removeInteractiveBlock: (blockId) => ({ editor, state, tr, dispatch }) => {
        const structure = interactiveStructure(state.doc)
        const index = structure.byId.get(blockId)
        if (!editor.isEditable || index === undefined) return false
        const row = structure.rows[index]!
        if (!isInteractiveBlock(row.node.type.name)) return false
        const group = structure.groups.get(blockId)
        const option = structure.options.get(blockId)
        const last = group ? group.join : option ? option.end - 1 : index
        const end = structure.rows[last]!
        if (!dispatch) return true
        tr.delete(row.pos, end.pos + end.node.nodeSize)
        tr.setSelection(Selection.near(tr.doc.resolve(Math.min(row.pos, tr.doc.content.size))))
        tr.setMeta(interactiveKey, { edit: true })
        return true
      },
    }
  },
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.continueInteractiveBlock(),
      Backspace: () => {
        const { selection } = this.editor.state
        if (!selection.empty || selection.$from.parentOffset !== 0) return false
        const type = selection.$from.parent.type.name
        if (!['choiceGroup', 'choiceOption', 'interactiveEnd'].includes(type)) return false
        const blockId = selection.$from.parent.attrs.blockId as BlockId | null
        if (!blockId) return true
        return this.editor.commands.removeInteractiveBlock(blockId)
      },
    }
  },
})
