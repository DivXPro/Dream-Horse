import { encodeGlb, readGltfAnimation, replaceGltfSkin, writeGltfAnimation, type GlbDocument } from '../gltf/index'
import { createMapping, retargetAnimation, retargetPose, type AnimationOptions, type Diagnostic, type Skeleton } from '../src/index'
import { inspectAsset } from './inspect'
import { fitTargetProportions, relativeThighLength, sameRestAxes } from './proportions'
import { bindPose, bindReference } from './reference'
export { inspectAsset, targetProfileVersion } from './inspect'
export { conversionArchive } from './archive'

export interface ImportOptions extends AnimationOptions {
  sourceUnitScale: number
  sourceReference?: GlbDocument
  referenceUnitScale?: number
  inputKind?: 'auto' | 'pose'
}
export interface ImportItem {
  readonly id: string
  readonly name: string
  readonly kind: 'model' | 'animation' | 'pose'
  readonly warnings: readonly string[]
  readonly error?: string
}

function withoutClips(document: GlbDocument): GlbDocument {
  const json = structuredClone(document.json)
  delete json.animations
  return { json, binary: document.binary }
}

function modelInMeters(source: GlbDocument, scale: number): GlbDocument {
  const model = withoutClips(source)
  if (scale === 1) return model
  const scenes = model.json.scenes as { nodes?: number[] }[] | undefined
  if (scenes?.length !== 1 || !scenes[0]?.nodes || !model.json.nodes) throw new Error('模型单位转换需要单一场景')
  const index = model.json.nodes.push({ children: scenes[0].nodes, scale: [scale, scale, scale] }) - 1
  scenes[0].nodes = [index]
  return model
}

function checkMapping(diagnostics: readonly Diagnostic[]) {
  const errors = diagnostics.filter(issue => issue.severity === 'error')
  if (errors.length) throw new Error(errors.map(issue => issue.message).join('\n'))
}

