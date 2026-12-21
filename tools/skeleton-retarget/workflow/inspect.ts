import { gltfSkeleton, type GltfDocument } from '../gltf/index'
import { createMapping, validateSkeleton, type Diagnostic, type Joint, type Profile, type Skeleton } from '../src/index'

const hierarchy = new Map<string, string | null>([['Hips', null]])
function chain(parent: string, ...names: string[]) {
  for (const name of names) {
    hierarchy.set(name, parent)
    parent = name
  }
}
chain('Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadTop_End')
for (const side of ['Left', 'Right']) {
  chain('Spine2', ...['Shoulder', 'Arm', 'ForeArm', 'Hand'].map(name => side + name))
  chain('Hips', ...['UpLeg', 'Leg', 'Foot', 'ToeBase', 'Toe_End'].map(name => side + name))
  for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
    chain(side + 'Hand', ...[1, 2, 3, 4].map(segment => side + 'Hand' + finger + segment))
  }
}

export const targetProfileVersion = 'mixamo-manny-quinn-65-v1'

const semanticName = (name: string) => (name[0]!.toLowerCase() + name.slice(1)).replace(/Hand(?=Thumb|Index|Middle|Ring|Pinky)/, '')
const semanticParents = new Map([...hierarchy].map(([name, parent]) => [semanticName(name), parent && semanticName(parent)]))

function inspectHierarchy(skeleton: Skeleton, profile: Profile, skinJoints: ReadonlySet<string>): Diagnostic[] {
  const mapping = createMapping(skeleton, skeleton, profile, profile)
  const issues = mapping.diagnostics.filter(issue => issue.severity === 'error')
  const semanticById = new Map(mapping.pairs.map(pair => [pair.sourceId, pair.semantic]))
  const present = new Set(semanticById.values())
  const byId = new Map(skeleton.joints.map(joint => [joint.id, joint]))
  for (const id of skinJoints.size ? skinJoints : semanticById.keys()) {
    let mirrored = false
    let current: string | null = id
    while (current !== null) {
      const joint: Joint = byId.get(current)!
      for (const scale of joint.rest.scale) if (scale < 0) mirrored = !mirrored
      current = joint.parentId
    }
    if (mirrored) {
      issues.push({ severity: 'error', code: 'mirrored_skeleton', message: '骨架包含镜像变换：' + byId.get(id)!.name })
      break
    }
  }
  for (const pair of mapping.pairs) {
    let expectedParent = semanticParents.get(pair.semantic)
    while (expectedParent && !present.has(expectedParent)) expectedParent = semanticParents.get(expectedParent)
    let parent = byId.get(pair.sourceId)!.parentId
    while (parent !== null && !semanticById.has(parent)) parent = byId.get(parent)!.parentId
    if ((parent && semanticById.get(parent)) !== (expectedParent ?? null)) {
      issues.push({ severity: 'error', code: 'joint_hierarchy', semantic: pair.semantic,
        message: '关节 ' + byId.get(pair.sourceId)!.name + ' 的上级骨骼应为 ' + (expectedParent ?? '根节点') })
    }
  }
  return issues
}

function defaultSceneNodes(json: GltfDocument) {
  const scenes = json.scenes as { nodes?: number[] }[] | undefined
  if (!scenes && json.scene === undefined) return undefined
  const scene = scenes?.[(json.scene ?? 0) as number]
  if (!scene) throw new Error('默认场景索引无效')
  const pending = [...(scene.nodes ?? [])]
  const visible = new Set<number>()
  while (pending.length) {
    const index = pending.pop()!
    if (visible.has(index)) continue
    const node = json.nodes?.[index]
    if (!node) throw new Error('场景节点索引无效')
    visible.add(index)
    for (const child of node.children ?? []) pending.push(child)
  }
  return visible
}

