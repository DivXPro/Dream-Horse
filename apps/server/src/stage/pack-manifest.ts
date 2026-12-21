import { z } from 'zod'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

const identifier = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80)
const version = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
const localizedName = z.object({
  en: z.string().trim().min(1).max(255),
  'zh-CN': z.string().trim().min(1).max(255).optional(),
}).strict()
const categorySchema = z.object({
  id: identifier,
  name: z.string().trim().min(1).max(120),
  nameI18n: localizedName.optional(),
  asset: z.string().regex(/^[a-z0-9][a-z0-9.-]*\.json\.gz$/).max(120),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().positive().max(100 * 1024 * 1024),
  count: z.number().int().positive().max(10000),
}).strict()

const packSchema = z.object({
  id: identifier,
  version,
  name: z.string().trim().min(1).max(120),
  nameI18n: localizedName.optional(),
  kind: z.enum(['animation', 'pose', 'model']),
  categories: z.array(categorySchema).min(1).max(1000),
}).strict().superRefine((pack, context) => {
  const ids = new Set<string>()
  const assets = new Set<string>()
  for (const category of pack.categories) {
    if (ids.has(category.id) || assets.has(category.asset)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Duplicate category or asset' })
    }
    ids.add(category.id)
    assets.add(category.asset)
  }
})

const catalogSchema = z.object({
  schemaVersion: z.literal(1),
  packs: z.array(packSchema).max(1000),
}).strict().superRefine((catalog, context) => {
  const versions = new Set<string>()
  for (const pack of catalog.packs) {
    const key = `${pack.id}@${pack.version}`
    if (versions.has(key)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Duplicate pack version' })
    }
    versions.add(key)
  }
})

export type StagePackCatalog = z.infer<typeof catalogSchema>

export function parseStagePackCatalog(value: unknown): StagePackCatalog {
  return catalogSchema.parse(value)
}

export const stagePackPreviewsSchema = z.object({
  schemaVersion: z.literal(1),
  packs: z.array(z.object({
    id: identifier,
    version,
    images: z.array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:png|jpg|jpeg|webp)$/i).max(120)).max(8),
  }).strict()).max(1000),
}).strict()

const vector = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])
const rotation = z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()])
const entryBase = {
  id: identifier,
  name: z.string().trim().min(1).max(255),
  nameI18n: localizedName.optional(),
  rig: z.string().min(1).max(255),
}
const poseSchema = z.object({
  ...entryBase,
  kind: z.literal('pose'),
  coordinateSystem: z.discriminatedUnion('space', [
    z.object({ version: z.literal(1), space: z.literal('legacy-y-bot') }).strict(),
    z.object({ version: z.literal(1), space: z.literal('skeleton'), bones: z.record(
      z.string().min(1).max(255), z.object({
        parent: z.string().min(1).max(255).nullable(), rotation, position: vector, parentRotation: rotation,
      }).strict(),
    ) }).strict(),
  ]).optional(),
  bones: z.record(z.string().min(1).max(255), z.object({
    rotation: rotation.optional(),
    position: vector.optional(),
  }).strict()),
  thumbnail: z.string().optional(),
}).strict()
const animationSchema = z.object({
  ...entryBase,
  kind: z.literal('animation'),
  file: z.string().min(1),
  duration: z.number().finite().nonnegative(),
  thumbnail: z.string().optional(),
}).strict()
const modelSchema = z.object({
  ...entryBase,
  kind: z.literal('model'),
  file: z.string().regex(/\.glb$/i),
  boneCount: z.number().int().nonnegative(),
  vertexCount: z.number().int().nonnegative(),
  contentHash: z.string().regex(/^[a-f0-9]{16}$/).optional(),
  thumbnail: z.string().optional(),
}).strict()
const poseFileSchema = poseSchema.omit({ bones: true }).extend({
  file: z.string().regex(/\.glb$/i),
}).strict()
const categoryPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  entries: z.array(z.union([poseSchema, poseFileSchema, animationSchema, modelSchema])).min(1).max(10000),
  files: z.record(z.string(), z.string()),
}).strict()

const skeletonNodeSchema = z.object({
  name: z.string().min(1).max(255),
  children: z.array(z.number().int().nonnegative()).optional(),
  translation: vector.optional(),
  rotation: rotation.optional(),
  extras: z.object({
    poseChannels: z.array(z.enum(['rotation', 'translation'])).max(2),
  }).strict().optional(),
}).strict()
const skeletonDocumentSchema = z.object({
  asset: z.object({ version: z.literal('2.0') }),
  scene: z.literal(0),
  scenes: z.tuple([z.object({ nodes: z.array(z.number().int().nonnegative()).min(1) })]),
  nodes: z.array(skeletonNodeSchema).min(1).max(1024),
}).strict()

