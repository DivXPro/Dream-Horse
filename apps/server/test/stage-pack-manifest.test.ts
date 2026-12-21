import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import { parseStagePackCatalog, stagePackPreviewsSchema, unpackStagePackCategory } from '../src/stage/pack-manifest.js'

const pack = {
  id: 'mixamo',
  version: '1.0.0',
  name: 'Mixamo 动作',
  kind: 'animation',
  categories: [{
    id: 'walk',
    name: '走路',
    asset: 'walk.json.gz',
    sha256: 'a'.repeat(64),
    size: 1024,
    count: 3,
  }],
}

describe('stage pack catalog', () => {
  test('accepts versioned packs with independently downloadable categories', () => {
    expect(parseStagePackCatalog({ schemaVersion: 1, packs: [pack] })).toEqual({
      schemaVersion: 1,
      packs: [pack],
    })
  })

  test('accepts release preview images and rejects paths or unsupported files', () => {
    const previews = { schemaVersion: 1, packs: [{ id: pack.id, version: pack.version, images: ['preview.webp'] }] }
    expect(stagePackPreviewsSchema.parse(previews)).toEqual(previews)
    for (const preview of ['../preview.png', 'preview.svg', 'https://example.com/a.png']) {
      expect(() => stagePackPreviewsSchema.parse({ schemaVersion: 1, packs: [{ ...previews.packs[0], images: [preview] }] })).toThrow()
    }
  })

  test('rejects duplicate categories and asset paths', () => {
    const category = pack.categories[0]!
    expect(() => parseStagePackCatalog({
      schemaVersion: 1,
      packs: [{ ...pack, categories: [category, category] }],
    })).toThrow()
    expect(() => parseStagePackCatalog({
      schemaVersion: 1,
      packs: [{ ...pack, categories: [{ ...category, asset: '../walk.json.gz' }] }],
    })).toThrow()
  })

  test('rejects duplicate pack versions and invalid digests', () => {
    expect(() => parseStagePackCatalog({ schemaVersion: 1, packs: [pack, pack] })).toThrow()
    expect(() => parseStagePackCatalog({
      schemaVersion: 1,
      packs: [{ ...pack, categories: [{ ...pack.categories[0], sha256: 'abc' }] }],
    })).toThrow()
  })
})

