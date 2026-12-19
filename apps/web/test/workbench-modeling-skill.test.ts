// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { parseCameraAgentCommand, parseCameraAgentResult } from '@dreamloom/script-core/camera-agent'
import { initialSolid } from '@camera-sdk/agent/commands/modeling'
import { applyEdits, inputHash } from '@camera-sdk/modeling/edits'
import { topologyFromPacket } from '@camera-sdk/modeling/editable'
import { parseScenePipe } from '@camera-sdk/agent/pipe/parser'
import { runScenePipe } from '@camera-sdk/agent/pipe/runner'
import type { Solid } from '@camera-sdk/modeling/document'
import { bindKernel, bindTopology } from '@camera-sdk/modeling/kernel'

const guide = readFileSync('../../packages/agent-runtime/agent-skills/system/camera-studio-production/references/modeling-27.md', 'utf8')
const scripts = Array.from(guide.matchAll(/\x60{3}pipe\n([\s\S]*?)\x60{3}/g), match => match[1]!)
const wasm = new WebAssembly.Module(readFileSync('node_modules/@dreamerbird/workbench/dist/scene/modeling/kernel.wasm'))
const instance = new WebAssembly.Instance(wasm)
const solve = bindKernel(instance)
const edit = bindTopology(instance)

test('Scene Pipe Skill examples generate real solids and knife paths in the installed ABI 25 kernel', async () => {
  // Stand in for the surrounding editor, keeping the SDK runner, modifier validation and WASM.
  const solids = new Map<string, Solid>()
  const registry = {
    async execute(name: string, input: { objectId: string; base: unknown; recipe: string; ops: unknown; expectedInputHash: string }) {
      if (name === 'modeling.capabilities' || name === 'objects.update') return {}
      if (name === 'modeling.create') {
        const objectId = 'model:' + solids.size
        const solid = initialSolid(input.base, input.recipe)
        expect(solve(solid.size, solid.shape).indices.length, input.recipe).toBeGreaterThan(0)
        solids.set(objectId, solid)
        return { objectId }
      }
      const solid = solids.get(input.objectId)!
      if (name === 'modeling.inspect') return { inputHash: inputHash(solid), modifiers: solid.shape.effects }
      if (name === 'modeling.apply') {
        expect(input.expectedInputHash).toBe(inputHash(solid))
        const changed = applyEdits(solid, input.ops, ({ size, shape }) => solve(size, shape))
        expect(solve(changed.size, changed.shape).indices.length).toBeGreaterThan(36)
        solids.set(input.objectId, changed)
        return {}
      }
      throw Error('Unexpected command ' + name)
    },
  } as unknown as Parameters<typeof runScenePipe>[0]
  const runtime = { revision: 5, assertCurrent() {}, assertRevision() {} } as Parameters<typeof runScenePipe>[1]
  const context = { signal: new AbortController().signal } as Parameters<typeof runScenePipe>[2]
  const sceneId = 'modeling-skill'
  for (const script of scripts) {
    parseCameraAgentCommand({ type: 'validatePipe', sceneId, script })
    const plan = await runScenePipe(registry, runtime, context, parseScenePipe(script), false)
    parseCameraAgentResult({ type: 'validatePipe', sceneId, ...plan })
    parseCameraAgentCommand({
      type: 'editStage', sceneId, expectedRevision: plan.revision, operation: { type: 'executePipe', script },
    })
    const result = await runScenePipe(registry, runtime, context, parseScenePipe(script), true, plan.revision)
    const { revision, ...receipt } = result
    parseCameraAgentResult({ type: 'editStage', sceneId, revision, operation: { type: 'executePipe', ...receipt } })
    if (result.objects.part) expect(solids.get(result.objects.part)?.shape.effects).toHaveLength(3)
    if (!result.objects.sample) continue
    const { size, shape } = solids.get(result.objects.sample)!
    const mesh = topologyFromPacket(solve(size, shape))
    const heights = new Map(mesh.vertices.map(v => [v.id, v.position[1]]))
    const top = mesh.faces.filter(f => f.vertices.every(id => heights.get(id) === 1))
    expect(top).toHaveLength(1)
    const open = edit({ mesh, expectedGeneration: mesh.generation, commands: [
      { op: 'delete', mode: 'onlyFaces', selection: { faces: [top[0]!.id] } },
    ] })
    expect(open.diagnostics.boundary).toHaveLength(4)
    const repaired = edit({ mesh: open.mesh, expectedGeneration: open.mesh.generation, commands: [
      { op: 'fill', edges: open.diagnostics.boundary },
    ] })
    expect(repaired.diagnostics).toMatchObject({ solid: true, boundary: [] })
  }
  expect(solids.size).toBe(10)
})
