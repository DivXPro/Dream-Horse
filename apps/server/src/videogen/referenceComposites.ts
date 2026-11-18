import { createHash } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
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
    const row = (
      await deps.db
        .select({ id: assets.id })
        .from(assets)
        .where(and(eq(assets.id, source.assetId), eq(assets.dramaId, input.dramaId)))
    )[0]
    if (!row) throw new VideoGenError('INVALID_REQUEST', `composite source asset not found: ${source.assetId}`)
    const buffer = await deps.storage.get(source.assetId)
    if (!buffer) throw new VideoGenError('INVALID_REQUEST', `composite source asset file missing: ${source.assetId}`)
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

  const layout = characterLookCompositeLayout(sources.map((source) => {
    const size = imageSize(source.buffer)
    return { width: size.width, height: size.height }
  }))
  const canvas = createCanvas(layout.canvas.width, layout.canvas.height)
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  for (const [index, source] of sources.entries()) {
    const image = await loadImage(source.buffer)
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
