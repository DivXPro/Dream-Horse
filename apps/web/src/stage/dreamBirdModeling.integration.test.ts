// @vitest-environment node

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Matrix4, Mesh } from 'three'
import { expect, test, vi } from 'vitest'
import { parseCameraAgentCommand, parseCameraAgentResult } from '@dreamloom/script-core/camera-agent'
import { appendEffect, box, decode, encode, initialSize } from '@camera-sdk/modeling/document'
import { applyEdits, inputHash } from '@camera-sdk/modeling/edits'
import { bindKernel, bindTopology, InvalidGeometry, patchStart } from '@camera-sdk/modeling/kernel'
import { referenceSelection } from '@camera-sdk/modeling/references'
import { emptyTopology, topologyShape } from '@camera-sdk/modeling/editable'
import { unpackEditableResult } from '@camera-sdk/modeling/editableBuffers'
import { editableParts } from '@camera-sdk/modeling/editableParts'
import { bindSolid, changeTogether } from '@camera-sdk/modeling/commands'
import { bindMesh } from '@camera-sdk/modeling/mesh'
import { snapshot as snapshotOperand } from '@camera-sdk/modeling/topology'
import { ModelingRuntime } from '@camera-sdk/modeling/runtime'
import { sourceDepth, sourceIssue, translatedSources } from '@camera-sdk/modeling/meshSources'
import { stageModeling, withModelingAccess } from './modelingAccess'

// Keep the actual SDK controllers, geometry evaluator and batch transaction coordinator.
// Only the surrounding Theatre editor and its keyframe state are absent in this fixture.
const transaction = vi.hoisted(() => vi.fn())
vi.mock('@dreamerbird/core', () => ({ getWorkbenchSync: () => ({ transaction }) }))
vi.mock('@camera-sdk/agent/propAccess', () => ({ isPropSequenced: () => false }))
vi.mock('@workbench-runtime', () => ({
  getProjectUserEditing: () => ({ readOnly: true, guard: () => () => false, onCancel: () => () => {} }),
}))

const workbench = dirname(createRequire(import.meta.url).resolve('@dreamerbird/workbench/package.json'))
const wasm = new WebAssembly.Module(readFileSync(join(workbench, 'dist/scene/modeling/kernel.wasm')))
const instance = new WebAssembly.Instance(wasm)
const solve = bindKernel(instance)
const edit = bindTopology(instance)

