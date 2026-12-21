// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, test, vi } from 'vitest'
import { applySharedEdits, bindEdit, type EditCommand } from '@dreamerbird/workbench/collaboration'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { boxDocument } from '@camera-sdk/modeling/document.js'
import { inputHash } from '@camera-sdk/modeling/edits.js'
import type { CameraAgentCommand } from '@dreamloom/script-core'
import { editSharedModeling } from './sharedAgentModeling.js'

vi.mock('@dreamerbird/workbench/collaboration/kernel.wasm?init', () => ({
  default: async () => new WebAssembly.Instance(new WebAssembly.Module(
    readFileSync(createRequire(import.meta.url).resolve('@dreamerbird/workbench/collaboration/kernel.wasm')),
  )),
}))
vi.mock('./sharedCameraAgent.js', () => ({
  sharedCameraSnapshot: (shared: Fixture) => shared,
  submitCameraEdits: async (shared: Fixture, commands: EditCommand[], base: number) => {
    expect(base).toBe(shared.revision)
    shared.state = applySharedEdits(shared.state, commands.map(c => bindEdit(c.uid, c)), { models: new Set(['builtin']) }).state
    return ++shared.revision
  },
}))

type Fixture = { state: unknown; revision: number }
type Edit = Extract<CameraAgentCommand, { type: 'editStage' }>
function setup() {
  const entries = ['A', 'B'].map((key, x) => ({ key, position: { x: x * 2, y: 0, z: 0 }, procedural: { uid: key, schema: 1 } }))
  const fixture = { client: { view: () => ({ status: { canEdit: true } }) }, revision: 0, state: { sheetsById: { Scene: { staticOverrides: { byObject: {
    Placements: { list: JSON.stringify(entries) },
    A: { modelingDocument: boxDocument }, B: { modelingDocument: boxDocument },
  } } } } } as unknown }
  const read = () => readScene(fixture.state)
  const ref = (uid: string) => ({
    objectId: ('model:' + uid) as `model:${string}`, expectedGeneration: 0, expectedInputHash: inputHash(read().items.get(uid)!.solid!),
  })
  const run = async (operation: Edit['operation']) => {
    const result = await editSharedModeling(fixture as never, {
      type: 'editStage', sceneId: 'stage', expectedRevision: fixture.revision, operation,
    }, new AbortController().signal, { objects: { get: async () => ({ mounted: true }) } } as never)
    if (result.type !== 'editStage') throw new Error('Expected stage receipt')
    return result.operation
  }
  return { fixture, run, read, ref }
}

test('creates a positioned mesh, then returns kernel selection and next hash for a polyline', async () => {
  const { run, read } = setup()
  const create = await run({ type: 'createMesh', name: 'Sketch', position: { x: 3, y: 1, z: 2 } })
  if (create.type !== 'createMesh') throw new Error('Expected mesh')
  const item = [...read().items.values()].find(item => item.key === 'Sketch')!
  expect(item.position).toEqual([3, 1, 2])
  const receipt = await run({ type: 'editTopology', objectId: create.objectId, expectedGeneration: 0, expectedInputHash: create.inputHash,
    ops: [{ op: 'polyline', points: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], closed: true }] })
  expect(receipt).toMatchObject({
    selection: { vertices: [1, 2, 3] }, generation: 1, stats: { vertices: 3 }, inputHash: inputHash(read().items.get(item.uid)!.solid!),
  })
})

test('rejects stale targets before any commit and applies the full batch in one revision', async () => {
  const { run, ref, fixture } = setup()
  const targets = ['A', 'B'].map(uid => ({ ...ref(uid), ops: [{ op: 'createVertex' as const, position: [3, 3, 3] }] }))
  for (const mismatch of [{ expectedGeneration: 2 }, { expectedInputHash: 'stale' }]) {
    await expect(run({ type: 'editMeshes', targets: [targets[0]!, { ...targets[1]!, ...mismatch }] }))
      .rejects.toMatchObject({ code: 'REVISION_CONFLICT', pipe: { targetIndex: 1 } })
    expect(fixture.revision).toBe(0)
  }
  expect(await run({ type: 'editMeshes', targets })).toMatchObject({
    results: [{ objectId: 'model:A', generation: 1 }, { objectId: 'model:B', generation: 1 }],
  })
  expect(fixture.revision).toBe(1)
})

