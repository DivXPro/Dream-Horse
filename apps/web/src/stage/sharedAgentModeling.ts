import type { WorkbenchApi } from '@dreamerbird/workbench'
import {
  applySharedEdits, bindEdit, configureSharedModeling, maxTransactionEdits, patchCommands, type EditCommand,
} from '@dreamerbird/workbench/collaboration'
import initKernel from '@dreamerbird/workbench/collaboration/kernel.wasm?init'
import { readScene, type SceneIndex } from '@camera-sdk/collaboration/domainScene.js'
import { projectModels } from '@camera-sdk/collaboration/domainAssets.js'
import { parseOutline } from '@camera-sdk/sceneOutline.js'
import { topologyBatch } from '@camera-sdk/agent/commands/topology.js'
import { topologyFromPacket } from '@camera-sdk/modeling/editable.js'
import { inputHash } from '@camera-sdk/modeling/edits.js'
import { bindKernel, bindTopology } from '@camera-sdk/modeling/kernel.js'
import type { Solid } from '@camera-sdk/modeling/document.js'
import { hasLinks, resolveLinks } from '@camera-sdk/modeling/topology.js'
import { hashString } from '@camera-sdk/assetLibrary/hash.js'
import { getSolid } from '@camera-sdk/modeling/output.js'
import { getExportRenderContext } from '@camera-sdk/videoExport/exportRenderContext.js'
import { pointPath } from '@camera-sdk/modeling/pointPath.js'
import { Euler, Group, Quaternion, Vector3 } from 'three'
import { CameraAgentError, parseCameraAgentResult, type CameraAgentCommand, type CameraAgentResult } from '@dreamloom/script-core'
import { assertCameraAgentActive } from './desktopCamera.js'
import { waitForMountedStageObject } from './cameraStageAgent.js'
import { sharedCameraSnapshot, submitCameraEdits, type SharedCameraScene } from './sharedCameraAgent.js'
import { pipeError } from './pipeError.js'

type Edit = Extract<CameraAgentCommand, { type: 'editStage' }>
type Operation<T extends Edit['operation']['type']> = Extract<Edit['operation'], { type: T }>
type Target = Operation<'editTopology'> | Operation<'editMeshes'>['targets'][number]
type Vector = { x: number; y: number; z: number }
const xyz = ({ x, y, z }: Vector) => ({ x, y, z })
const invalid = (): never => { throw new CameraAgentError('INVALID_STAGE_EDIT') }

function sharedModifierOps(index: SceneIndex, ops: Operation<'editModifiers'>['ops']) {
  const operands = new Map([...index.items.values()].map(item => ['model:' + item.key, item.uid]))
  return ops.map((op) => {
    if (op.op !== 'boolean' && op.op !== 'setBooleanOperand') return op
    const operand = operands.get(op.operand) ?? invalid()
    return { ...op, operand }
  })
}

function groupCommands(index: SceneIndex, op: Operation<'transformGroup'>): EditCommand[] {
  const outline = parseOutline(String(index.objects['Workbench / Outline']?.data ?? ''))
  const group = outline.collections.find(({ id }) => id === op.groupId)
  if (!group?.members.length) return invalid()
  const items = new Map([...index.items.values()].map(item => [item.key, item]))
  const targets = group.members.map(key => {
    const item = items.get(key)
    if (!item) throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
    // A local transform would be incorrect under a parent or a path driver.
    if (item.entry.parentUid || !item.operations.includes('position')) return invalid()
    return { item, position: new Vector3(...item.position) }
  })
  const center = op.pivot ? new Vector3().copy(op.pivot)
    : targets.reduce((sum, target) => sum.add(target.position), new Vector3()).divideScalar(targets.length)
  const rotation = op.rotation ?? { x: 0, y: 0, z: 0 }
  const delta = new Quaternion().setFromEuler(new Euler(rotation.x, rotation.y, rotation.z))
  const offset = op.translation ?? { x: 0, y: 0, z: 0 }
  const commands = targets.flatMap(({ item, position }) => {
    position.sub(center).multiplyScalar(op.scale ?? 1).applyQuaternion(delta).add(center).add(offset)
    const patch: Record<string, Vector> = { position: xyz(position) }
    if (op.rotation) {
      const r = item.props.rotation as Vector | undefined
      const q = new Quaternion().setFromEuler(new Euler(r?.x, r?.y, r?.z))
      patch.rotation = xyz(new Euler().setFromQuaternion(q.premultiply(delta)))
    }
    if (op.scale !== undefined) {
      const scale = item.props.scale as Vector | undefined
      patch.scale = xyz(new Vector3(1, 1, 1).multiply(scale ?? { x: 1, y: 1, z: 1 }).multiplyScalar(op.scale))
    }
    return patchCommands(item.uid, patch)
  })
  // Splitting this transaction would leave a partially transformed group on conflict.
  if (commands.length > maxTransactionEdits) return invalid()
  return commands
}

