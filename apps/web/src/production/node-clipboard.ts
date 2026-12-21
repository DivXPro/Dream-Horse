import {
  createId,
  type ProductionFieldNode,
  type ProductionImageEditorDocument,
  type ProductionImageNode,
  type ProductionImageNodeId,
  type ProductionLabelNode,
  type ProductionRoll,
  type ProductionTextNode,
  type ProductionTextNodeId,
  type ProductionVideoNode,
} from '@dreamloom/script-core'
import type { CanvasPoint } from './card-placement.js'
import type { FlowNodeKind } from './flow-model.js'

export type ProductionNodeClipboardItem =
  | { kind: 'image'; node: ProductionImageNode; position: CanvasPoint }
  | { kind: 'text'; node: ProductionTextNode; position: CanvasPoint }
  | { kind: 'video'; node: ProductionVideoNode; position: CanvasPoint }
  | { kind: 'label'; node: ProductionLabelNode; position: CanvasPoint }
  | { kind: 'field'; node: ProductionFieldNode; position: CanvasPoint }

export type ProductionNodeClipboard = {
  sourceRollId: string
  origin: CanvasPoint
  items: ProductionNodeClipboardItem[]
}

export type ProductionNodePasteResult = {
  roll: ProductionRoll
  nodeIds: string[]
}

export function productionNodeCopyable(kind: FlowNodeKind): boolean {
  return kind === 'image' || kind === 'text' || kind === 'video' || kind === 'label' || kind === 'field'
}

export function productionNodeRenameable(kind: FlowNodeKind): boolean {
  return kind === 'image' || kind === 'text' || kind === 'video' || kind === 'label' || kind === 'field' || kind === 'roll'
}

function copyableNodeId(nodeId: string): boolean {
  return nodeId.startsWith('image:') ||
    nodeId.startsWith('text:') ||
    nodeId.startsWith('video:') ||
    nodeId.startsWith('label:')
}

function clipboardItem(
  roll: ProductionRoll,
  nodeId: string,
  position: CanvasPoint,
): ProductionNodeClipboardItem | null {
  const separator = nodeId.indexOf(':')
  if (separator <= 0) return null
  const kind = nodeId.slice(0, separator)
  const localId = nodeId.slice(separator + 1)
  if (kind === 'image') {
    const node = roll.imageNodes?.find((item) => item.id === localId)
    return node ? { kind, node, position } : null
  }
  if (kind === 'text') {
    const node = roll.textNodes?.find((item) => item.id === localId)
    return node ? { kind, node, position } : null
  }
  if (kind === 'video') {
    const node = roll.videoNodes?.find((item) => item.id === localId)
    return node ? { kind, node, position } : null
  }
  if (kind === 'label') {
    const node = roll.labelNodes?.find((item) => item.id === localId)
    return node ? { kind, node, position } : null
  }
  if (kind === 'field') {
    const node = roll.fieldNodes?.find((item) => item.id === localId)
    return node ? { kind, node, position } : null
  }
  return null
}

export function createProductionNodeClipboard(
  roll: ProductionRoll,
  nodes: readonly { id: string; position: CanvasPoint }[],
  absolutePositions?: Readonly<Record<string, CanvasPoint>>,
): ProductionNodeClipboard | null {
  const selectedPositions = new Map(nodes.map((node) => [node.id, node.position]))
  const seen = new Set<string>()
  const items: ProductionNodeClipboardItem[] = []
  const add = (nodeId: string, fallback?: CanvasPoint) => {
    if (seen.has(nodeId)) return
    const position = selectedPositions.get(nodeId) ??
      absolutePositions?.[nodeId] ??
      roll.nodePositions?.[nodeId] ??
      fallback
    if (!position) return
    const item = clipboardItem(roll, nodeId, position)
    if (!item) return
    seen.add(nodeId)
    items.push(item)
    if (item.kind !== 'field') return
    for (const childId of item.node.nodeIds ?? []) {
      if (copyableNodeId(childId)) add(childId, position)
    }
  }
  for (const node of nodes) add(node.id)
  if (items.length === 0) return null
  return {
    sourceRollId: roll.id,
    origin: {
      x: Math.min(...items.map((item) => item.position.x)),
      y: Math.min(...items.map((item) => item.position.y)),
    },
    items,
  }
}

function referenceIds(
  ids: readonly string[] | undefined,
  idMap: ReadonlyMap<string, string>,
  existingNodeIds: ReadonlySet<string>,
): string[] | undefined {
  if (ids === undefined) return undefined
  const result: string[] = []
  const seen = new Set<string>()
  for (const id of ids) {
    const mapped = idMap.get(id)
    const nodeReference = id.startsWith('image:') || id.startsWith('text:')
    const entityReference = id.startsWith('set:') || id.startsWith('character:') || id.startsWith('prop:')
    const nextId = mapped ?? (nodeReference ? (existingNodeIds.has(id) ? id : null) : (entityReference ? id : null))
    if (nextId === null || seen.has(nextId)) continue
    seen.add(nextId)
    result.push(nextId)
  }
  return result
}

function remapEditor(
  editor: ProductionImageEditorDocument | undefined,
  idMap: ReadonlyMap<string, string>,
  existingNodeIds: ReadonlySet<string>,
): ProductionImageEditorDocument | undefined {
  if (!editor?.sourceNodeId) return editor
  const sourceReference = `image:${editor.sourceNodeId}`
  const mapped = idMap.get(sourceReference)
  if (mapped) return { ...editor, sourceNodeId: mapped.slice('image:'.length) }
  if (existingNodeIds.has(sourceReference)) return editor
  const { sourceNodeId: _sourceNodeId, ...rest } = editor
  return rest
}

