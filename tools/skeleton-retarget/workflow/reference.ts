import { validateSkeleton, type Animation, type Diagnostic, type Joint, type JointPair, type Skeleton, type Transform } from '../src/index'

function canonicalName(name: string) {
  return name.split(':').at(-1)!.replace(/^mixamorig/i, '').toLowerCase()
}

function group<K>(joints: readonly Joint[], key: (joint: Joint) => K) {
  const groups = new Map<K, Joint[]>()
  for (const joint of joints) {
    const k = key(joint)
    const existing = groups.get(k)
    if (existing) existing.push(joint)
    else groups.set(k, [joint])
  }
  return groups
}

function index(skeleton: Skeleton) {
  return {
    ids: new Map(skeleton.joints.map(joint => [joint.id, joint])),
    exact: group(skeleton.joints, joint => joint.name),
    canonical: group(skeleton.joints, joint => canonicalName(joint.name)),
    children: group(skeleton.joints, joint => joint.parentId),
  }
}

function bind(from: Skeleton, to: Skeleton, required: ReadonlySet<string>, mode: 'clip' | 'pose') {
  const diagnostics = [...validateSkeleton(from), ...validateSkeleton(to)]
  const matches = new Map<string, Joint>()
  const reported = new Set<string>()
  function issue(code: string, message: string) {
    if (reported.has(message)) return
    reported.add(message)
    diagnostics.push({ severity: 'error', code, message })
  }
  for (const joint of [...from.joints, ...to.joints]) {
    if (typeof joint.name !== 'string' || joint.rest.translation.length !== 3 || joint.rest.scale.length !== 3 ||
        joint.rest.rotation.length !== 4) issue('invalid_joint', '关节名称或变换维数无效 ' + joint.id)
  }
  if (diagnostics.length) return { matches, diagnostics }
  const source = index(from), target = index(to)
  const owners = new Map<string, string>()
  const label = (joint: Joint) => joint.name || '无名节点 ' + joint.id
  const candidates = (joint: Joint, other: typeof target) =>
    other.exact.get(joint.name) ?? other.canonical.get(canonicalName(joint.name)) ?? []

  function named(joint: Joint, required: boolean) {
    const options = candidates(joint, target)
    if (!options.length) {
      if (required) issue('missing_joint', '缺少绑定关节 ' + label(joint))
      return
    }
    const candidate = options[0]!
    const reverse = candidates(candidate, source)
    if (options.length !== 1 || reverse.length !== 1 || reverse[0] !== joint) {
      issue('ambiguous_joint', '关节名称无法唯一绑定 ' + label(joint))
      return
    }
    return candidate
  }

  function chain(joint: Joint, candidate: Joint): void {
    const existing = matches.get(joint.id), owner = owners.get(candidate.id)
    if (existing === candidate) return
    if (existing || owner !== undefined) {
      issue('joint_hierarchy', '关节父链绑定冲突 ' + label(joint) + ' / ' + label(candidate))
      return
    }
    if (joint.name && candidate.name && named(joint, true) !== candidate) {
      issue('joint_hierarchy', '关节父链不匹配 ' + label(joint) + ' / ' + label(candidate))
      return
    }
    if ((!joint.name && candidate.name && candidates(candidate, source).length) ||
        (!candidate.name && joint.name && candidates(joint, target).length)) {
      issue('joint_hierarchy', '无名节点与已命名的关节父链冲突 ' + label(joint) + ' / ' + label(candidate))
      return
    }
    matches.set(joint.id, candidate)
    owners.set(candidate.id, joint.id)
    if (joint.parentId === null && candidate.parentId === null) return
    if (mode === 'clip' && joint.parentId === null && joint.name) return
    if (joint.parentId === null || candidate.parentId === null) {
      issue('joint_hierarchy', '关节父链深度不匹配 ' + label(joint))
      return
    }
    chain(source.ids.get(joint.parentId)!, target.ids.get(candidate.parentId)!)
  }

  const anonymous = new Set<string>()
  for (const id of required) {
    const joint = source.ids.get(id)
    if (!joint) issue('missing_joint', '绑定关节 ID 不存在 ' + id)
    else if (!joint.name) anonymous.add(id)
  }
  for (const joint of from.joints) {
    if (!joint.name) continue
    let anchor = required.has(joint.id)
    if (!anchor && mode === 'clip' && anonymous.size) {
      let parent = joint.parentId
      while (parent !== null && !anonymous.has(parent)) parent = source.ids.get(parent)!.parentId
      anchor = parent !== null
    }
    if (!anchor && mode === 'clip') continue
    const candidate = named(joint, required.has(joint.id))
    if (candidate) chain(joint, candidate)
  }

  function resolveAnonymous(joint: Joint): Joint | undefined {
    const existing = matches.get(joint.id)
    if (existing) return existing
    if (joint.name) {
      const candidate = named(joint, true)
      if (candidate) chain(joint, candidate)
      return candidate
    }
    const parent = joint.parentId === null ? undefined : resolveAnonymous(source.ids.get(joint.parentId)!)
    if (joint.parentId !== null && !parent) return
    const siblings = source.children.get(joint.parentId)!.filter(sibling => !sibling.name && !matches.has(sibling.id))
    const options = target.children.get(parent?.id ?? null)?.filter(child => !child.name && !owners.has(child.id)) ?? []
    if (!options.length) { issue('missing_joint', '缺少对应的无名节点 ' + joint.id); return }
    if (siblings.length !== 1 || options.length !== 1) {
      issue('ambiguous_joint', '无名节点无法按层级唯一绑定 ' + joint.id)
      return
    }
    chain(joint, options[0]!)
    return options[0]
  }
  for (const id of anonymous) resolveAnonymous(source.ids.get(id)!)
  return { matches, diagnostics }
}

export function bindPose(input: Skeleton, reference: Skeleton, pairs: readonly JointPair[]) {
  const ids = new Set(pairs.map(pair => pair.sourceId))
  const { matches, diagnostics } = bind(reference, input, ids, 'pose')
  if (!ids.size) diagnostics.push({ severity: 'error', code: 'missing_joint', message: '姿势没有待绑定的参考关节' })
  const pose: Record<string, Transform> = Object.create(null)
  if (!diagnostics.length) {
    for (const joint of reference.joints) pose[joint.id] = matches.get(joint.id)?.rest ?? joint.rest
  }
  return { pose, diagnostics }
}

export function bindReference(clip: Animation, input: Skeleton, reference: Skeleton): Animation {
  const { matches, diagnostics } = bind(input, reference, new Set(clip.tracks.map(track => track.jointId)), 'clip')
  if (diagnostics.length) throw new Error(diagnostics.map(issue => issue.message).join('\n'))
  return { ...clip, tracks: clip.tracks.map(track => ({ ...track, jointId: matches.get(track.jointId)!.id })) }
}