async function loadKernel() {
  const instance = await initKernel()
  configureSharedModeling(instance)
  return { solve: bindKernel(instance, 0), edit: bindTopology(instance) }
}
let kernel: ReturnType<typeof loadKernel> | undefined

// Match modeling.inspect for linked operands. Their input stamp includes
// mounted geometry epochs and relative transforms, which are absent from JSON.
function modelInput(sceneId: string, key: string, solid: Solid, materialize: boolean) {
  const hash = inputHash(solid)
  if (!hasLinks(solid.shape)) return { hash, shape: solid.shape }
  const context = getExportRenderContext()
  const mounted = context && getSolid(context.scene, key)
  if (!context || !mounted || mounted.controller.object.address.projectId !== 'stage:' + sceneId) {
    throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
  }
  const { shape, stamp, missing } = resolveLinks(context.scene, mounted.mesh, solid.shape, materialize)
  if (missing) throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
  return { shape, hash: stamp ? hashString(hash + ':' + stamp) : hash }
}

async function meshPlan(
  sceneId: string, state: unknown, index: SceneIndex, op: Operation<'createMesh' | 'editMeshes' | 'editTopology' | 'editModifiers' | 'editGeometry'>,
  signal: AbortSignal,
) {
  const { solve, edit } = await (kernel ??= loadKernel().catch(() => {
    kernel = undefined
    throw new CameraAgentError('EDITOR_UNAVAILABLE')
  }))
  assertCameraAgentActive(signal)
  const commands: EditCommand[] = []
  const items = new Map([...index.items.values()].map(item => ['model:' + item.key, item]))
  const meshes = new Set<string>()
  function target(ref: { objectId: string; expectedInputHash: string; expectedGeneration?: number }, targetIndex?: number) {
    const item = items.get(ref.objectId)
    if (!item?.solid) throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
    if (meshes.has(item.mesh)) return invalid()
    meshes.add(item.mesh)
    const { solid, uid } = item
    if (modelInput(sceneId, item.key, solid, false).hash !== ref.expectedInputHash) {
      throw new CameraAgentError('REVISION_CONFLICT', { code: 'REVISION_CONFLICT', reason: 'INPUT_HASH_MISMATCH', targetIndex })
    }
    if (ref.expectedGeneration !== undefined && (solid.shape.editable?.generation ?? 0) !== ref.expectedGeneration) {
      throw new CameraAgentError('REVISION_CONFLICT', { code: 'REVISION_CONFLICT', reason: 'GENERATION_MISMATCH', targetIndex })
    }
    return { solid, uid }
  }

  function topology(ref: Target, targetIndex?: number) {
    const { uid, solid } = target(ref, targetIndex)
    const ops = topologyBatch(JSON.parse(JSON.stringify(ref.ops)))
    const first = ops[0]!
    if (first.op === 'join') {
      const ids = first.targets.map(other => target(other).uid)
      commands.push({ uid, operation: 'joinMeshes', args: [JSON.stringify(ids)] })
      return { uid }
    }
    if (first.op === 'separate') {
      const prefix = crypto.randomUUID()
      const args = ['mode' in first ? first.mode : 'selected', prefix]
      if ('selection' in first) {
        if (!solid.shape.editable) commands.push({ uid, operation: 'convertTopology', args: [] })
        const {vertices, edges, faces} = first.selection
        const selection = {
          ...(vertices?.length ? {vertices} : {}),
          ...(edges?.length ? {edges} : {}),
          ...(faces?.length ? {faces} : {}),
        }
        if (!Object.keys(selection).length) return invalid()
        args.push(JSON.stringify(selection))
      }
      commands.push({ uid, operation: 'separateMesh', args })
      return { uid }
    }
    const mesh = solid.shape.editable ?? topologyFromPacket(solve(solid.size, solid.shape))
    const path = first.op === 'polyline' ? first.points.map(p => ({ point: new Vector3().fromArray(p) })) : undefined
    if (path && first.op === 'polyline' && first.closed) path.push(path[0]!)
    const expanded = path && pointPath(mesh, path, true)
    const batch = expanded?.commands ?? ops.filter(o => o.op !== 'join' && o.op !== 'separate' && o.op !== 'polyline')
    const { expectedGeneration } = ref
    const { selection, remap, diagnostics, mesh: result } = edit({ mesh, expectedGeneration, commands: batch })
    commands.push({ uid, operation: 'meshEdit', args: [JSON.stringify(ops)], options: { generation: expectedGeneration } })
    return { uid, generation: result.generation, selection: expanded ? { ...selection, vertices: expanded.vertices } : selection, remap, diagnostics }
  }

  // The protocol receipt contains the revision, not the SDK modeling report.
  // Replay the exact bound edits on the observed snapshot before requesting a grant.
  function preview() {
    return readScene(applySharedEdits(state, commands.map(c => bindEdit(c.uid, c))).state)
  }
  function report(next: SceneIndex, { uid, ...details }: ReturnType<typeof topology>) {
    const item = next.items.get(uid)
    if (!item?.solid) return invalid()
    const { solid } = item
    const { hash, shape } = modelInput(sceneId, item.key, solid, true)
    const mesh = solve(solid.size, shape)
    return {
      ...details, objectId: 'model:' + item.key, inputHash: hash, warnings: [],
      stats: {
        vertices: mesh.editable?.mesh.vertexIds.length ?? mesh.positions.length / 3,
        triangles: mesh.indices.length / 3, edges: mesh.edgeEndpoints.length / 2,
        faces: new Set(mesh.triangleToFace).size,
      },
    }
  }
  if (op.type === 'createMesh') {
    const uid = crypto.randomUUID()
    const name = op.name ?? 'Mesh ' + uid
    commands.push({ uid, operation: 'mesh', args: [], options: { name } })
    if (op.position) commands.push(...patchCommands(uid, { position: op.position }))
    const solid = preview().items.get(uid)?.solid
    if (!solid) return invalid()
    return { commands, operation: { ...op, objectId: 'model:' + name, inputHash: inputHash(solid) } }
  }
  if (op.type === 'editMeshes') {
    const pending = op.targets.map(topology)
    const next = preview()
    return { commands, operation: { type: op.type, results: pending.map(entry => report(next, entry)) } }
  }
  if (op.type === 'editGeometry') {
    const { uid } = target(op)
    if (!index.items.get(uid)?.operations.includes(op.action)) return invalid()
    commands.push({ uid, operation: op.action, args: [] })
    return { commands, operation: { ...op, ...report(preview(), { uid }) } }
  }
  if (op.type === 'editModifiers') {
    const { uid } = target(op)
    commands.push({ uid, operation: 'modeling', args: [JSON.stringify(sharedModifierOps(index, op.ops))] })
    return { commands, operation: { ...op, ...report(preview(), { uid }) } }
  }
  const pending = topology(op)
  const next = preview()
  const created = [...next.items.values()].filter(item => !index.items.has(item.uid)).map(item => 'model:' + item.key)
  return { commands, operation: { ...op, ...report(next, pending), ...(created.length && { created }) } }
}