test('updates modifiers, joins and separates original sources with usable model IDs', async () => {
  const { run, read, ref } = setup()
  const result = await run({ type: 'editModifiers', objectId: 'model:A', expectedInputHash: ref('A').expectedInputHash,
    ops: [{ op: 'setParam', id: 'box', field: 'width', value: 1.25 }] })
  expect(result).toMatchObject({ inputHash: ref('A').expectedInputHash, stats: { triangles: 12 } })
  await run({ type: 'editTopology', ...ref('A'), ops: [{ op: 'join', targets: [ref('B')] }] })
  expect(read().items.size).toBe(1)
  expect(await run({ type: 'editTopology', ...ref('A'), ops: [{ op: 'separate', mode: 'sources' }] }))
    .toMatchObject({ created: ['model:B'] })
})

test('applies shared Boolean tool replacement, freeze and disabled duplication in one checked edit', async () => {
  const { run, read, ref, fixture } = setup()
  const receipt = await run({
    type: 'editModifiers', objectId: 'model:A', expectedInputHash: ref('A').expectedInputHash,
    ops: [
      { op: 'boolean', id: 'op1', operand: 'model:B', operation: 'difference', linked: true },
      { op: 'setBooleanOperand', id: 'op1', operand: 'model:B', linked: true },
      { op: 'freeze', id: 'op1' },
      { op: 'duplicateModifier', id: 'op1', newId: 'op2' },
    ],
  })
  expect(receipt).toMatchObject({ inputHash: expect.any(String), stats: { triangles: 12 } })
  expect(fixture.revision).toBe(1)
  const effects = read().items.get('A')!.solid!.shape.effects ?? []
  expect(effects).toMatchObject([
    { id: 'op1', kind: 'boolean', operation: 'difference', enabled: true },
    { id: 'op2', kind: 'boolean', operation: 'difference', enabled: false },
  ])
  for (const effect of effects) expect(effect).not.toHaveProperty('source')
})

test('transforms collection members around their center in world space, including rotation and scale', async () => {
  const { run, fixture, read } = setup()
  fixture.state = applySharedEdits(fixture.state, [bindEdit('collection:pair', { operation: 'collection', args: ['create', 'Pair', ['A', 'B']] })]).state
  await run({ type: 'transformGroup', groupId: 'pair', translation: { x: 3, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: Math.PI / 2 }, scale: 2 })
  const a = read().items.get('A')!
  expect(a.position[0]).toBeCloseTo(4)
  expect(a.position[1]).toBeCloseTo(-2)
  expect(a.props.scale).toEqual({ x: 2, y: 2, z: 2 })
  expect(read().items.get('B')!.position[1]).toBeCloseTo(2)
  expect(fixture.revision).toBe(1)
})

