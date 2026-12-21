import { AnimationMixer, LoopOnce, Object3D, PropertyBinding } from 'three'
import { createGLTFLoader } from '@camera-sdk/assetLibrary/gltfLoader'
import { disposeObjectTree } from '@camera-sdk/assetLibrary/dispose'
import { getLibrary } from '@camera-sdk/assetLibrary/library'
import { CameraAgentError, type CameraAgentCommand } from '@dreamloom/script-core'
import { assertCameraAgentActive } from './desktopCamera.js'

type FrameQuery = Extract<CameraAgentCommand, { type: 'listResources' }>

export async function readAnimationFrames(command: FrameQuery, signal: AbortSignal) {
  const { sceneId, animationAssetId, timesSeconds, offset = 0 } = command
  if (!animationAssetId || !timesSeconds) throw new CameraAgentError('INVALID_STAGE_EDIT')
  const library = getLibrary()
  const asset = await library.getEntry(animationAssetId)
  if (!asset || asset.kind !== 'animation') throw new CameraAgentError('INVALID_STAGE_EDIT')
  const url = await library.getBlobUrl(asset.blobId)
  assertCameraAgentActive(signal)
  const response = await fetch(url, { signal })
  if (!response.ok) throw new CameraAgentError('COMMAND_FAILED')
  const gltf = await createGLTFLoader().parseAsync(await response.arrayBuffer(), '')
  const mixer = new AnimationMixer(gltf.scene)
  try {
    assertCameraAgentActive(signal)
    const clip = gltf.animations[0]
    if (!clip || timesSeconds.some((time) => time > clip.duration)) throw new CameraAgentError('INVALID_STAGE_EDIT')
    const nodes = new Map<string, Object3D>()
    const addNode = (node: Object3D) => {
      if (!node.name || nodes.has(node.name) && nodes.get(node.name) !== node) throw new CameraAgentError('INVALID_STAGE_EDIT')
      nodes.set(node.name, node)
    }
    gltf.scene.traverse((node) => {
      if ('isBone' in node && node.isBone) addNode(node)
    })
    const animationRig = gltf.scene.getObjectByName('AnimationRig')
    animationRig?.traverse((node) => { if (node !== animationRig) addNode(node) })
    for (const track of clip.tracks) {
      const path = PropertyBinding.parseTrackName(track.name)
      if (!path.nodeName || path.objectName || path.propertyIndex !== undefined ||
          !['position', 'quaternion', 'scale'].includes(path.propertyName)) continue
      const node = PropertyBinding.findNode(gltf.scene, path.nodeName)
      if (!(node instanceof Object3D)) throw new CameraAgentError('INVALID_STAGE_EDIT')
      addNode(node)
    }
    if (!nodes.size) throw new CameraAgentError('INVALID_STAGE_EDIT')
    const page = [...nodes.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(offset, offset + 32)
    const entries = page.map((node) => ({ id: node.name, label: node.name,
      ...(node.parent && nodes.get(node.parent.name) === node.parent && { parentId: node.parent.name }), samples: [] as {
      timeSeconds: number
      position: { x: number; y: number; z: number }
      quaternion: { x: number; y: number; z: number; w: number }
      scale: { x: number; y: number; z: number }
    }[] }))
    const action = mixer.clipAction(clip).setLoop(LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    for (const timeSeconds of timesSeconds) {
      assertCameraAgentActive(signal)
      mixer.setTime(timeSeconds)
      page.forEach((node, index) => {
        const { position, quaternion, scale } = node
        entries[index]!.samples.push({ timeSeconds,
          position: { x: position.x, y: position.y, z: position.z },
          quaternion: { x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w },
          scale: { x: scale.x, y: scale.y, z: scale.z },
        })
      })
    }
    const nextOffset = offset + page.length
    return { type: command.type, sceneId, kind: command.kind, durationSeconds: clip.duration, entries,
      ...(nextOffset < nodes.size && { nextOffset }) }
  } finally {
    mixer.stopAllAction()
    mixer.uncacheRoot(gltf.scene)
    disposeObjectTree(gltf.scene)
  }
}