function skeletonBones(bytes: Buffer) {
  if (
    bytes.length < 20 ||
    bytes.toString('ascii', 0, 4) !== 'glTF' ||
    bytes.readUInt32LE(4) !== 2 ||
    bytes.readUInt32LE(8) !== bytes.length ||
    bytes.readUInt32LE(12) !== bytes.length - 20 ||
    bytes.length % 4 !== 0 ||
    bytes.toString('ascii', 16, 20) !== 'JSON'
  )
    throw new Error('Invalid static pose GLB')
  const { nodes, scenes } = skeletonDocumentSchema.parse(JSON.parse(bytes.toString('utf8', 20)))
  const bones: Array<[string, z.infer<typeof poseSchema>['bones'][string]]> = []
  const names = new Set<string>()
  const visited = new Set<number>()
  const stack = [...scenes[0].nodes]
  while (stack.length) {
    const index = stack.pop()!
    const node = nodes[index]
    if (!node || visited.has(index) || names.has(node.name))
      throw new Error('Invalid pose GLB hierarchy or duplicate bone')
    visited.add(index)
    names.add(node.name)
    for (const child of node.children ?? []) stack.push(child)
    const channels = node.extras?.poseChannels
    const rotation = channels?.includes('rotation') ? node.rotation : undefined
    const position = channels?.includes('translation') ? node.translation : undefined
    if (channels?.some((channel) => node[channel] === undefined))
      throw new Error('Pose GLB channel is missing its transform')
    if (rotation || position) bones.push([node.name, { ...(rotation && { rotation }), ...(position && { position }) }])
  }
  if (visited.size !== nodes.length || !bones.length)
    throw new Error('Pose GLB must have a connected scene with authored transforms')
  return Object.fromEntries(bones)
}

export function unpackStagePackCategory(
  bytes: Buffer,
  metadata: z.infer<typeof categorySchema>,
  kind: StagePackCatalog['packs'][number]['kind'],
) {
  if (bytes.length !== metadata.size || createHash('sha256').update(bytes).digest('hex') !== metadata.sha256) {
    throw new Error('Stage pack category integrity check failed')
  }
  const decoded = gunzipSync(bytes, { maxOutputLength: 200 * 1024 * 1024 })
  const payload = categoryPayloadSchema.parse(JSON.parse(decoded.toString('utf8')))
  if (payload.entries.length !== metadata.count || payload.entries.some((entry) => entry.kind !== kind)) {
    throw new Error('Stage pack category contents do not match catalog')
  }
  const ids = new Set<string>()
  const referencedFiles = new Set<string>()
  for (const entry of payload.entries) {
    if (ids.has(entry.id)) throw new Error('Duplicate stage pack entry')
    ids.add(entry.id)
    if (entry.kind === 'animation' && !entry.file.toLowerCase().endsWith('.glb')) {
      throw new Error('Animation files must be GLB')
    }
    if (entry.thumbnail && !/\.(png|jpe?g|webp)$/i.test(entry.thumbnail)) {
      throw new Error('Unsupported stage pack thumbnail')
    }
    const references = [entry.thumbnail, ...('file' in entry ? [entry.file] : [])]
    for (const reference of references) {
      if (reference && !Object.hasOwn(payload.files, reference)) throw new Error('Missing stage pack file')
      if (reference) referencedFiles.add(reference)
    }
  }
  for (const [path, content] of Object.entries(payload.files)) {
    if (!referencedFiles.has(path)) throw new Error('Unreferenced stage pack file')
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(path) || path.split('/').includes('..')) {
      throw new Error('Invalid stage pack file path')
    }
    // Avoid a repeating capture group over multi-megabyte model payloads.
    if (!content || Buffer.from(content, 'base64').toString('base64') !== content) {
      throw new Error('Invalid stage pack file encoding')
    }
  }
  const poseFiles = new Set<string>()
  const entries = payload.entries.map((entry) => {
    if (entry.kind === 'model') {
      const glb = Buffer.from(payload.files[entry.file]!, 'base64')
      if (glb.length < 20 || glb.toString('ascii', 0, 4) !== 'glTF' || glb.readUInt32LE(4) !== 2
        || glb.readUInt32LE(8) !== glb.length || glb.toString('ascii', 16, 20) !== 'JSON'
        || glb.readUInt32LE(12) > glb.length - 20) throw new Error('Invalid model GLB')
      const document = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
      if (!Array.isArray(document.meshes) || !document.meshes.length
        || [...(document.buffers ?? []), ...(document.images ?? [])].some(({ uri }) => uri && !uri.startsWith('data:'))) {
        throw new Error('Model GLB must contain a mesh and embedded resources')
      }
    }
    if (entry.kind !== 'pose' || !('file' in entry)) return entry
    const { file, ...pose } = entry
    poseFiles.add(file)
    return { ...pose, bones: skeletonBones(Buffer.from(payload.files[file]!, 'base64')) }
  })
  const files = Object.fromEntries(Object.entries(payload.files).filter(([path]) => !poseFiles.has(path)))
  return { ...payload, entries, files }
}