vi.mock('@dreamerbird/core', async importOriginal => ({
  ...await importOriginal<typeof import('@dreamerbird/core')>(),
  privateAPI: () => ({ subUnitsPerUnit: 24 }), val: () => 10,
}))
vi.mock('@camera-sdk/videoExport/previsExporter.js', () => ({
  withExactFrame: async (_context: unknown, _sequence: unknown, time: number, frame: number, _signal: unknown, capture: () => unknown) => {
    expect([time, frame]).toEqual([500, 12])
    return capture()
  },
}))
test('bakes a closed body into a reusable project asset and deduplicates a retry', async () => {
  const { registerExportRenderContext } = await import('@camera-sdk/videoExport/exportRenderContext.js')
  const { registerSolid } = await import('@camera-sdk/modeling/output.js')
  const { bindMesh } = await import('@camera-sdk/modeling/mesh.js')
  const { bindKernel } = await import('@camera-sdk/modeling/kernel.js')
  const { default: init } = await import('@dreamerbird/workbench/collaboration/kernel.wasm?init')
  const { Scene, Mesh, MeshStandardMaterial, BufferGeometry } = await import('three')
  const { fixture, read, run } = setup()
  const scene = new Scene()
  const mesh = new Mesh(new BufferGeometry(), new MeshStandardMaterial())
  const solid = read().items.get('A')!.solid!
  bindMesh(mesh, bindKernel(await init())(solid.size, solid.shape))
  const unregister = registerSolid(scene, 'A', {
    id: 'A', mesh, controller: { object: { address: { projectId: 'stage:stage' }, sheet: { sequence: { pointer: {} } } } } as never,
  })
  const restore = registerExportRenderContext({ scene } as never)
  try {
    const op = { type: 'bakeModel', objectId: 'model:A', name: 'Cast', frame: 12 } as const
    const receipt = await run(op)
    if (receipt.type !== 'bakeModel') throw new Error('Expected baked model')
    expect(receipt.assetId).toMatch(/^model-/)
    expect(await run(op)).toEqual(receipt)
    expect(fixture.revision).toBe(1)
    fixture.state = applySharedEdits(fixture.state, [bindEdit('copy', {
      operation: 'place_model', args: [receipt.assetId, [1, 2, 3]], options: { name: 'Cast' },
    })], { models: new Set(['builtin']) }).state
    expect(read().items.get('copy')?.position).toEqual([1, 2, 3])
  } finally {
    unregister()
    restore()
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
})

test('separates a generated face by its inspected topology ID in a single transaction', async () => {
  const { run, ref, read, fixture } = setup()
  const { bindKernel } = await import('@camera-sdk/modeling/kernel.js')
  const { topologyFromPacket } = await import('@camera-sdk/modeling/editable.js')
  const { default: init } = await import('@dreamerbird/workbench/collaboration/kernel.wasm?init')
  const solid = read().items.get('A')!.solid!
  const mesh = topologyFromPacket(bindKernel(await init())(solid.size, solid.shape))
  const receipt = await run({ type: 'editTopology', ...ref('A'), ops: [{ op: 'separate', selection: { faces: [mesh.faces[0]!.id] } }] })
  expect(receipt).toMatchObject({ created: ['model:A 1'] })
  expect(fixture.revision).toBe(1)
  expect(read().items.get('A')!.solid!.shape.editable!.faces).toHaveLength(mesh.faces.length - 1)
})

test('checks linked modifier hashes against the live operand stamp and removes a link safely', async () => {
  const { registerExportRenderContext } = await import('@camera-sdk/videoExport/exportRenderContext.js')
  const { registerSolid } = await import('@camera-sdk/modeling/output.js')
  const { registerBody, resolveLinks } = await import('@camera-sdk/modeling/topology.js')
  const { hashString } = await import('@camera-sdk/assetLibrary/hash.js')
  const { bindMesh } = await import('@camera-sdk/modeling/mesh.js')
  const { bindKernel } = await import('@camera-sdk/modeling/kernel.js')
  const { default: init } = await import('@dreamerbird/workbench/collaboration/kernel.wasm?init')
  const { configureSharedModeling } = await import('@dreamerbird/workbench/collaboration')
  const { Scene, Mesh, BufferGeometry, MeshStandardMaterial } = await import('three')
  const { fixture, read, run, ref } = setup()
  const instance = await init()
  configureSharedModeling(instance)
  const modifier = { kind: 'constraint', enabled: true, id: 'op1', axis: 'X', mode: 'above', gap: 0.25, relativeTo: 'B' }
  fixture.state = applySharedEdits(fixture.state, [bindEdit('A', {
    operation: 'modeling', args: [JSON.stringify([{ op: 'append', modifier }])],
  })]).state
  const scene = new Scene()
  const mesh = new Mesh(new BufferGeometry(), new MeshStandardMaterial())
  const tool = new Mesh(new BufferGeometry(), new MeshStandardMaterial())
  tool.position.x = 2
  const a = read().items.get('A')!.solid!
  const b = read().items.get('B')!.solid!
  bindMesh(tool, bindKernel(instance)(b.size, b.shape))
  const unregister = registerSolid(scene, 'A', {
    id: 'A', mesh, controller: { object: { address: { projectId: 'stage:stage' } } } as never,
  })
  const release = registerBody(scene, { key: 'B', mesh: tool, id: JSON.stringify(['B', 'B']), ready: () => true, shape: () => b.shape })
  const restore = registerExportRenderContext({ scene } as never)
  try {
    const { stamp } = resolveLinks(scene, mesh, a.shape, false)
    const expectedInputHash = hashString(inputHash(a) + ':' + stamp)
    const receipt = await run({ type: 'editModifiers', objectId: 'model:A', expectedInputHash, ops: [{ op: 'remove', id: 'op1' }] })
    expect(receipt).toMatchObject({ inputHash: ref('A').expectedInputHash })
  } finally {
    unregister()
    release()
    restore()
    for (const body of [mesh, tool]) {
      body.geometry.dispose()
      body.material.dispose()
    }
  }
})