export function pasteProductionNodeClipboard(
  roll: ProductionRoll,
  clipboard: ProductionNodeClipboard,
  anchor: CanvasPoint,
): ProductionNodePasteResult | null {
  if (clipboard.items.length === 0) return null

  const idMap = new Map<string, string>()
  const created = clipboard.items.map((item) => {
    const prefix =
      item.kind === 'image'
        ? 'pimage'
        : item.kind === 'text'
          ? 'ptext'
          : item.kind === 'video'
            ? 'pvideo'
            : item.kind === 'label'
              ? 'plabel'
              : 'pfield'
    const id = createId(prefix)
    const sourceNodeId = `${item.kind}:${item.node.id}`
    const nodeId = `${item.kind}:${id}`
    idMap.set(sourceNodeId, nodeId)
    return { item, id, nodeId }
  })

  const existingNodeIds = new Set([
    ...(roll.imageNodes ?? []).map((node) => `image:${node.id}`),
    ...(roll.textNodes ?? []).map((node) => `text:${node.id}`),
    ...(roll.videoNodes ?? []).map((node) => `video:${node.id}`),
    ...(roll.labelNodes ?? []).map((node) => `label:${node.id}`),
    ...(roll.fieldNodes ?? []).map((node) => `field:${node.id}`),
  ])
  const nodePositions = { ...(roll.nodePositions ?? {}) }
  const imageNodes = [...(roll.imageNodes ?? [])]
  const textNodes = [...(roll.textNodes ?? [])]
  const videoNodes = [...(roll.videoNodes ?? [])]
  const labelNodes = [...(roll.labelNodes ?? [])]
  const fieldNodes = [...(roll.fieldNodes ?? [])]
  const nodeIds: string[] = []
  const now = Date.now()

  created.forEach(({ item, id, nodeId }, index) => {
    const position = {
      x: anchor.x + (item.position.x - clipboard.origin.x),
      y: anchor.y + (item.position.y - clipboard.origin.y),
    }
    nodePositions[nodeId] = position
    nodeIds.push(nodeId)
    const createdAt = now + index
    if (item.kind === 'image') {
      const {
        id: _id,
        referenceNodeIds,
        editor,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        operationId: _operationId,
        ...rest
      } = item.node
      const nextReferenceNodeIds = referenceIds(referenceNodeIds, idMap, existingNodeIds)
      const nextEditor = remapEditor(editor, idMap, existingNodeIds)
      imageNodes.push({
        ...rest,
        id: id as ProductionImageNodeId,
        ...(nextReferenceNodeIds !== undefined ? { referenceNodeIds: nextReferenceNodeIds } : {}),
        ...(nextEditor !== undefined ? { editor: nextEditor } : {}),
        operationId: createId('pimageop'),
        createdAt,
        updatedAt: createdAt,
      })
      return
    }
    if (item.kind === 'text') {
      const {
        id: _id,
        referenceNodeIds,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        ...rest
      } = item.node
      const nextReferenceNodeIds = referenceIds(referenceNodeIds, idMap, existingNodeIds)
      textNodes.push({
        ...rest,
        id: id as ProductionTextNodeId,
        ...(nextReferenceNodeIds !== undefined ? { referenceNodeIds: nextReferenceNodeIds } : {}),
        createdAt,
        updatedAt: createdAt,
      })
      return
    }
    if (item.kind === 'video') {
      const { id: _id, createdAt: _createdAt, ...rest } = item.node
      videoNodes.push({
        ...rest,
        id,
        createdAt,
      })
      return
    }
    if (item.kind === 'label') {
      const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = item.node
      labelNodes.push({
        ...rest,
        id: id as ProductionLabelNode['id'],
        createdAt,
        updatedAt: createdAt,
      })
      return
    }
    const {
      id: _id,
      nodeIds: sourceNodeIds,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...rest
    } = item.node
    const nextNodeIds = (sourceNodeIds ?? [])
      .map((sourceId) => idMap.get(sourceId))
      .filter((sourceId): sourceId is string => sourceId !== undefined)
    fieldNodes.push({
      ...rest,
      id: id as ProductionFieldNode['id'],
      ...(nextNodeIds.length > 0 ? { nodeIds: nextNodeIds } : {}),
      createdAt,
      updatedAt: createdAt,
    })
  })

  return {
    roll: {
      ...roll,
      ...(imageNodes.length > 0 ? { imageNodes } : {}),
      ...(textNodes.length > 0 ? { textNodes } : {}),
      ...(videoNodes.length > 0 ? { videoNodes } : {}),
      ...(labelNodes.length > 0 ? { labelNodes } : {}),
      ...(fieldNodes.length > 0 ? { fieldNodes } : {}),
      nodePositions,
    },
    nodeIds,
  }
}

export function duplicateProductionNodeClipboard(
  roll: ProductionRoll,
  nodes: readonly { id: string; position: CanvasPoint }[],
  offset = 32,
  absolutePositions?: Readonly<Record<string, CanvasPoint>>,
): ProductionNodePasteResult | null {
  const clipboard = createProductionNodeClipboard(roll, nodes, absolutePositions)
  if (!clipboard) return null
  return pasteProductionNodeClipboard(roll, clipboard, {
    x: clipboard.origin.x + offset,
    y: clipboard.origin.y + offset,
  })
}
