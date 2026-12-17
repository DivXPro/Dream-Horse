import { createId, type CanvasCard, type DramaSession, type ProductionImageNode } from '@dreamloom/script-core'
import { UiError } from '../i18n/ui-error.js'
import { findCardPosition, type CanvasBox, type CanvasPoint } from '../production/card-placement.js'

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
  if (kind === 'videoGen' || kind === 'imageGen') return { width: 360, height: 448 }
  if (kind === 'stage') return { width: 432, height: 280 }
  return { width: 320, height: kind === 'audio' ? 136 : 275 }
}

export function placeCard(cards: Cards, kind: CardKind, preferred: CanvasPoint, viewport: CanvasBox) {
  const occupied = Object.values(cards).map((card) => ({ ...card.position, ...cardSize(card.kind) }))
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
  session.addCanvasCard({ id: createId('card'), kind, name, assetId, position, inputs: [stage.id] })
}

export function canConnect(cards: Cards, source: string, target: string) {
  const from = cards[source]
  const to = cards[target]
  if (!from || !to || source === target || to.inputs.includes(source) || from.kind === 'stage') return false
  const output = outputKind(from.kind)
  if (to.kind === 'imageEdit') {
    if (output !== 'image' || to.inputs.length || to.assetId) return false
  } else if (to.kind === 'imageGen') {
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

export function editorImage(card: CanvasCard, cards: Cards): ProductionImageNode {
  return {
    id: card.id as ProductionImageNode['id'],
    kind: card.kind === 'imageEdit' ? 'composite' : 'upload',
    name: card.name, prompt: card.text ?? '', createdAt: 0, updatedAt: 0,
    imageAssetId: cardAsset(card, cards), editor: card.editor,
  }
}
