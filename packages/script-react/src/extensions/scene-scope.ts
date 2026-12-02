import { Extension } from '@tiptap/core'
import { Fragment } from '@tiptap/pm/model'
import type { Node as PMNode, Schema } from '@tiptap/pm/model'
import { closeHistory, history } from '@tiptap/pm/history'
import { EditorState, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import { createNodeFromLoroObj, loroSyncPluginKey, updateLoroToPmState } from 'loro-prosemirror'
import type { LoroDocType, LoroNode, LoroNodeMapping } from 'loro-prosemirror'
import type { DramaSession, EpisodeId, SceneId } from '@dreamloom/script-core'
import { SCENE_HEADING_FIELDS_META } from './heading-editor/apply-fields.js'

const sceneSyncKey = new PluginKey('scriptSceneSync')
const sceneWrites = new WeakSet<LoroDocType>()

export function isSceneEditorWrite(doc: LoroDocType): boolean {
  return sceneWrites.has(doc)
}

function isSceneHeading(node: PMNode | null): node is PMNode {
  return node?.type.name === 'sceneHeading'
}

function keepsHeading(doc: PMNode, heading: PMNode) {
  const first = doc.firstChild
  return isSceneHeading(first) &&
    first.attrs.sceneId === heading.attrs.sceneId &&
    first.attrs.blockId === heading.attrs.blockId
}

function containsHeading(fragment: Fragment) {
  let found = false
  fragment.forEach((node) => { found ||= isSceneHeading(node) })
  return found
}

function readScene(schema: Schema, container: LoroNode | undefined, session: DramaSession, sceneId: SceneId) {
  const children = container?.get('children')
  if (!children || container?.get('nodeName') !== schema.topNodeType.name) return null
  const mapping: LoroNodeMapping = new Map()
  const containers = children.toArray()
  const blocks: PMNode[] = []
  for (const child of containers) {
    if (!('get' in child)) return null
    const block = createNodeFromLoroObj(schema, child, mapping)
    if (!block) return null
    blocks.push(block)
  }
  const start = blocks.findIndex((node) =>
    isSceneHeading(node) && node.attrs.sceneId === sceneId && node.attrs.blockId,
  )
  if (start < 0) return null
  const end = blocks.findIndex((node, index) => index > start && isSceneHeading(node))
  const boundary = end < 0 ? blocks.length : end
  const before = blocks.slice(0, start)
  const after = blocks.slice(boundary)
  const scene = blocks.slice(start, boundary)
  const heading = scene[0]!
  const live = session.getScene(sceneId)
  if (live && (heading.attrs.setId !== live.setId || heading.attrs.omitted !== live.omitted)) {
    const normalized = heading.type.create({
      ...heading.attrs,
      setId: live.setId,
      omitted: live.omitted,
    }, heading.content)
    scene[0] = normalized
    mapping.set(containers[start]!.id, normalized)
  }

  return {
    scene: schema.topNodeType.create(null, scene),
    before,
    after,
    sceneById: new Map(scene.map((node) => [node.attrs.blockId as string, node])),
    outsideIds: new Set([...before, ...after].map((node) => node.attrs.blockId as string)),
    mapping,
  }
}

function canWriteBlocks(doc: PMNode, outsideIds: Set<string>) {
  const ids = new Set<string>()
  for (let index = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index)
    if (index > 0 && isSceneHeading(node)) return false
    const id = node.attrs.blockId as string | null
    if (!id) continue
    if (outsideIds.has(id) || ids.has(id)) return false
    ids.add(id)
  }
  return true
}

function sourceTransaction(state: EditorState, next: PMNode) {
  const tr = state.tr
  const start = state.doc.content.findDiffStart(next.content)
  if (start === null) return tr
  const end = state.doc.content.findDiffEnd(next.content)!
  const overlap = Math.max(0, start - Math.min(end.a, end.b))
  const step = new ReplaceStep(start, end.a + overlap, next.slice(start, end.b + overlap))
  const trial = step.apply(state.doc)
  const replacement = trial.doc?.eq(next)
    ? tr.step(step)
    : tr.replaceWith(0, state.doc.content.size, next.content)
  if (!isSceneHeading(state.doc.firstChild)) {
    replacement.setSelection(Selection.atStart(replacement.doc))
  }
  return replacement
}

