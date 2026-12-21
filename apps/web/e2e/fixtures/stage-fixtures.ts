import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createDb } from '../../../server/src/db/index.js'
import { registerDrama } from '../../../server/src/tenancy.js'

export type StageFixtures = {
  glb: string
  gltf: string[]
}

function triangleGltf(bufferUri?: string, triangleWidth = 1) {
  return {
    asset: { version: '2.0', generator: 'DreamHorse Stage E2E' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Triangle', mesh: 0 }],
    meshes: [{
      name: 'TriangleMesh',
      primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }],
    }],
    materials: [{
      name: 'TriangleMaterial',
      pbrMetallicRoughness: {
        baseColorFactor: [0.2, 0.6, 0.9, 1],
        ...(bufferUri ? { baseColorTexture: { index: 0 } } : {}),
        metallicFactor: 0,
        roughnessFactor: 0.8,
      },
    }],
    ...(bufferUri ? {
      images: [{ uri: 'stage-gltf.png' }],
      textures: [{ source: 0 }],
    } : {}),
    buffers: [{ ...(bufferUri ? { uri: bufferUri } : {}), byteLength: 42 }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 36, byteLength: 6, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [triangleWidth, 1, 0],
      },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
  }
}

function triangleBinary(triangleWidth = 1): Buffer {
  const buffer = Buffer.alloc(44)
  const positions = new Float32Array([0, 0, 0, triangleWidth, 0, 0, 0, 1, 0])
  Buffer.from(positions.buffer).copy(buffer, 0)
  buffer.writeUInt16LE(0, 36)
  buffer.writeUInt16LE(1, 38)
  buffer.writeUInt16LE(2, 40)
  return buffer
}

function glb(triangleWidth = 1): Buffer {
  const json = Buffer.from(JSON.stringify(triangleGltf(undefined, triangleWidth)))
  const jsonChunk = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20)
  json.copy(jsonChunk)
  const binary = triangleBinary(triangleWidth)
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binary.length, 8)
  const jsonHeader = Buffer.alloc(8)
  jsonHeader.writeUInt32LE(jsonChunk.length, 0)
  jsonHeader.writeUInt32LE(0x4e4f534a, 4)
  const binaryHeader = Buffer.alloc(8)
  binaryHeader.writeUInt32LE(binary.length, 0)
  binaryHeader.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([header, jsonHeader, jsonChunk, binaryHeader, binary])
}

export async function writeStageFixtures(directory: string, triangleWidth = 1): Promise<StageFixtures> {
  await mkdir(directory, { recursive: true })
  const glbPath = path.join(directory, 'stage-glb.glb')
  const gltfPath = path.join(directory, 'stage-gltf.gltf')
  const binPath = path.join(directory, 'stage-gltf.bin')
  const pngPath = path.join(directory, 'stage-gltf.png')
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )
  await Promise.all([
    writeFile(glbPath, glb(triangleWidth)),
    writeFile(gltfPath, JSON.stringify(triangleGltf('stage-gltf.bin', triangleWidth))),
    writeFile(binPath, triangleBinary(triangleWidth).subarray(0, 42)),
    writeFile(pngPath, png),
  ])
  return { glb: glbPath, gltf: [gltfPath, binPath, pngPath] }
}

export async function registerStageSourceDrama(): Promise<void> {
  const dataDir = process.env.DREAMLOOM_E2E_DATA_DIR
  if (!dataDir) throw new Error('Missing DREAMLOOM_E2E_DATA_DIR from the app E2E configuration')
  const db = createDb(
    path.join(dataDir, 'app.db'),
    new URL('../../../server/drizzle', import.meta.url).pathname,
  )
  try {
    await registerDrama(db, 'dreamloom', '默认剧目')
  } finally {
    db.$client.close()
  }
}
