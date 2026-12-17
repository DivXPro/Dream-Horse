// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { parseCameraAgentCommand, parseCameraAgentResult } from '@dreamloom/script-core'
import { parseScenePipe } from '@camera-sdk/agent/pipe/parser'
import { runScenePipe } from '@camera-sdk/agent/pipe/runner'

const guide = readFileSync('../../packages/agent-runtime/agent-skills/system/camera-studio-production/references/workbench-24.md', 'utf8')
const scripts = Array.from(guide.matchAll(/\x60{3}pipe\n([\s\S]*?)\x60{3}/g), match => match[1]!)

test('the installed DreamBird parser and planner accept both 2.4 Skill examples', async () => {
  expect(scripts).toHaveLength(2)
  const sceneId = 'stage1'
  const execute = vi.fn(async (name: string) => {
    if (name === 'modeling.capabilities') return {}
    if (name === 'objects.get') return { id: 'model:Actor' }
    if (name.startsWith('motion.')) return { revision: 5, data: { sampled: true } }
    throw Error('Unexpected command ' + name)
  })
  const registry = { execute } as unknown as Parameters<typeof runScenePipe>[0]
  const runtime = { revision: 5, assertCurrent() {}, assertRevision(n: number) { expect(n).toBe(5) } } as Parameters<typeof runScenePipe>[1]
  const context = { signal: new AbortController().signal } as Parameters<typeof runScenePipe>[2]
  for (const script of scripts) {
    const plan = await runScenePipe(registry, runtime, context, parseScenePipe(script), false)
    expect(parseCameraAgentResult({ type: 'validatePipe', sceneId, ...plan })).toMatchObject({ revision: 5 })
  }
  expect(execute.mock.calls.map(([name]) => name)).toEqual(['modeling.capabilities', 'modeling.capabilities', 'modeling.capabilities', 'objects.get'])
  const script = scripts[1]!
  parseCameraAgentCommand({ type: 'editStage', sceneId, expectedRevision: 5, operation: { type: 'executePipe', script } })
  const { revision, ...receipt } = await runScenePipe(registry, runtime, context, parseScenePipe(script), true, 5)
  parseCameraAgentResult({ type: 'editStage', sceneId, revision, operation: { type: 'executePipe', ...receipt } })
  expect(receipt.motion?.map(({ tool }) => tool)).toEqual(['status', 'contacts', 'trajectory'])
})
