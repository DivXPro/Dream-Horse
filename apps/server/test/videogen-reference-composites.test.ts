import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { closeDb, createDb, type Db } from '../src/db/index.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { assets } from '../src/db/schema.js'
import { storeAsset } from '../src/storage/assets.js'
import { characterLookCompositeLayout, compositeCharacterLookReference } from '../src/videogen/referenceComposites.js'

function solidPng(width: number, height: number, color: string): Buffer {
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  context.fillStyle = color
  context.fillRect(0, 0, width, height)
  return canvas.toBuffer('image/png')
}

function markerPng(width: number, height: number): Buffer {
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  context.fillStyle = '#000000'
  context.fillRect(0, 0, width, height)
  context.fillStyle = '#ffffff'
  context.fillRect(Math.round(width * 0.25), Math.round(height * 0.25), Math.round(width * 0.5), Math.round(height * 0.5))
  return canvas.toBuffer('image/png')
}

describe('character look video reference composites', () => {
  let db: Db
  let dir: string
  let storage: ReturnType<typeof createLocalObjectStorage>

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dreamloom-reference-composites-'))
    db = createDb(join(dir, 'app.db'), new URL('../drizzle', import.meta.url).pathname)
    storage = createLocalObjectStorage(dir)
  })

  afterAll(() => {
    closeDb(db)
    rmSync(dir, { recursive: true, force: true })
  })

  test('fits square and landscape sources without cropping or distortion', () => {
    const layout = characterLookCompositeLayout([{ width: 1024, height: 1024 }, { width: 1536, height: 1024 }])
    expect(layout.canvas).toEqual({ width: 1536, height: 2552 })
    expect(layout.cells[0]).toEqual({ x: 256, y: 132, width: 1024, height: 1024 })
    expect(layout.cells[1]).toEqual({ x: 24, y: 1412, width: 1488, height: 992 })
  })

  test('stacks a square portrait above a landscape three-view without distortion', async () => {
    const avatar = await storeAsset({ db, storage }, {
      dramaId: 'drama_1', type: 'character_avatar', buffer: markerPng(100, 100), mimeType: 'image/png',
    })
    const threeView = await storeAsset({ db, storage }, {
      dramaId: 'drama_1', type: 'character_styling', buffer: markerPng(300, 200), mimeType: 'image/png',
    })
    const result = await compositeCharacterLookReference({ db, storage }, {
      dramaId: 'drama_1', characterId: 'character_1', lookId: 'look_1',
      sources: [
        { assetId: avatar.assetId, role: 'avatar' },
        { assetId: threeView.assetId, role: 'three_view' },
      ],
    })
    const image = await loadImage(result.buffer)
    expect(image.width).toBe(1536)
    expect(image.height).toBe(2552)
    expect(result.buffer.length).toBeGreaterThan(1000)
  })

  test('reuses unchanged bytes and creates a new version when a look image changes', async () => {
    const avatar = await storeAsset({ db, storage }, {
      dramaId: 'drama_1', type: 'character_avatar', buffer: solidPng(100, 100, '#ff0000'), mimeType: 'image/png',
    })
    const firstLook = await storeAsset({ db, storage }, {
      dramaId: 'drama_1', type: 'character_styling', buffer: solidPng(300, 200, '#0000ff'), mimeType: 'image/png',
    })
    const secondLook = await storeAsset({ db, storage }, {
      dramaId: 'drama_1', type: 'character_styling', buffer: solidPng(300, 200, '#00ff00'), mimeType: 'image/png',
    })
    const input = {
      dramaId: 'drama_1', characterId: 'character_1', lookId: 'look_1',
      sources: [{ assetId: avatar.assetId, role: 'avatar' as const }, { assetId: firstLook.assetId, role: 'reference' as const }],
    }
    const first = await compositeCharacterLookReference({ db, storage }, input)
    const cached = await compositeCharacterLookReference({ db, storage }, input)
    expect(cached.assetId).toBe(first.assetId)
    expect(cached.cached).toBe(true)
    const updated = await compositeCharacterLookReference({ db, storage }, {
      ...input, sources: [input.sources[0]!, { assetId: secondLook.assetId, role: 'reference' }],
    })
    expect(updated.assetId).not.toBe(first.assetId)
    expect(updated.cached).toBe(false)
    const otherLook = await compositeCharacterLookReference({ db, storage }, { ...input, lookId: 'look_2' })
    expect(otherLook.assetId).not.toBe(first.assetId)
    const revisions = new Set([first.assetId, updated.assetId, otherLook.assetId])
    const stored = (await db.select().from(assets)).filter((row) => revisions.has(row.id))
    expect(stored).toHaveLength(3)
    expect(stored.every((row) => row.type === 'character_look_composite')).toBe(true)
  })

  test('places two square portraits side by side', async () => {
    const avatar = await storeAsset({ db, storage }, {
      dramaId: 'drama_1', type: 'character_avatar', buffer: solidPng(100, 100, '#ff0000'), mimeType: 'image/png',
    })
    const reference = await storeAsset({ db, storage }, {
      dramaId: 'drama_1', type: 'character_styling', buffer: solidPng(100, 100, '#0000ff'), mimeType: 'image/png',
    })
    const result = await compositeCharacterLookReference({ db, storage }, {
      dramaId: 'drama_1', characterId: 'character_square', lookId: 'look_square',
      sources: [{ assetId: avatar.assetId, role: 'avatar' }, { assetId: reference.assetId, role: 'reference' }],
    })
    const image = await loadImage(result.buffer)
    expect(image.width).toBe(1536)
    expect(image.height).toBe(1288)
  })
})
