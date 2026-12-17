import { createId, type CanvasCard, type DramaSession, type ProductionImageNode, type ProductionTextNode } from '@dreamloom/script-core'
import { productionImageVersions, type ProductionImageNodePatch } from '../production/image-nodes.js'
import { UiError } from '../i18n/ui-error.js'
import { findCardPosition, productionCardSizes, type CanvasBox, type CanvasPoint } from '../production/card-placement.js'

export type CardKind = CanvasCard['kind']
export type Cards = Record<string, CanvasCard>
export type MediaKind = 'image' | 'video' | 'audio'

export function outputKind(kind: CardKind) {
  if (kind === 'imageGen' || kind === 'imageEdit') return 'image'
  if (kind === 'videoGen') return 'video'
  return kind
}

export function mediaKind(file: File): MediaKind {
  const kind = file.type.split('/')[0]
  if (kind === 'image' || kind === 'video' || kind === 'audio') return kind
  throw new UiError('production.media.invalidFileType')
}

export const uploadTypes = { image: 'production_image', video: 'production_video', audio: 'reference_audio' } as const

export function cardSize(kind: CardKind) {
  if (kind === 'videoGen') return { width: 360, height: 448 }
  if (kind === 'audio') return { width: 320, height: 136 }
  return productionCardSizes[kind === 'imageGen' || kind === 'imageEdit' ? 'image' : kind]
}

export function placeCard(cards: Cards, kind: CardKind, preferred: CanvasPoint, viewport: CanvasBox) {
  const portSpace = 56
  const occupied = Object.values(cards).map((card) => {
    const size = cardSize(card.kind)
    return { x: card.position.x - portSpace, y: card.position.y, width: size.width + portSpace * 2, height: size.height }
  })
  const size = cardSize(kind)
  const visible = findCardPosition(viewport, size, occupied, preferred)
  if (visible) return visible
  const right = Math.max(preferred.x, ...occupied.map((box) => box.x + box.width + 56))
  return findCardPosition({
    x: preferred.x - 800, y: preferred.y - 600,
    width: right - preferred.x + 800 + size.width, height: 1200 + size.height,
  }, size, occupied, preferred) ?? { x: right, y: preferred.y }
}

export function addStageExport(session: DramaSession, sceneId: string, kind: 'image' | 'video', name: string, assetId: string) {
  const cards = session.getCanvasCards()
  const stage = Object.values(cards).find((card) => card.kind === 'stage' && card.stageId === sceneId)
  if (!stage) throw new UiError('canvas.saveFailed')
  const start = { x: stage.position.x + cardSize('stage').width + 64, y: stage.position.y }
  const position = placeCard(cards, kind, start, { ...start, width: 800, height: 900 })
  session.addCanvasCard({ id: createId('card'), createdAt: Date.now(), kind, name, assetId, position, inputs: [stage.id] })
}

export function canConnect(cards: Cards, source: string, target: string, handle?: string | null) {
  const from = cards[source]
  const to = cards[target]
  if (!from || !to || source === target || to.inputs.includes(source) || from.kind === 'stage') return false
  const output = outputKind(from.kind)
  if (handle && output !== handle) return false
  if (to.kind === 'imageEdit') {
    if (output !== 'image' || to.inputs.length || to.assetId) return false
  } else if (to.kind === 'imageGen' || to.kind === 'text') {
    if (output !== 'text' && output !== 'image') return false
  } else if (to.kind !== 'videoGen') return false
  const pending = new Set([source])
  for (const id of pending) {
    if (id === target) return false
    for (const input of cards[id]?.inputs ?? []) pending.add(input)
  }
  return true
}

export function patchCard(session: DramaSession, id: string, patch: Partial<CanvasCard>) {
  session.updateCanvasCards([{ ...patch, id }], [], 'jobId' in patch || 'error' in patch ? 'sys:canvas' : 'local')
}