test('M26 reopens a 2.5.1 join without source IDs and restores both translated originals', () => {
  // Serialized with the published 2.5.1 kernel, meshParts and encode, before sourceId existed.
  const legacy = readFileSync(new URL('../../test/fixtures/join-2.5.1.json', import.meta.url), 'utf8').trim()
  const shape = decode(legacy)!
  expect(encode(shape)).toBe(legacy)
  expect(solve(initialSize, shape).indices).toHaveLength(72)
  expect(sourceDepth(shape.sources)).toBe(1)
  const placement = {
    modelingParams: initialSize, position: { x: 5, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
  }
  expect(sourceIssue(shape, { ...placement, scale: { x: 2, y: 1, z: 1 } }, undefined)).toBe('TRANSFORM_CHANGED')
  const parts = translatedSources(shape, placement, undefined, patchStart, undefined)!
  expect(parts.map(p => [p.key, p.position.x, p.sourceId])).toEqual([['door', 5, undefined], ['wall', 8, undefined]])
  const edited = applyEdits({ shape: decode(parts[0]!.document)!, size: parts[0]!.size },
    [{ op: 'setParam', id: 'box', field: 'width', value: 2 }])
  const reopened = decode(encode(edited.shape))!
  expect(solve(edited.size, reopened).positions[0]).toBe(-1)
})

test('M26 joined editable geometry retains material, UVs and vertex colors after save, reload and separation', () => {
  const panel = topologyShape({
    version: 1, generation: 3, nextId: 8,
    vertices: [
      { id: 1, position: [0, 0, 0], color: [0.25, 0.5, 1, 1], weights: [0.25, 0.75] },
      { id: 2, position: [1, 0, 0] }, { id: 3, position: [0, 1, 0] },
    ],
    edges: [
      { id: 4, vertices: [1, 2], seam: true }, { id: 5, vertices: [2, 3] }, { id: 6, vertices: [3, 1] },
    ],
    faces: [{
      id: 7, vertices: [1, 2, 3], material: 9, tags: ['front'],
      uv: [[0, 0], [1, 0], [0, 1]], colors: [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]],
    }],
  })
  const panelPacket = solve(initialSize, panel)
  const world = new Matrix4()
  const joined = editableParts([
    { packet: solve(initialSize), world, roles: [] },
    { packet: panelPacket, world: new Matrix4().makeTranslation(3, 0, 0), roles: [7] },
  ], 'join')!
  const saved = encode(joined.shapes[0]!)
  const packet = solve(initialSize, decode(saved)!)
  const parts = editableParts([{ packet, world, roles: [] }], 'loose')!
  expect(parts.shapes).toHaveLength(2)
  const mappedId = joined.remaps[1]!['7']
  const restored = parts.shapes.find(p => p.editable?.faces.some(f => f.id === mappedId))!
  const mesh = unpackEditableResult(solve(initialSize, decode(encode(restored))!).editable!).mesh
  expect(mesh.vertices[0]).toMatchObject({ position: [3, 0, 0], color: [0.25, 0.5, 1, 1], weights: [0.25, 0.75] })
  expect(mesh.edges[0]?.seam).toBe(true)
  const { material, tags, uv, colors } = panel.editable!.faces[0]!
  expect(mesh.faces).toMatchObject([{ id: mappedId, material, tags, uv, colors }])
})

test('M26 generated edge references survive reopening and resizing, and can be reselected after invalidation', () => {
  const edge = referenceSelection(solve(initialSize), [-0.5, 0, 0.5, 0.5, 0, 0.5])
  const fillet = appendEffect(box, { kind: 'fillet', ...edge, radius: 0.125, segments: 4 })
  const split = referenceSelection(solve(initialSize, fillet), [-0.5, 0, 0.375, 0.5, 0, 0.375])
  expect(split.refs).toHaveLength(2)
  const restored = decode(encode(appendEffect(fillet, { kind: 'split', ...split })))!
  const larger = { width: 2, height: 1, depth: 2 }
  const midpoint = [0, 0, 0.875]
  expect(referenceSelection(solve(larger, restored), midpoint).refs).toHaveLength(1)

  const changed = applyEdits({ shape: restored, size: initialSize },
    [{ op: 'setParam', id: 'op1', field: 'segments', value: 3 }])
  expect(() => solve(initialSize, changed.shape)).toThrow(expect.objectContaining({
    effectId: 'op2', detail: expect.stringMatching(/missing or ambiguous reference/i),
  }))
  const command = parseCameraAgentCommand({
    type: 'editStage', sceneId: 'scene-a', expectedRevision: 3, operation: {
      type: 'editModifiers', objectId: 'model:Desk', expectedInputHash: inputHash(changed),
      ops: [{ op: 'reselect', id: 'op2', anchors: split.anchors }],
    },
  })
  if (command.type !== 'editStage' || command.operation.type !== 'editModifiers') throw Error('Unexpected edit')
  const repaired = applyEdits(changed, command.operation.ops, ({ size, shape }) => solve(size, shape))
  expect(referenceSelection(solve(larger, repaired.shape), midpoint).refs).toHaveLength(1)
})

const outline = `panel = mesh()
  | vertex("a",0,0,0) | vertex("b",2,0,0) | vertex("c",2,1,0) | vertex("d",0,1,0)
  | polyline(["a","b","c","d"],closed=true,edges=["ab","bc","cd","da"])`