async function bake(
  shared: SharedCameraScene, sceneId: string, base: number, op: Operation<'bakeModel'>, signal: AbortSignal, api: WorkbenchApi,
) {
  const [{ withExactFrame }, { snapshotBody }, { topologyOf },
    { exportGLB }, { modelCommand }, { privateAPI, val }, { getSceneExportController }] = await Promise.all([
    import('@camera-sdk/videoExport/previsExporter.js'), import('@camera-sdk/modeling/bake.js'),
    import('@camera-sdk/modeling/mesh.js'), import('@camera-sdk/assetLibrary/exportGLB.js'),
    import('@camera-sdk/collaboration/projectModels.js'), import('@dreamerbird/core'), import('@camera-sdk/agent/runtime/exportRuntime.js'),
  ])
  await waitForMountedStageObject(api, op.objectId, signal)
  const key = op.objectId.slice(6)
  const context = getExportRenderContext()
  const solid = context && getSolid(context.scene, key)
  if (!context || !solid || solid.controller.object.address.projectId !== 'stage:' + sceneId) {
    throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
  }
  const check = () => {
    assertCameraAgentActive(signal)
    if (!shared.client.view().status?.canEdit || getExportRenderContext() !== context || getSolid(context.scene, key) !== solid) {
      throw new CameraAgentError('CONTEXT_CHANGED')
    }
    return sharedCameraSnapshot(shared, base)
  }
  check()
  const { sequence } = solid.controller.object.sheet
  const time = op.frame / privateAPI(sequence).subUnitsPerUnit
  if (time > val(sequence.pointer.length)) return invalid()
  getSceneExportController()?.assertCanStart()
  const body = await withExactFrame(context, sequence, time * 1000, op.frame, signal, () => {
    check()
    const packet = topologyOf(solid.mesh.geometry)
    if (!packet || packet.wires || (packet.editable && !packet.editable.diagnostics.solid)) return invalid()
    return snapshotBody(solid.mesh)
  }, key)
  try {
    const glb = await exportGLB(new Group().add(body), [])
    const models = projectModels(check().state)
    const names = new Set(models.map(model => model.entry.name))
    let name = op.name
    for (let i = 2; names.has(name); i++) name = op.name + ' (' + i + ')'
    const command = modelCommand({ name, rig: 'static', boneCount: 0, vertexCount: body.geometry.getAttribute('position').count, glb })
    const existing = models.find(model => model.entry.id === command.uid)
    return { commands: existing ? [] : [command], operation: { ...op, name: existing?.entry.name ?? name, assetId: command.uid } }
  } finally {
    body.geometry.dispose()
    for (const material of Array.isArray(body.material) ? body.material : [body.material]) material.dispose()
  }
}

