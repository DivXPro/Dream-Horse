import type { GltfDocument } from './index'
import type { Skeleton } from '../src/index'

type SceneNode = { children?: number[]; name?: string; mesh?: number; camera?: number; extensions?: unknown; extras?: unknown }
type Skin = { joints: number[]; skeleton?: number }

export function removeSourceRig(json: GltfDocument, nodes: SceneNode[], scenes: { nodes?: number[] }[], skins: Skin[],
  skeleton: Skeleton, oldJoints: number[], meshIndex: number, copiedNames: Set<string>) {
  const joints = new Set(oldJoints)
  const candidates = new Set(oldJoints)
  for (const joint of [...oldJoints, meshIndex]) {
    let parent = skeleton.joints[joint]!.parentId
    while (parent !== null && !candidates.has(Number(parent))) {
      candidates.add(Number(parent))
      parent = skeleton.joints[Number(parent)]!.parentId
    }
  }
  const retained = new Set(skins.flatMap(skin => skin.skeleton === undefined ? skin.joints : [...skin.joints, skin.skeleton]))
  const animated = new Set(json.animations?.flatMap(animation => animation.channels.map(channel => channel.target.node)))
  const removed = new Set<number>()
  function prune(index: number): boolean {
    if (!candidates.has(index)) return false
    const node = nodes[index]!
    if (node.children) {
      node.children = node.children.filter(child => !prune(child))
      if (!node.children.length) delete node.children
    }
    if (retained.has(index)) return false
    if (node.children || node.mesh !== undefined || node.camera !== undefined || node.extensions || node.extras ||
        (!joints.has(index) && animated.has(index))) {
      if (joints.has(index) || copiedNames.has(node.name ?? '')) delete node.name
      return false
    }
    removed.add(index)
    return true
  }
  for (const joint of skeleton.joints) if (joint.parentId === null) prune(Number(joint.id))
  const remap = new Map<number, number>()
  nodes.forEach((_, i) => { if (!removed.has(i)) remap.set(i, remap.size) })
  const reindex = (indices: number[]) => indices.filter(i => !removed.has(i)).map(i => remap.get(i)!)
  json.nodes = nodes.filter((_, i) => !removed.has(i))
  for (const node of json.nodes) if (node.children) node.children = reindex(node.children)
  for (const scene of scenes) if (scene.nodes) scene.nodes = reindex(scene.nodes)
  for (const skin of skins) {
    skin.joints = reindex(skin.joints)
    if (skin.skeleton !== undefined) skin.skeleton = remap.get(skin.skeleton)!
  }
  let discarded = 0
  for (const animation of json.animations ?? []) {
    animation.channels = animation.channels.filter(channel => {
      const index = channel.target.node
      if (index === undefined) return true
      if (removed.has(index) || (joints.has(index) && !retained.has(index))) { discarded++; return false }
      channel.target.node = remap.get(index)!
      return true
    })
  }
  if (json.animations) {
    json.animations = json.animations.filter(animation => animation.channels.length)
    if (!json.animations.length) delete json.animations
  }
  return discarded
}