const edges = '"ab","bc","cd","da"'
const face = `${outline} | face(edges=[${edges}],name="door")`
const extrude = (params: string) => `${face}
result = panel | extrude(faces=["door"],${params})`

function recipe(code: string) {
  return appendEffect(box, { kind: 'recipe', code })
}

test.each(['mode="region",delta=[0,0,0.25]', 'mode="normal",distance=0.25', 'mode="individual",distance=0.25'])(
  'M27 Geometry Pipe produces a closed panel with %s', params => {
    const solid = solve(initialSize, recipe(extrude(params) + ' | validate(solid=true)'))
    expect(solid.indices).toHaveLength(36)
  },
)

test('M27 Geometry Pipe bridges segmented twisted loops and fills an offset grid', () => {
  const bridge = `${outline}
result = panel | duplicate(edges=[${edges}],offset=[0,0,2],prefix="top")
  | bridgeLoops(edges=[${edges},"topab","topbc","topcd","topda"],cuts=2,twist=-1)
  | face(vertices=["d","c","b","a"])
  | face(vertices=["topa","topb","topc","topd"]) | validate(solid=true)`
  expect(solve(initialSize, recipe(bridge)).indices).toHaveLength(84)
  const grid = `${outline}
result = panel | gridFill(edges=[${edges}],span=1,offset=-2) | solidify(0.1)`
  expect(solve(initialSize, recipe(grid)).indices).toHaveLength(36)
})

test('M27 bridges unequal loops from a validated Agent request and reopens the resulting faces', () => {
  const vertices = [[0,0,0], [1,0,0], [0,1,0], [0,0,2], [1,0,2], [1,1,2], [0,1,2]]
  const edges = [[1,2], [2,3], [3,1], [4,5], [5,6], [6,7], [7,4]]
  const { mesh } = edit({ mesh: emptyTopology(), expectedGeneration: 0, commands: [
    ...vertices.map(position => ({ op: 'createVertex' as const, position })),
    ...edges.map(vertices => ({ op: 'connect' as const, vertices })),
  ] })
  const command = parseCameraAgentCommand({
    type: 'editStage', sceneId: 'scene-a', expectedRevision: 4, operation: {
      type: 'editTopology', objectId: 'model:Frame', expectedGeneration: mesh.generation,
      expectedInputHash: inputHash({ shape: topologyShape(mesh), size: initialSize }),
      ops: [{ op: 'bridge', edges: mesh.edges.map(e => e.id), cuts: 1, twist: 0 }],
    },
  })
  if (command.type !== 'editStage' || command.operation.type !== 'editTopology') throw Error('Unexpected edit')
  const [op] = command.operation.ops
  if (op?.op !== 'bridge') throw Error('Expected bridge')
  const result = edit({ mesh, expectedGeneration: command.operation.expectedGeneration,
    commands: [{ op: op.op, edges: op.edges, cuts: op.cuts!, twist: op.twist! }] })
  expect(result.selection.faces).toHaveLength(8)
  expect(decode(encode(topologyShape(result.mesh)))?.editable).toEqual(result.mesh)
})

test('M27 intersection diagnostics retain stable face pairs through the camera result schema', () => {
  const vertices = [[0,0,0], [1,0,0], [0,1,0], [0.2,0.2,-1], [0.2,0.2,1], [0.9,0.2,0]]
  const { mesh } = edit({ mesh: emptyTopology(), expectedGeneration: 0, commands: [
    ...vertices.map(position => ({ op: 'createVertex' as const, position })),
    { op: 'fill', vertices: [1,2,3] }, { op: 'fill', vertices: [4,5,6] },
  ] })
  const { diagnostics } = edit({ mesh, expectedGeneration: mesh.generation, commands: [{ op: 'inspect' }] })
  const totals = { vertices: 6, edges: 6, faces: 2 }
  const result = parseCameraAgentResult({
    type: 'inspectModel', sceneId: 'scene-a', objectId: 'model:Wall', revision: 4,
    inputHash: inputHash({ shape: topologyShape(mesh), size: initialSize }), modifiers: [],
    stats: { ...totals, triangles: 2 }, topology: {
      generation: mesh.generation, offset: 0, totals, vertices: mesh.vertices, edges: mesh.edges, faces: mesh.faces, diagnostics,
    },
  })
  expect(result).toMatchObject({ topology: { diagnostics: {
    intersections: [mesh.faces.map(face => face.id)], incomplete: false, solid: false,
  } } })
})

