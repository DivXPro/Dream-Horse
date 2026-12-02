import { Extension } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { Fragment, Slice } from '@tiptap/pm/model'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { loroSyncPluginKey } from 'loro-prosemirror'
import { createId, indexChoiceGroups, isChoiceBoundary, isInteractiveBlock } from '@dreamloom/script-core'
import type { BlockId, DramaSession, JumpTarget, SceneId } from '@dreamloom/script-core'

type ScriptRow = { node: PMNode; pos: number }
type Structure = ReturnType<typeof indexChoiceGroups> & {
  rows: ScriptRow[]
  byId: Map<BlockId, number>
}

const structures = new WeakMap<PMNode, Structure>()

function indexRows(rows: ScriptRow[]) {
  return indexChoiceGroups(rows.map(({ node }) => ({
    type: node.type.name,
    blockId: node.attrs.blockId as BlockId | null,
    groupId: node.attrs.groupId as BlockId | null,
    parentOptionId: node.attrs.parentOptionId as BlockId | null,
  })), { allowEmptyGroups: true })
}

export function interactiveStructure(doc: PMNode): Structure {
  const existing = structures.get(doc)
  if (existing) return existing
  const rows: ScriptRow[] = []
  const byId = new Map<BlockId, number>()
  doc.forEach((node, pos, index) => {
    rows.push({ node, pos })
    const blockId = node.attrs.blockId as BlockId | null
    if (blockId && !byId.has(blockId)) byId.set(blockId, index)
  })
  const structure = { ...indexRows(rows), rows, byId }
  structures.set(doc, structure)
  return structure
}

export function duplicateScriptNodes(nodes: readonly PMNode[]): PMNode[] {
  const blockIds = new Map<BlockId, BlockId>()
  const sceneIds = new Map<SceneId, SceneId>()
  const attrs = nodes.map((node) => {
    const blockId = createId('block') as BlockId
    if (node.attrs.blockId) blockIds.set(node.attrs.blockId as BlockId, blockId)
    if (node.type.name !== 'sceneHeading') return { ...node.attrs, blockId }
    const sceneId = createId('scene') as SceneId
    if (node.attrs.sceneId) sceneIds.set(node.attrs.sceneId as SceneId, sceneId)
    return { ...node.attrs, blockId, sceneId }
  })
  return nodes.map((node, index) => {
    const copied = attrs[index]! as Record<string, unknown>
    if (node.type.name === 'choiceGroup') copied.parentOptionId = null
    const groupId = copied.groupId as BlockId | undefined
    if (groupId) copied.groupId = blockIds.get(groupId) ?? groupId
    const target = copied.target as JumpTarget | null | undefined
    if (target?.kind === 'scene') {
      copied.target = { kind: 'scene', id: sceneIds.get(target.id) ?? target.id }
    } else if (target?.kind === 'block') {
      copied.target = { kind: 'block', id: blockIds.get(target.id) ?? target.id }
    }
    return node.type.create(copied, node.content, node.marks)
  })
}

export function bindChoiceParents(tr: Transaction, shouldBind: (blockId: BlockId) => boolean): void {
  const { groups, rows } = interactiveStructure(tr.doc)
  for (const group of groups.values()) {
    if (!shouldBind(group.blockId)) continue
    const { node, pos } = rows[group.start]!
    if (node.attrs.parentOptionId !== group.parentOptionId) {
      tr.setNodeAttribute(pos, 'parentOptionId', group.parentOptionId)
    }
  }
}

type InteractiveState = {
  folded: ReadonlySet<BlockId>
  hidden: ReadonlySet<number>
  decorations: DecorationSet
}

type InteractiveMeta = {
  edit?: boolean
  folded?: ReadonlySet<BlockId>
}

export const interactiveKey = new PluginKey<InteractiveState>('interactiveScreenplay')

function foldRange(structure: Structure, blockId: BlockId): [number, number] | undefined {
  const group = structure.groups.get(blockId)
  if (group) return [group.start + 1, group.join]
  const option = structure.options.get(blockId)
  if (option) return [option.start + 1, option.end]
  return undefined
}

function buildState(doc: PMNode, folded: ReadonlySet<BlockId>): InteractiveState {
  const structure = interactiveStructure(doc)
  const boundaries = new Int32Array(structure.rows.length + 1)
  const active = new Set<BlockId>()
  for (const id of folded) {
    const range = foldRange(structure, id)
    if (!range) continue
    active.add(id)
    boundaries[range[0]]! += 1
    boundaries[range[1]]! -= 1
  }
  const hidden = new Set<number>()
  const draftJoins = new Set<number>()
  for (const group of structure.groups.values()) {
    if (group.options.length === 0 && group.join === group.start + 1) draftJoins.add(group.join)
  }
  const decorations: Decoration[] = []
  let foldedDepth = 0
  structure.rows.forEach(({ node, pos }, index) => {
    foldedDepth += boundaries[index]!
    const depth = structure.depth[index]!
    const attrs: Record<string, string> = {}
    if (foldedDepth > 0 || draftJoins.has(index)) {
      hidden.add(index)
      attrs.class = 'dl-branch-hidden'
    } else if (depth > 0) {
      attrs.style = `--dl-branch-indent: ${depth * 0.9}em`
      attrs.class = 'dl-branch-indented'
    }
    if (structure.invalid.has(index)) attrs['data-dl-branch-error'] = 'true'
    if (Object.keys(attrs).length > 0) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, attrs))
    }
  })
  return { folded: active, hidden, decorations: DecorationSet.create(doc, decorations) }
}

