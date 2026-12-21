import { createHash } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { imageSize } from 'image-size'
import type { Db } from '../db/index.js'
import { assets } from '../db/schema.js'
import { storeAsset } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import { VideoGenError } from './errors.js'
import { canonicalJson } from './subjects.js'

const LAYOUT_VERSION = 1
const CANVAS_WIDTH = 1536
const CELL_HEIGHT = 1240
const GAP = 24
const OUTPUT_MIME = 'image/jpeg'

type SourceRole = 'avatar' | 'frontal' | 'reference' | 'three_view'

export type CharacterLookCompositeSource = {
  assetId: string
  role: SourceRole
}

export class UnavailableCharacterLookSourceError extends VideoGenError {
  constructor(readonly assetId: string, reason: 'not found' | 'file missing' | 'is unreadable') {
    super('INVALID_REQUEST', `composite source asset ${reason}: ${assetId}`)
  }
}

async function readCharacterLookSource(
  deps: { db: Db; storage: ObjectStorage },
  dramaId: string,
  assetId: string,
): Promise<Buffer> {
  const [row] = await deps.db.select({ id: assets.id }).from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.dramaId, dramaId)))
  if (!row) throw new UnavailableCharacterLookSourceError(assetId, 'not found')
  const buffer = await deps.storage.get(assetId)
  if (!buffer) throw new UnavailableCharacterLookSourceError(assetId, 'file missing')
  return buffer
}

function characterLookSourceSize(assetId: string, buffer: Buffer) {
  try {
    return imageSize(buffer)
  } catch {
    throw new UnavailableCharacterLookSourceError(assetId, 'is unreadable')
  }
}

async function decodeCharacterLookSource(assetId: string, buffer: Buffer) {
  const image = await loadImage(buffer).catch(() => null)
  if (!image?.width || !image.height) throw new UnavailableCharacterLookSourceError(assetId, 'is unreadable')
  return image
}

export async function validateCharacterLookSource(
  deps: { db: Db; storage: ObjectStorage },
  dramaId: string,
  assetId: string,
): Promise<void> {
  const buffer = await readCharacterLookSource(deps, dramaId, assetId)
  characterLookSourceSize(assetId, buffer)
  await decodeCharacterLookSource(assetId, buffer)
}

export function characterLookCompositeLayout(
  sizes: { width: number; height: number }[],
): { canvas: { width: number; height: number }; cells: { x: number; y: number; width: number; height: number }[] } {
  const columns = sizes.length === 2 && sizes.every((size) => size.width <= size.height) ? 2 : 1
  const rows = Math.ceil(sizes.length / columns)
  const cellWidth = (CANVAS_WIDTH - GAP * (columns + 1)) / columns
  return {
    canvas: { width: CANVAS_WIDTH, height: GAP + rows * (CELL_HEIGHT + GAP) },
    cells: sizes.map((size, index) => {
      const column = index % columns
      const row = Math.floor(index / columns)
      const scale = Math.min(1, cellWidth / size.width, CELL_HEIGHT / size.height)
      const width = Math.round(size.width * scale)
      const height = Math.round(size.height * scale)
      return {
        x: Math.round(GAP + column * (cellWidth + GAP) + (cellWidth - width) / 2),
        y: Math.round(GAP + row * (CELL_HEIGHT + GAP) + (CELL_HEIGHT - height) / 2),
        width,
        height,
      }
    }),
  }
}

export async function compositeCharacterLookReference(
  deps: { db: Db; storage: ObjectStorage },
  input: {
    dramaId: string
    characterId: string
    lookId: string | null
    sources: CharacterLookCompositeSource[]
  },
): Promise<{ assetId: string; buffer: Buffer; cached: boolean }> {
  if (input.sources.length < 2) {
    throw new VideoGenError('INVALID_REQUEST', 'a character look composite requires at least two source images')
  }
  const sources = []
  for (const source of input.sources) {
    const buffer = await readCharacterLookSource(deps, input.dramaId, source.assetId)
    sources.push({ ...source, buffer, sha256: createHash('sha256').update(buffer).digest('hex') })
  }
  const revision = createHash('sha256').update(canonicalJson({
    layoutVersion: LAYOUT_VERSION,
    outputMime: OUTPUT_MIME,
    characterId: input.characterId,
    lookId: input.lookId,
    sources: sources.map(({ assetId, role, sha256 }) => ({ assetId, role, sha256 })),
  })).digest('hex')
  const assetId = `asset_look_${revision.slice(0, 40)}`
  const existing = (
    await deps.db
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.id, assetId), eq(assets.dramaId, input.dramaId)))
  )[0]
  if (existing) {
    const buffer = await deps.storage.get(assetId)
    if (buffer) return { assetId, buffer, cached: true }
  }

  const layout = characterLookCompositeLayout(sources.map(({ assetId, buffer }) => characterLookSourceSize(assetId, buffer)))
  const canvas = createCanvas(layout.canvas.width, layout.canvas.height)
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  for (const [index, source] of sources.entries()) {
    const image = await decodeCharacterLookSource(source.assetId, source.buffer)
    const cell = layout.cells[index]!
    context.drawImage(image, cell.x, cell.y, cell.width, cell.height)
  }
  const buffer = canvas.toBuffer(OUTPUT_MIME, 92)
  await storeAsset(deps, {
    dramaId: input.dramaId,
    type: 'character_look_composite',
    buffer,
    mimeType: OUTPUT_MIME,
    assetId,
  })
  return { assetId, buffer, cached: false }
}