export function inspectAsset(json: GltfDocument, unitScale = 1) {
  const full = gltfSkeleton(json, unitScale)
  const invalid = validateSkeleton(full).find(issue => issue.severity === 'error')
  if (invalid) throw new Error(invalid.message)
  const nodes = json.nodes as ({ mesh?: number; skin?: number } & NonNullable<GltfDocument['nodes']>[number])[] | undefined
  const visible = defaultSceneNodes(json)
  const sceneNodes = (nodes ?? []).filter((_, index) => !visible || visible.has(index))
  const bound = sceneNodes.filter(node => node.skin !== undefined)
  const skins = json.skins as { joints: number[] }[] | undefined
  const skinIds = new Set(bound.map(node => node.skin!))
  let indices: number[] | undefined
  const ids = new Set<string>()
  for (const skinId of skinIds) {
    const joints = skins?.[skinId]?.joints
    if (!joints?.length || joints.some(index => !Number.isInteger(index) || !full.joints[index]) || new Set(joints).size !== joints.length) {
      throw new Error('蒙皮关节索引无效')
    }
    if (!indices) {
      indices = joints
      for (const index of joints) ids.add(String(index))
    } else if (joints.length !== ids.size || joints.some(index => !ids.has(String(index)))) {
      throw new Error('当前文件包含多个绑定骨架，请按角色拆分')
    }
  }
  const selected = new Set(ids)
  for (const id of ids) {
    let parent = full.joints[Number(id)]!.parentId
    while (parent !== null && !selected.has(parent)) {
      selected.add(parent)
      parent = full.joints[Number(parent)]!.parentId
    }
  }
  const skeleton: Skeleton = { joints: full.joints.filter(joint =>
    selected.size ? selected.has(joint.id) : !visible || visible.has(Number(joint.id))) }
  const bones = indices ? indices.map(index => full.joints[index]!) : skeleton.joints
  const names = new Set(bones.map(joint => joint.name.toLowerCase()))
  const hasMesh = sceneNodes.some(node => node.mesh !== undefined)
  let profile: Profile | 'static' | 'unknown' = 'unknown'
  if (names.has('pelvis') && names.has('spine_05')) profile = 'ue5'
  else if ([...names].some(name => /^(mixamorig:?)?hips$/.test(name))) profile = 'mixamo'
  if (!bound.length && hasMesh && !json.animations?.length) profile = 'static'
  const diagnostics = profile === 'mixamo' || profile === 'ue5'
    ? inspectHierarchy(skeleton, profile, ids) : []
  if (indices?.some(index => !visible?.has(index))) {
    diagnostics.push({ severity: 'error', code: 'skin_outside_scene', message: '默认场景缺少蒙皮引用的骨架' })
  }
  const canonical = indices !== undefined && !diagnostics.length && names.size === hierarchy.size && bones.length === hierarchy.size && bones.every(joint => {
    if (!joint.name.startsWith('mixamorig')) return false
    const expected = hierarchy.get(joint.name.slice(9))
    if (expected === undefined) return false
    if (expected === null) return joint.parentId === null || !ids.has(joint.parentId)
    return joint.parentId !== null && ids.has(joint.parentId) && full.joints[Number(joint.parentId)]?.name === 'mixamorig' + expected
  })
  const skinIssues: string[] = []
  if (bound.length > 1) skinIssues.push('多个蒙皮网格')
  const meshes = json.meshes as { primitives: { attributes: Record<string, number>; targets?: unknown[]; extensions?: Record<string, unknown> }[] }[] | undefined
  for (const node of bound) {
    const mesh = meshes?.[node.mesh ?? -1]
    if (!mesh) throw new Error('绑定骨架的节点缺少网格')
    for (const [index, primitive] of mesh.primitives.entries()) {
      const attributes = Object.keys(primitive.attributes).filter(name => /^(JOINTS|WEIGHTS)_[1-9]|^TANGENT$/.test(name))
      if (primitive.targets?.length) attributes.push('morph targets')
      attributes.push(...Object.keys(primitive.extensions ?? {}))
      if (attributes.length) skinIssues.push('mesh ' + node.mesh + ' primitive ' + index + ' ' + attributes.join(', '))
    }
  }
  return { profile, canonical, skeleton, hasMesh, skinned: !!indices, skinIssues, diagnostics,
    clips: (json.animations ?? []).map((clip, index) => ({ index, name: clip.name ?? 'Animation ' + (index + 1) })) }
}