export function removeCards(session: DramaSession, ids: string[], edges: { source: string; target: string }[]) {
  const changes: Pick<CanvasCard, 'id' | 'inputs'>[] = []
  for (const card of Object.values(session.getCanvasCards())) {
    if (ids.includes(card.id)) continue
    const inputs = card.inputs.filter((id) => !ids.includes(id) &&
      !edges.some((edge) => edge.source === id && edge.target === card.id))
    if (inputs.length !== card.inputs.length) changes.push({ id: card.id, inputs })
  }
  if (changes.length || ids.length) session.updateCanvasCards(changes, ids, 'local')
}

export function cardAsset(card: CanvasCard, cards: Cards): string | undefined {
  const visited = new Set<string>()
  let current: CanvasCard | undefined = card
  while (current && !current.assetId && current.kind === 'imageEdit' && !visited.has(current.id)) {
    visited.add(current.id)
    current = cards[current.inputs[0] ?? '']
  }
  return current?.assetId
}

function references(card: CanvasCard, cards: Cards) {
  return card.inputs.flatMap((id) => {
    const source = cards[id]
    if (!source || source.kind === 'stage') return []
    return [`${outputKind(source.kind)}:${id}`]
  })
}

export function textNode(card: CanvasCard, cards: Cards): ProductionTextNode {
  return {
    id: card.id as ProductionTextNode['id'], text: card.text ?? '', format: card.format, name: card.name,
    referenceNodeIds: references(card, cards), createdAt: card.createdAt ?? 0, updatedAt: 0,
  }
}

const imageRatios = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const

export function editorImage(card: CanvasCard, cards: Cards): ProductionImageNode {
  return {
    id: card.id as ProductionImageNode['id'],
    kind: card.kind === 'imageEdit' ? 'composite' : card.kind === 'imageGen' ? 'generate' : 'upload',
    name: card.name, prompt: card.text ?? '', createdAt: card.createdAt ?? 0, updatedAt: 0,
    modelSelection: card.imageModel, aspectRatio: imageRatios.find((ratio) => ratio === card.aspectRatio),
    operationId: card.operationId, imageVersionAssetIds: card.imageVersionAssetIds,
    referenceAssetIds: card.referenceAssetIds, referenceNodeIds: references(card, cards),
    sourceStageId: cards[card.inputs[0] ?? '']?.stageId,
    imageAssetId: cardAsset(card, cards), editor: card.editor,
  }
}

export function canvasNodes(cards: Cards): { images: ProductionImageNode[]; texts: ProductionTextNode[] } {
  const ordered = Object.values(cards).sort((left, right) =>
    (left.createdAt ?? 0) - (right.createdAt ?? 0) || left.id.localeCompare(right.id))
  return {
    images: ordered.filter((card) => outputKind(card.kind) === 'image').map((card) => editorImage(card, cards)),
    texts: ordered.filter((card) => card.kind === 'text').map((card) => textNode(card, cards)),
  }
}

export function imageAssetPatch(card: CanvasCard, assetId: string) {
  return { assetId, imageVersionAssetIds: [...new Set([...productionImageVersions(editorImage(card, {})), assetId])] }
}

export function patchImage(session: DramaSession, id: string, patch: ProductionImageNodePatch, expected?: string, beginOperation?: boolean): ProductionImageNode | undefined {
  const cards = session.getCanvasCards()
  const card = cards[id]
  if (!card || (expected !== undefined && card.operationId !== expected)) return
  const changes: Partial<CanvasCard> = {}
  if (beginOperation || patch.imageAssetId) changes.operationId = createId('pimageop')
  if ('name' in patch) changes.name = patch.name
  if ('prompt' in patch) changes.text = patch.prompt
  if ('modelSelection' in patch) changes.imageModel = patch.modelSelection
  if ('aspectRatio' in patch) changes.aspectRatio = patch.aspectRatio
  if ('referenceAssetIds' in patch) changes.referenceAssetIds = patch.referenceAssetIds
  if (patch.referenceNodeIds) changes.inputs = patch.referenceNodeIds.map((ref) => ref.slice(ref.indexOf(':') + 1))
  if (patch.imageAssetId) Object.assign(changes, imageAssetPatch(card, patch.imageAssetId))
  patchCard(session, id, changes)
  return editorImage({ ...card, ...changes }, cards)
}