/**
 * Show one scene in ProseMirror. The current Loro episode supplies the exact
 * outside fragments for a write, so the library keeps their containers and
 * the editor only contributes the selected scene's replacement fragment.
 */
export const SceneScopeExtension = (
  session: DramaSession,
  episodeId: EpisodeId,
  sceneId: SceneId,
) => Extension.create({
  name: 'scriptSceneScope',
  addProseMirrorPlugins() {
    const editor = this.editor
    const binding = session.getEditorBinding(episodeId)
    const doc = binding.doc as LoroDocType
    const container = doc.getContainerById(binding.containerId) as LoroNode | undefined
    let cached: ReturnType<typeof readScene> | undefined
    let baseline: PMNode | null = null
    const read = (schema: Schema) => {
      if (cached === undefined) cached = readScene(schema, container, session, sceneId)
      return cached
    }

    return [
      new Plugin({
        key: sceneSyncKey,
        filterTransaction(tr, state) {
          if (!tr.docChanged || tr.getMeta(sceneSyncKey)) return true
          if (!editor.isEditable || !baseline) return false
          const source = read(state.schema)
          const heading = baseline.firstChild
          const before = tr.before.firstChild
          const after = tr.doc.firstChild
          return !!source && source.scene.eq(baseline) && isSceneHeading(heading) &&
            (before?.textContent === after?.textContent || tr.getMeta(SCENE_HEADING_FIELDS_META)) &&
            tr.docs.every((node) => keepsHeading(node, heading)) &&
            keepsHeading(tr.doc, heading) &&
            canWriteBlocks(tr.doc, source.outsideIds)
        },
        props: {
          editable: (state) => isSceneHeading(state.doc.firstChild),
          handlePaste: (_view, _event, slice) => containsHeading(slice.content),
          handleDrop: (_view, _event, slice) => containsHeading(slice.content),
        },
        view(view) {
          let applyingSource = false
          let writing = false
          let scheduled = false
          const refresh = () => {
            scheduled = false
            if (view.isDestroyed) return
            const { state } = view
            baseline = read(state.schema)?.scene ?? null
            const next = baseline ?? state.schema.topNodeType.createAndFill()!
            if (next.eq(state.doc)) return
            const tr = closeHistory(sourceTransaction(state, next))
            tr.setMeta(sceneSyncKey, true)
            tr.setMeta(loroSyncPluginKey, { type: 'non-local-updates' })
            tr.setMeta('addToHistory', false)
            applyingSource = true
            try {
              view.dispatch(tr)
            } finally {
              applyingSource = false
            }
          }
          const unsubscribe = container?.subscribe(() => {
            cached = undefined
            if (writing || scheduled) return
            scheduled = true
            queueMicrotask(refresh)
          })
          const initial = setTimeout(refresh, 0)
          return {
            update(current, previous) {
              const next = current.state.doc
              if (applyingSource || next.eq(previous.doc)) return
              const source = read(current.state.schema)
              if (!source || !source.scene.eq(previous.doc)) return
              const blocks = [...source.before]
              next.forEach((node) => {
                const original = source.sceneById.get(node.attrs.blockId)
                blocks.push(original?.eq(node) ? original : node)
              })
              const episode = next.type.create(null, [...blocks, ...source.after])
              baseline = next
              writing = true
              sceneWrites.add(doc)
              try {
                updateLoroToPmState(doc, source.mapping, EditorState.create({ doc: episode }), binding.containerId)
              } finally {
                sceneWrites.delete(doc)
                writing = false
                cached = undefined
              }
            },
            destroy() {
              clearTimeout(initial)
              unsubscribe?.()
            },
          }
        },
      }),
      history({ newGroupDelay: 1000 }),
    ]
  },
  addKeyboardShortcuts() {
    return {
      'Mod-a': () => {
        const { state, view } = this.editor
        const heading = state.doc.firstChild
        if (!isSceneHeading(heading)) return false
        if (state.doc.childCount > 1) {
          const from = state.doc.resolve(heading.nodeSize)
          const to = state.doc.resolve(state.doc.content.size)
          const selection = TextSelection.between(from, to, 1)
          if (selection.from > heading.nodeSize) view.dispatch(state.tr.setSelection(selection))
        }
        return true
      },
    }
  },
})