export type StoryboardAssetIds = (string | null | string[])[]

export function storyboardSourceIds(assetIds: StoryboardAssetIds | undefined): Set<string> {
  return new Set(assetIds?.flatMap((slot) => slot ?? []))
}

export function storyboardPanelLabel(shotNumber: number, frameNumber?: number): string {
  const shot = String(shotNumber).padStart(2, '0')
  return frameNumber === undefined ? shot : `${shot}.${frameNumber}`
}

export async function renderStoryboardReference(
  deps: { db: Db; storage: ObjectStorage },
  dramaId: string,
  assetIds: StoryboardAssetIds,
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const panels = assetIds.flatMap((slot, index) => {
    if (slot === null) return []
    const shotNumber = index + 1
    if (typeof slot === 'string') {
      return [{ assetId: slot, label: storyboardPanelLabel(shotNumber), errorLabel: String(shotNumber) }]
    }
    return slot.map((assetId, frameIndex) => {
      const label = storyboardPanelLabel(shotNumber, frameIndex + 1)
      return { assetId, label, errorLabel: label }
    })
  })
  const rows = await deps.db.select({ id: assets.id, mimeType: assets.mimeType }).from(assets)
    .where(and(eq(assets.dramaId, dramaId), inArray(assets.id, [...storyboardSourceIds(assetIds)])))
  const imageIds = new Set(rows.filter((row) => row.mimeType.startsWith('image/')).map((row) => row.id))
  const squareGridColumns = Math.ceil(Math.sqrt(panels.length))
  const columns = assetIds.some(Array.isArray) ? squareGridColumns : Math.min(4, squareGridColumns)
  const width = 1920
  const panelWidth = Math.floor((width - (columns + 1) * GAP) / columns)
  const panelHeight = Math.round(panelWidth * 9 / 16)
  const labelHeight = 36
  const rowHeight = panelHeight + labelHeight + GAP
  const gridHeight = GAP + Math.ceil(panels.length / columns) * rowHeight
  const canvas = createCanvas(width, Math.max(width / 2, gridHeight))
  const offsetY = Math.floor((canvas.height - gridHeight) / 2)
  const context = canvas.getContext('2d')
  context.fillStyle = '#171717'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.font = '24px sans-serif'
  context.textBaseline = 'middle'
  for (const [index, panel] of panels.entries()) {
    const source = imageIds.has(panel.assetId) ? await deps.storage.get(panel.assetId) : null
    const image = source?.length ? await loadImage(source).catch(() => null) : null
    if (!image || !image.width || !image.height) {
      throw new VideoGenError('INVALID_REQUEST', `The image for shot ${panel.errorLabel} is missing or unreadable`)
    }
    const x = GAP + (index % columns) * (panelWidth + GAP)
    const y = offsetY + GAP + Math.floor(index / columns) * rowHeight
    const scale = Math.min(panelWidth / image.width, panelHeight / image.height)
    const imageWidth = image.width * scale
    const imageHeight = image.height * scale
    context.fillStyle = '#dedede'
    context.fillText(panel.label, x, y + labelHeight / 2)
    context.drawImage(
      image,
      x + (panelWidth - imageWidth) / 2,
      y + labelHeight + (panelHeight - imageHeight) / 2,
      imageWidth,
      imageHeight,
    )
  }
  return { buffer: canvas.toBuffer(OUTPUT_MIME, 85), width: canvas.width, height: canvas.height }
}