test('M27 a repeated Boolean window cut does not remove more wall volume', () => {
  const size = { width: 4, height: 3, depth: 0.25 }
  const wall = new Mesh()
  const cutter = new Mesh()
  bindMesh(wall, solve(size))
  bindMesh(cutter, solve(initialSize))
  cutter.position.y = 1
  const cut = { kind: 'boolean', operation: 'difference', triangles: snapshotOperand(wall, cutter)! } as const
  const once = appendEffect(box, cut)
  const twice = appendEffect(once, cut)
  for (const shape of [once, twice]) {
    const report = solve(size, decode(encode(shape))!, { format: 'json' }).artifact!
    expect(JSON.parse(new TextDecoder().decode(report)).metrics.volume).toBeCloseTo(2.75)
  }
})

test('DreamBird 2.13 Agent Boolean edits replace tools, freeze live geometry and duplicate a disabled copy', () => {
  const target = new Mesh()
  const firstTool = new Mesh()
  const secondTool = new Mesh()
  bindMesh(target, solve(initialSize))
  bindMesh(firstTool, solve(initialSize))
  bindMesh(secondTool, solve(initialSize))
  firstTool.position.x = 0.5
  secondTool.position.x = 0.75
  const tools = new Map([
    ['Cutter', { mesh: firstTool, source: JSON.stringify(['Cutter', 'cutter-uid']) }],
    ['Other', { mesh: secondTool, source: JSON.stringify(['Other', 'other-uid']) }],
  ])
  const cutter = (input: { operand: string } | { source: string }) => {
    const key = 'operand' in input ? input.operand.slice('model:'.length) : JSON.parse(input.source)[0]
    const tool = tools.get(key)
    if (!tool) throw Error('Missing Boolean tool')
    return { source: tool.source, triangles: snapshotOperand(target, tool.mesh)! }
  }
  const command = parseCameraAgentCommand({
    type: 'editStage', sceneId: 'scene-a', expectedRevision: 3, operation: {
      type: 'editModifiers', objectId: 'model:Wall', expectedInputHash: inputHash({ shape: box, size: initialSize }),
      ops: [
        { op: 'boolean', id: 'op1', operand: 'model:Cutter', operation: 'difference', linked: true },
        { op: 'setBooleanOperand', id: 'op1', operand: 'model:Other', linked: true },
        { op: 'freeze', id: 'op1' },
        { op: 'duplicateModifier', id: 'op1', newId: 'op2' },
      ],
    },
  })
  if (command.type !== 'editStage' || command.operation.type !== 'editModifiers') throw Error('Unexpected edit')
  const edited = applyEdits({ shape: box, size: initialSize }, command.operation.ops, undefined, undefined, cutter)
  const reopened = decode(encode(edited.shape))!
  expect(reopened.effects).toMatchObject([
    { id: 'op1', kind: 'boolean', operation: 'difference', enabled: true },
    { id: 'op2', kind: 'boolean', operation: 'difference', enabled: false },
  ])
  for (const effect of reopened.effects ?? []) expect(effect).not.toHaveProperty('source')
  const report = solve(edited.size, reopened, { format: 'json' }).artifact!
  expect(JSON.parse(new TextDecoder().decode(report)).metrics.volume).toBeCloseTo(0.75, 5)
})

