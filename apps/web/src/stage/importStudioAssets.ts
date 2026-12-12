import { createId } from '@dreamloom/script-core'
import { planImport, realImportDeps } from '@camera-sdk/assetLibrary/importPipeline'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { bakeMetricScale, cloneBoneTree, stripInvalidTextures } from '@camera-sdk/assetLibrary/exportGLB'
import { measureMixamoCalibration } from '@camera-sdk/assetLibrary/mixamoScale'
import { hashBytes } from '@camera-sdk/assetLibrary/hash'
import type { WritableLibrarySource } from '@dreamerbird/camera-studio'
import type { AssetKind, StudioAsset } from './studioAssets.js'

export async function storeAsset(source: WritableLibrarySource, asset: StudioAsset, glb?: ArrayBuffer) {
  if (!glb || asset.kind === 'pose') return source.putEntry(asset)
  const blobId = await source.putBlob(new Blob([glb], { type: 'model/gltf-binary' }))
  try {
    await source.putEntry({ ...asset, blobId })
  } catch (error) {
    // The server refuses to remove shared or referenced blobs.
    await source.deleteBlob(blobId).catch(() => {})
    throw error
  }
}

export async function importStudioAssets(files: File[], kind: AssetKind, source: WritableLibrarySource) {
  const inputs = files.filter(file => kind === 'pose' ? /\.pose\.json$|\.glb$/i.test(file.name) : /\.(glb|gltf|fbx)$/i.test(file.name))
  const existing = await source.listEntries(kind)
  const deps = realImportDeps(files)
  const plan = await planImport(inputs, { listEntries: async () => existing }, {
    ...deps,
    async load(file) {
      const loaded = await deps.load(file)
      if (kind === 'model') loaded.animations = []
      // Standalone studio clips contain named nodes without a skinned mesh.
      // GLTFLoader only marks skin joints as Bones, so restore the imported rig.
      const rig = loaded.root.getObjectByName('AnimationRig')
      if (kind === 'animation') {
        if (rig) {
          for (const child of rig.children) child.traverse(node => {
            if (node.name) Object.assign(node, { isBone: true })
          })
        } else {
          // The motion tab never exports the model or its textures.
          loaded.root = cloneBoneTree(loaded.root)
        }
      }
      return loaded
    },
    async exportModel(root) {
      stripInvalidTextures(root)
      const mixamo = measureMixamoCalibration(root)
      if (mixamo) root.scale.multiplyScalar(mixamo.scale)
      else bakeMetricScale(root)
      // Keep the editor's unit conversion but avoid a lossy second Draco pass.
      const bytes = await new GLTFExporter().parseAsync(root, { binary: true })
      if (!(bytes instanceof ArrayBuffer)) throw new Error('Invalid model export')
      return bytes
    },
    async exportAnimation(root, clip) {
      const rig = root.getObjectByName('AnimationRig')
      if (!rig) return deps.exportAnimation(root, clip)
      const bytes = await new GLTFExporter().parseAsync(rig, { binary: true, animations: [clip] })
      if (!(bytes instanceof ArrayBuffer)) throw new Error('Invalid motion export')
      return bytes
    },
  }, undefined, {
    glbAsPose: kind === 'pose',
  })
  const hashes = new Set(existing.flatMap(entry => 'contentHash' in entry ? [entry.contentHash] : []))
  const saved = new Set<string>()
  let count = 0
  for (const item of plan.items) {
    if (item.type !== kind) continue
    const common = {
      id: createId('stageasset'), name: item.name, rig: item.rig, createdAt: Date.now(), studioOrigin: 'file' as const,
    }
    if (item.type === 'pose') {
      if (!Object.keys(item.bones).length || Array.isArray(item.bones)) continue
      await storeAsset(source, { ...common, kind: 'pose', bones: item.bones,
        ...(item.coordinateSystem && { coordinateSystem: item.coordinateSystem }) })
    } else {
      if (hashes.has(item.contentHash)) continue
      const binary = { ...common, blobId: '', contentHash: item.contentHash }
      await storeAsset(source, item.type === 'model'
        ? { ...binary, kind: 'model', boneCount: item.boneCount, vertexCount: item.vertexCount }
        : { ...binary, kind: 'animation', duration: item.duration }, item.glb)
      hashes.add(item.contentHash)
    }
    count++
    if (item.sourceFile) saved.add(item.sourceFile)
  }
  return { count, skipped: inputs.filter(file => !saved.has(file.name)).map(file => file.name) }
}

export async function saveMotionCopy(source: WritableLibrarySource, asset: StudioAsset, bytes: ArrayBuffer, speed: number) {
  if (asset.kind !== 'animation' || !Number.isFinite(speed) || speed <= 0) throw new Error('Invalid motion')
  const { createGLTFLoader } = await import('@camera-sdk/assetLibrary/gltfLoader')
  const { scene, animations } = await createGLTFLoader().parseAsync(bytes, '')
  const clip = animations[0]
  if (!clip?.tracks.length) throw new Error('Missing animation')
  for (const track of clip.tracks) track.scale(1 / speed)
  clip.resetDuration()
  const name = `${asset.name} · ${speed}×`
  clip.name = name
  const glb = await new GLTFExporter().parseAsync(scene, { binary: true, animations: [clip] })
  if (!(glb instanceof ArrayBuffer)) throw new Error('Invalid motion export')
  await storeAsset(source, {
    id: createId('stageasset'), name, rig: asset.rig, createdAt: Date.now(), studioOrigin: 'editor',
    kind: 'animation', duration: clip.duration, contentHash: hashBytes(new Uint8Array(glb)), blobId: '',
  }, glb)
}