describe('stage pack category', () => {
  const payload = {
    schemaVersion: 1,
    entries: [{
      id: 'wave',
      name: 'Wave',
      kind: 'pose',
      rig: 'mixamo-rig',
      bones: { hand: { rotation: [0, 0, 0, 1] } },
    }],
    files: {},
  }
  const bytes = gzipSync(JSON.stringify(payload))
  const metadata = {
    ...pack.categories[0]!,
    size: bytes.length,
    count: 1,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }

  test('verifies and parses pose categories', () => {
    expect(unpackStagePackCategory(bytes, metadata, 'pose')).toEqual(payload)
  })

  test('preserves versioned pose coordinate metadata', () => {
    const coordinateSystem = { version: 1, space: 'legacy-y-bot' }
    const content = gzipSync(JSON.stringify({ ...payload, entries: [{ ...payload.entries[0], coordinateSystem }] }))
    expect(unpackStagePackCategory(content, {
      ...metadata, size: content.length, sha256: createHash('sha256').update(content).digest('hex'),
    }, 'pose').entries[0]).toMatchObject({ coordinateSystem })
  })

  test('installs only authored channels from a static skeleton GLB', () => {
    const document = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [
        { name: 'Hips', translation: [0, 1, 0], children: [1] },
        { name: 'Hand', translation: [0, 0.2, 0], rotation: [0, 0, 0, 1], extras: { poseChannels: ['rotation'] } },
      ],
    }
    const json = Buffer.from(JSON.stringify(document))
    const glb = Buffer.alloc(20 + Math.ceil(json.length / 4) * 4, 0x20)
    glb.write('glTF', 0)
    glb.writeUInt32LE(2, 4)
    glb.writeUInt32LE(glb.length, 8)
    glb.writeUInt32LE(glb.length - 20, 12)
    glb.write('JSON', 16)
    json.copy(glb, 20)
    const { id, kind, name, rig } = payload.entries[0]!
    const entry = { id, kind, name, rig }
    const content = gzipSync(JSON.stringify({
      ...payload,
      entries: [{ ...entry, file: 'hand.pose.glb', coordinateSystem: { version: 1, space: 'legacy-y-bot' } }],
      files: { 'hand.pose.glb': glb.toString('base64') },
    }))
    expect(unpackStagePackCategory(content, {
      ...metadata, size: content.length, sha256: createHash('sha256').update(content).digest('hex'),
    }, 'pose')).toEqual({
      ...payload,
      entries: [{
        ...entry,
        bones: { Hand: { rotation: [0, 0, 0, 1] } },
        coordinateSystem: { version: 1, space: 'legacy-y-bot' },
      }],
    })
  })

  test('accepts a source skeleton with rest transforms', () => {
    const coordinateSystem = { version: 1, space: 'skeleton', bones: {
      hand: { parent: null, rotation: [0, 0, 0, 1], position: [0, 0, 0], parentRotation: [0, 0, 0, 1] },
    } }
    const content = gzipSync(JSON.stringify({ ...payload, entries: [{ ...payload.entries[0], coordinateSystem }] }))
    expect(unpackStagePackCategory(content, {
      ...metadata, size: content.length, sha256: createHash('sha256').update(content).digest('hex'),
    }, 'pose').entries[0]).toMatchObject({ coordinateSystem })
  })

  test('rejects mismatched hashes, counts and kinds', () => {
    expect(() => unpackStagePackCategory(bytes, { ...metadata, sha256: '0'.repeat(64) }, 'pose')).toThrow()
    expect(() => unpackStagePackCategory(bytes, { ...metadata, count: 2 }, 'pose')).toThrow()
    expect(() => unpackStagePackCategory(bytes, metadata, 'animation')).toThrow()
  })

  test('rejects noncanonical file data and missing references', () => {
    const badPayload = { ...payload, entries: [{ ...payload.entries[0], thumbnail: 'a.png' }], files: { 'a.png': 'AB==' } }
    const badBytes = gzipSync(JSON.stringify(badPayload))
    const badMetadata = { ...metadata, size: badBytes.length, sha256: createHash('sha256').update(badBytes).digest('hex') }
    expect(() => unpackStagePackCategory(badBytes, badMetadata, 'pose')).toThrow()
    const missingBytes = gzipSync(JSON.stringify({ ...badPayload, files: {} }))
    expect(() => unpackStagePackCategory(missingBytes, {
      ...metadata, size: missingBytes.length, sha256: createHash('sha256').update(missingBytes).digest('hex'),
    }, 'pose')).toThrow()
  })

  test('rejects a model with an invalid GLB even if the archive checksum matches', () => {
    const content = gzipSync(JSON.stringify({
      schemaVersion: 1,
      entries: [{ id: 'chair', kind: 'model', name: 'Chair', rig: 'static', boneCount: 0, vertexCount: 3, file: 'chair.glb' }],
      files: { 'chair.glb': Buffer.from('not a model').toString('base64') },
    }))
    expect(() => unpackStagePackCategory(content, {
      ...metadata, size: content.length, sha256: createHash('sha256').update(content).digest('hex'),
    }, 'model')).toThrow('Invalid model GLB')
  })

  test('rejects animation entries that reference non-GLB files', () => {
    const content = gzipSync(JSON.stringify({
      schemaVersion: 1,
      entries: [{ id: 'wave', kind: 'animation', name: 'Wave', rig: 'rig', duration: 1, file: 'data.txt' }],
      files: { 'data.txt': Buffer.from('data').toString('base64') },
    }))
    expect(() => unpackStagePackCategory(content, {
      ...metadata, size: content.length, sha256: createHash('sha256').update(content).digest('hex'),
    }, 'animation')).toThrow()
  })
})
