import { AnimationMixer } from 'three'
import type { Object3D } from 'three'
import { createGLTFLoader } from '@camera-sdk/assetLibrary/gltfLoader'
import { disposeObjectTree } from '@camera-sdk/assetLibrary/dispose'
import { capturePose } from '@camera-sdk/assetLibrary/pose'
import { animationClipForModel } from '@camera-sdk/assetLibrary/animationClipForModel'
import { captureRestCoordinates, convertSkeletonPose } from '@camera-sdk/poseMode/poseCoordinates'
import { createPoseThumbSession } from '@camera-sdk/assetLibrary/poseThumbnail'
import type { PoseEntry } from '@dreamerbird/camera-studio'
import { legacyMannequinRig, mannequinRig } from './builtinMannequins.js'
import type { StudioAsset } from './studioAssets.js'

export function mannequinUrl(rig: string) {
  return rig === legacyMannequinRig ? '/mannequins/manny.glb' : '/camera-studio-catalog/models/Y%20Bot.glb'
}

export function previewBones(asset: PoseEntry, root: Object3D) {
  return asset.coordinateSystem?.space === 'skeleton'
    ? convertSkeletonPose(asset.bones, asset.coordinateSystem, captureRestCoordinates(root))
    : asset.bones
}

// Share one detached mannequin and renderer across visible cards. The editor's
// selection, camera, timeline and library are never changed by a thumbnail.
async function createBatch(rig: string) {
  const response = await fetch(mannequinUrl(rig))
  if (!response.ok) throw new Error('Mannequin unavailable')
  const bytes = await response.arrayBuffer()
  const loader = createGLTFLoader()
  const { scene } = await loader.parseAsync(bytes, '')
  const session = await createPoseThumbSession(bytes)
  return {
    rig,
    dispose() { session.dispose(); disposeObjectTree(scene) },
    async render(asset: StudioAsset, binary?: ArrayBuffer) {
      if (asset.kind === 'pose') {
        const bones = previewBones(asset, scene)
        return bones ? session.render(bones) : undefined
      }
      if (!binary) return
      const gltf = await loader.parseAsync(binary, '')
      const mixer = new AnimationMixer(scene)
      try {
        const clip = animationClipForModel(gltf, scene)
        if (!clip) return
        mixer.clipAction(clip).play()
        mixer.setTime(clip.duration * 0.35)
        return session.render(capturePose(scene))
      } finally {
        mixer.stopAllAction()
        disposeObjectTree(gltf.scene)
      }
    },
  }
}

let batch: Awaited<ReturnType<typeof createBatch>> | undefined
let release: ReturnType<typeof setTimeout> | undefined
let queue = Promise.resolve()

export function thumbnail(asset: StudioAsset, load: () => Promise<ArrayBuffer>, signal: AbortSignal) {
  const job = queue.then(async () => {
    signal.throwIfAborted()
    if (asset.kind === 'model') {
      const { renderThumbnail } = await import('@camera-sdk/assetLibrary/thumbnail')
      return renderThumbnail(await load())
    }
    if (asset.rig !== mannequinRig && asset.rig !== legacyMannequinRig) return
    clearTimeout(release)
    try {
      if (batch?.rig !== asset.rig) {
        batch?.dispose()
        batch = undefined
        batch = await createBatch(asset.rig)
      }
      signal.throwIfAborted()
      return await batch.render(asset, asset.kind === 'animation' ? await load() : undefined)
    } finally {
      release = setTimeout(() => { batch?.dispose(); batch = undefined }, 3000)
    }
  })
  queue = job.then(() => {}, () => {})
  return job
}