export function prepareImport(source: GlbDocument, target: GlbDocument, options: ImportOptions) {
  const input = inspectAsset(source.json, options.sourceUnitScale)
  const reference = options.sourceReference
    ? inspectAsset(options.sourceReference.json, options.referenceUnitScale ?? 1) : input
  const destination = inspectAsset(target.json)
  const checkedMapping = (rig: Skeleton, targetRig: Skeleton, profile: 'ue5' | 'mixamo') => {
    const mapping = createMapping(rig, targetRig, profile, 'mixamo')
    checkMapping(mapping.diagnostics)
    const ratio = relativeThighLength(rig, targetRig, mapping.pairs)
    const diagnostics = [...mapping.diagnostics]
    if (ratio > 10 || ratio < 0.1) diagnostics.push({ severity: 'warning', code: 'unit_scale',
      message: '源大腿长度约为目标的 ' + ratio.toPrecision(3) + ' 倍，请检查源单位换算倍率' })
    return { pairs: mapping.pairs, diagnostics }
  }
  const items: ImportItem[] = []
  const outputs = new Map<string, Uint8Array>()
  const requested = new Set<string>()
  const viewed = new Set<string>()
  const cancelled = new Set<string>()
  const add = (id: string, name: string, initialKind: ImportItem['kind'], convert: () => {
    document: GlbDocument; diagnostics: readonly Diagnostic[]; kind?: ImportItem['kind']
  }) => {
    try {
      const result = convert()
      checkMapping(result.diagnostics)
      const warnings = Object.freeze([...new Set(result.diagnostics.map(issue => issue.message))])
      outputs.set(id, encodeGlb(result.document))
      items.push(Object.freeze({ id, name, kind: result.kind ?? initialKind, warnings }))
    } catch (cause) {
      items.push(Object.freeze({ id, name, kind: initialKind, warnings: Object.freeze([]), error: cause instanceof Error ? cause.message : String(cause) }))
    }
  }
  const requireProfile = (asset: typeof input) => {
    if (asset.profile !== 'mixamo' && asset.profile !== 'ue5') throw new Error('需要 UE5 Manny / Quinn 或 Mixamo 参考骨架')
    checkMapping(asset.diagnostics)
    if (!destination.canonical) throw new Error('目标模型需要标准 65 关节 Mixamo 骨架')
    return asset.profile
  }
  let playbackModel = withoutClips(target)
  let playbackDiagnostics: readonly Diagnostic[] = []
  if (options.inputKind === 'pose' && !input.clips.length) add('pose', 'Pose', 'pose', () => {
    if (!options.sourceReference) throw new Error('请提供源模型的参考骨架')
    const profile = requireProfile(reference)
    const mapping = checkedMapping(reference.skeleton, destination.skeleton, profile)
    const { pose, diagnostics } = bindPose(input.skeleton, reference.skeleton, mapping.pairs)
    checkMapping(diagnostics)
    const result = retargetPose(reference.skeleton, destination.skeleton, mapping.pairs, pose, { alignRestDirections: true, twistMode: 'distribute', ...options })
    const tracks = mapping.pairs.flatMap(pair => (pair.semantic === 'hips' ? ['rotation','translation'] as const : ['rotation'] as const)
      .map(path => ({ jointId: pair.targetId, path, interpolation: 'LINEAR' as const, times: [0], values: [result[pair.targetId]![path]] })))
    return { document: writeGltfAnimation(playbackModel, { name: 'Pose', duration: 0, tracks }), diagnostics: mapping.diagnostics }
  })
  if (input.hasMesh && options.inputKind !== 'pose') add('model', 'Model', 'model', () => {
    const model = modelInMeters(source, options.sourceUnitScale)
    if (input.profile === 'static') return { document: model, diagnostics: [] }
    const profile = requireProfile(input)
    const mapping = checkedMapping(input.skeleton, destination.skeleton, profile)
    const sameAxes = input.canonical && sameRestAxes(input.skeleton, destination.skeleton)
    if (!sameAxes && input.skinIssues.length) throw new Error('蒙皮转换暂不支持 ' + input.skinIssues.join('，'))
    const converted = sameAxes ? { document: model, diagnostics: [] } : replaceGltfSkin(model,
      fitTargetProportions(target, input.skeleton, destination.skeleton, mapping.pairs), mapping.pairs)
    playbackModel = converted.document
    playbackDiagnostics = [...mapping.diagnostics, ...converted.diagnostics]
    return { document: converted.document, diagnostics: playbackDiagnostics }
  })
  for (const { index, name } of input.clips) add('clip-' + index, name, 'animation', () => {
    const profile = requireProfile(reference)
    if (input.hasMesh && options.inputKind !== 'pose' && !outputs.has('model')) throw new Error('请先修复同一文件中的模型')
    const rig = inspectAsset(playbackModel.json)
    const mapping = checkedMapping(reference.skeleton, rig.skeleton, profile)
    const raw = readGltfAnimation(source.json, [source.binary], index, options.sourceUnitScale)
    if (!raw.tracks.length) throw new Error('动作没有轨道')
    const clip = options.sourceReference ? bindReference(raw, input.skeleton, reference.skeleton) : raw
    const diagnostics = [...playbackDiagnostics, ...mapping.diagnostics]
    if (options.sourceReference && (input.profile === 'ue5' || input.profile === 'mixamo')) {
      const sourcePairs = createMapping(input.skeleton, reference.skeleton, input.profile, profile).pairs
      const ratio = relativeThighLength(input.skeleton, reference.skeleton, sourcePairs)
      if (ratio > 10 || ratio < 0.1) diagnostics.push({ severity: 'warning', code: 'reference_unit_scale',
        message: '动作骨架与源参考模型的骨段长度相差超过十倍，请核对两个单位倍率' })
    }
    const poseOnly = options.inputKind === 'pose'
    const sampled = poseOnly ? { ...clip, duration: 0, tracks: clip.tracks.map(track => ({
      ...track, times: [0], values: [track.values[0]!],
    })) } : clip
    const animation = retargetAnimation(reference.skeleton, rig.skeleton, mapping.pairs, sampled, { alignRestDirections: true, twistMode: 'distribute', ...options })
    return { document: writeGltfAnimation(playbackModel, animation), diagnostics,
      kind: animation.duration === 0 ? 'pose' : 'animation' }
  })
  if (!items.length) throw new Error('文件中缺少网格或动作')
  const available = (id: string) => {
    const bytes = outputs.get(id)
    if (cancelled.has(id) || !bytes) throw new Error('转换结果不可用')
    return bytes
  }
  const warningIds = new Set(items.filter(item => item.warnings.length).map(item => item.id))
  return {
    items: Object.freeze(items),
    preview(id: string) {
      const bytes = available(id)
      requested.add(id)
      return bytes.slice()
    },
    previewReady(id: string) {
      available(id)
      if (!requested.has(id)) throw new Error('请先载入预览')
      viewed.add(id)
    },
    confirm(id: string) {
      const bytes = available(id)
      if (warningIds.has(id) && !viewed.has(id)) throw new Error('请先预览带警告的转换结果')
      return bytes.slice()
    },
    cancel(id: string) {
      cancelled.add(id)
      outputs.delete(id)
    },
  }
}