export async function editSharedModeling(
  shared: SharedCameraScene, command: Edit, signal: AbortSignal, api: WorkbenchApi,
): Promise<CameraAgentResult> {
  const { operation: op, sceneId, expectedRevision: base } = command
  assertCameraAgentActive(signal)
  const { state } = sharedCameraSnapshot(shared, base)
  const index = readScene(state)
  let plan: { commands: EditCommand[]; operation: unknown }
  try {
    switch (op.type) {
      case 'transformGroup': plan = { commands: groupCommands(index, op), operation: op }; break
      case 'bakeModel': plan = await bake(shared, sceneId, base, op, signal, api); break
      case 'createMesh': case 'editTopology': case 'editModifiers': case 'editMeshes': case 'editGeometry':
        plan = await meshPlan(sceneId, state, index, op, signal)
        break
      default: return invalid()
    }
  } catch (error) {
    assertCameraAgentActive(signal)
    const mapped = pipeError(error)
    if (mapped instanceof CameraAgentError) throw mapped
    return invalid()
  }
  const receipt = parseCameraAgentResult({ type: command.type, sceneId, revision: base, operation: plan.operation }, command)
  if (receipt.type !== 'editStage') return invalid()
  if (!plan.commands.length) return receipt
  const revision = await submitCameraEdits(shared, plan.commands, base, signal)
  return { ...receipt, revision }
}