export function isBranchFolded(editor: Editor, blockId: BlockId): boolean {
  return interactiveKey.getState(editor.state)?.folded.has(blockId) ?? false
}

export function toggleBranchFold(editor: Editor, blockId: BlockId): void {
  const { state, view } = editor
  const structure = interactiveStructure(state.doc)
  const range = foldRange(structure, blockId)
  if (!range) return
  const folded = new Set(interactiveKey.getState(state)?.folded)
  const tr = state.tr
  if (!folded.delete(blockId)) {
    folded.add(blockId)
    const index = state.selection.$head.index(0)
    if (index >= range[0] && index < range[1]) {
      tr.setSelection(Selection.near(tr.doc.resolve(structure.rows[range[0] - 1]!.pos + 1)))
    }
  }
  view.dispatch(tr.setMeta(interactiveKey, { folded }))
}

export function revealInteractiveBlock(editor: Editor, blockIndex: number): void {
  const folded = interactiveKey.getState(editor.state)?.folded
  if (!folded?.size) return
  const remainder = new Set(folded)
  const structure = interactiveStructure(editor.state.doc)
  for (const id of folded) {
    const range = foldRange(structure, id)
    if (range && blockIndex >= range[0] && blockIndex < range[1]) remainder.delete(id)
  }
  if (remainder.size !== folded.size) {
    editor.view.dispatch(editor.state.tr.setMeta(interactiveKey, { folded: remainder }))
  }
}

function sameOptionOrder(before: Structure, after: Structure): boolean {
  for (const [id, oldGroup] of before.groups) {
    const newGroup = after.groups.get(id)
    if (!newGroup) continue
    if (
      oldGroup.options.length !== newGroup.options.length ||
      oldGroup.options.some((option, index) => newGroup.options[index]?.blockId !== option.blockId)
    ) return false
  }
  return true
}

function pasteInteractiveSlice(slice: Slice, doc: PMNode, session?: DramaSession): Slice {
  const rows: ScriptRow[] = []
  slice.content.forEach((node, pos) => rows.push({ node, pos }))
  const needsNewIds = rows.some(({ node }) => {
    if (isInteractiveBlock(node.type.name)) return true
    const blockId = node.attrs.blockId as BlockId | null
    return blockId && (interactiveStructure(doc).byId.has(blockId) || session?.getBlockEpisode(blockId))
  })
  if (!needsNewIds) return slice
  const { groups, options, invalid } = indexRows(rows)
  const copies = duplicateScriptNodes(rows.flatMap(({ node }, index) => {
    const { type, attrs } = node
    if (!isChoiceBoundary(type.name)) return [node]
    const group = type.name === 'choiceGroup'
      ? groups.get(attrs.blockId as BlockId)
      : groups.get(attrs.groupId as BlockId)
    if (
      group && !invalid.has(index) && !invalid.has(group.start) &&
      (type.name !== 'choiceOption' || options.has(attrs.blockId as BlockId))
    ) return [node]
    return node.textContent ? [doc.type.schema.nodes.action!.create(null, node.content)] : []
  }))
  if (copies.length === 0) return Slice.empty
  return new Slice(
    Fragment.fromArray(copies),
    Math.min(slice.openStart, copies[0]!.isTextblock ? 1 : 0),
    Math.min(slice.openEnd, copies.at(-1)!.isTextblock ? 1 : 0),
  )
}

export const InteractiveStructureExtension = Extension.create({
  name: 'interactiveStructure',
  addProseMirrorPlugins() {
    const { scriptSessionBridge } = this.editor.extensionStorage as unknown as {
      scriptSessionBridge?: { session: DramaSession }
    }
    return [
      new Plugin<InteractiveState>({
        key: interactiveKey,
        state: {
          init: (_config, state) => buildState(state.doc, new Set()),
          apply: (tr, previous) => {
            const meta = tr.getMeta(interactiveKey) as InteractiveMeta | undefined
            if (!tr.docChanged && !meta?.folded) return previous
            return buildState(tr.doc, meta?.folded ?? previous.folded)
          },
        },
        filterTransaction(tr) {
          if (!tr.docChanged || tr.getMeta(loroSyncPluginKey)) return true
          const before = interactiveStructure(tr.before)
          const after = interactiveStructure(tr.doc)
          const meta = tr.getMeta(interactiveKey) as InteractiveMeta | undefined
          return after.invalid.size <= before.invalid.size &&
            (meta?.edit === true || sameOptionOrder(before, after))
        },
        appendTransaction(transactions, oldState, state) {
          if (!state.selection.empty || !transactions.some((tr) => tr.selectionSet)) return null
          const hidden = interactiveKey.getState(state)?.hidden
          const index = state.selection.$head.index(0)
          if (!hidden?.has(index)) return null
          const rows = interactiveStructure(state.doc).rows
          const direction = state.selection.head >= oldState.selection.head ? 1 : -1
          let visible = index + direction
          while (hidden.has(visible)) visible += direction
          const row = rows[visible]
          if (!row) return null
          return state.tr.setSelection(Selection.near(
            state.doc.resolve(row.pos + (row.node.isTextblock ? 1 : 0)),
            direction,
          ))
        },
        props: {
          decorations: (state) => interactiveKey.getState(state)?.decorations,
          transformPasted: (slice, view) => view.dragging
            ? slice
            : pasteInteractiveSlice(slice, view.state.doc, scriptSessionBridge?.session),
        },
      }),
    ]
  },
})