test('M27 inspect and hole repair preserve the preview input and reject stale generations', () => {
  const { mesh, diagnostics } = edit({ mesh: emptyTopology(), expectedGeneration: 0, commands: [
    ...[[0,0,0], [1,0,0], [0,1,0], [0,0,1]].map(position => ({ op: 'createVertex' as const, position })),
    ...[[1,3,2], [1,2,4], [2,3,4]].map(vertices => ({ op: 'fill' as const, vertices })),
  ] })
  const before = encode(topologyShape(mesh))
  expect(diagnostics.boundary).toHaveLength(3)
  const checked = edit({ mesh, expectedGeneration: mesh.generation, commands: [{ op: 'inspect' }] })
  expect(checked.mesh).toEqual(mesh)
  const commands = [{ op: 'fill' as const, edges: checked.diagnostics.boundary }]
  const preview = edit({ mesh, expectedGeneration: mesh.generation, commands })
  expect(preview.diagnostics).toMatchObject({ boundary: [], nonManifold: [], intersections: [], solid: true })
  expect(encode(topologyShape(mesh))).toBe(before)
  expect(() => edit({ mesh: preview.mesh, expectedGeneration: mesh.generation, commands })).toThrow(/stale generation/i)
})

test('a second invalid bevel cancels the prepared first object and allows a clean batch retry', async () => {
  const project = {} as Parameters<typeof withModelingAccess>[0]
  const runtime = new ModelingRuntime(stageModeling)
  vi.spyOn(runtime, 'evaluate').mockImplementation(async (_, size, _preview, shape) => solve(size, shape))
  const controllers = ['door', 'wall'].map(key => {
    const value = { modelingDocument: encode(box), modelingParams: initialSize }
    const obj = {
      address: { projectId: 'room', objectKey: key }, sheet: { project, sequence: { position: 0 } },
      value, props: { modelingDocument: value }, onValuesChange: () => () => {},
    } as unknown as Parameters<typeof bindSolid>[0]
    return bindSolid(obj, runtime, () => {}, () => {}, true, { shape: box, size: initialSize, mesh: solve(initialSize) })
  })
  const snapshot = () => controllers.map(c => ({
    revision: c.revision(), document: c.object.value.modelingDocument,
    hash: inputHash(c.read()), indices: Array.from(c.packet()!.indices),
  }))
  const before = snapshot()
  const batch = (amount: number) => changeTogether(controllers.map((controller, i) => ({
    controller, revision: before[i]!.revision, solid: {
      size: initialSize, shape: recipe(extrude('mode="region",delta=[0,0,0.25]') +
        ` | bevelEdges(edges=["ab","bc"],amount=${i ? amount : 0.05},segments=4,profile=0.5) | validate(solid=true)`),
    },
  })), true, () => true, () => {})
  try {
    await expect(batch(0.05)).resolves.toBe(false)
    const canceled = new AbortController()
    await withModelingAccess(project, canceled.signal, async () => {
      expect(controllers[0]!.canPaste()).toBe(false)
      const pending = batch(0.05)
      canceled.abort()
      await expect(pending).resolves.toBe(false)
    })
    const authorized = (amount: number) =>
      withModelingAccess(project, new AbortController().signal, () => batch(amount))
    await expect(authorized(2)).rejects.toThrow(InvalidGeometry)
    expect(transaction).not.toHaveBeenCalled()
    expect(snapshot()).toEqual(before)
    transaction.mockImplementation(write => write({
      set: (value: { modelingDocument: string }, document: string) => { value.modelingDocument = document },
    }))
    await expect(authorized(0.05)).resolves.toBe(true)
    expect(transaction).toHaveBeenCalledTimes(1)
    for (const { document, indices } of snapshot()) {
      expect(indices.length).toBeGreaterThan(36)
      expect(Array.from(solve(initialSize, decode(document)).indices)).toEqual(indices)
    }
  } finally {
    controllers.forEach(c => c.dispose())
    runtime.dispose()
  }
})
