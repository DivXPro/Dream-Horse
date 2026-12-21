import { CameraAgentError } from '@dreamloom/script-core'
import type { Tool } from 'ai'
import { expect, test, vi } from 'vitest'
import { buildAgentTools, createAgentApi, mcpCameraTimeoutMs } from '../src/index.js'
import { cameraStudioDirective } from '../src/agent/tools/camera-studio.js'

const execution = {
  agentApi: createAgentApi('drama-1', async () => { throw new Error('Unexpected API request') }),
  listAssets: async () => [],
  locale: 'zh-CN',
} as const

async function callTool(tools: Record<string, Tool>, name: string, input: unknown, abortSignal?: AbortSignal) {
  const execute = tools[name]?.execute
  if (!execute) throw new Error(`Missing tool ${name}`)
  return execute(input as never, {
    toolCallId: 'camera-tool',
    messages: [],
    context: {},
    ...(abortSignal ? { abortSignal } : {}),
  })
}

test('Camera Studio tools are assembled only when a host capability is supplied', () => {
  const headless = buildAgentTools(execution)
  const desktop = buildAgentTools({
    ...execution,
    cameraStudio: async () => { throw new Error('Unexpected Camera Studio call') },
  })

  expect(Object.keys(desktop).filter((name) => !(name in headless))).toEqual([
    'inspect_camera_studio',
    'get_camera_studio_action',
    'get_camera_studio_camera_path',
    'inspect_camera_studio_context',
    'inspect_camera_studio_model',
    'validate_camera_studio_pipe',
    'measure_camera_studio_seat_contact',
    'list_camera_studio_resources',
    'edit_camera_studio_stage',
    'add_camera_studio_camera',
    'update_camera_studio_camera',
    'activate_camera_studio_camera',
    'export_camera_studio_still',
    'export_camera_studio_video',
  ])
})


test.each([
  ['zh-CN', '复用同一个 assetId', '保留独立实例', '一件可独立摆放的静态物品', '两排桌子', '逐张摆放', '独立对象数'],
  ['en', 'Reuse the same assetId', 'keep the instances separate', 'one independently placeable static object', 'two rows of tables', 'place each table separately', 'count of distinct objects'],
] as const)('Camera Studio tools teach independent placements in %s', (locale, reuse, fallback, singleObject, layout, placement, readback) => {
  const tools = buildAgentTools({
    ...execution, locale,
    cameraStudio: async () => { throw new Error('Unexpected Camera Studio call') },
  })

  expect(tools.edit_camera_studio_stage?.description).toContain(reuse)
  expect(tools.edit_camera_studio_stage?.description).toContain(fallback)
  expect(tools.edit_camera_studio_stage?.description).toContain('createGroup')
  expect(tools.edit_camera_studio_stage?.description).toContain('transformGroup')
  expect(cameraStudioDirective(locale, false)).toContain(readback)
  expect(cameraStudioDirective(locale, false, true)).toContain(readback)
})

test('Camera Studio chat replies stay in plain language unless details are requested', () => {
  const zh = cameraStudioDirective('zh-CN', true)
  expect(zh).toContain('用自然语言简述完成了什么')
  expect(zh).toContain('仅在用户明确要求这些细节时提供')
  const en = cameraStudioDirective('en', false)
  expect(en).toContain('only when the user explicitly asks for those details')
})

test.each(['zh-CN', 'en'] as const)('routes character posing to its skill in %s on both hosts', (locale) => {
  for (const editorOnly of [false, true]) {
    expect(cameraStudioDirective(locale, true, editorOnly))
      .toMatch(/load_agent_skill[^\n]*camera-studio-character-posing/)
  }
})

test.each([
  { type: 'bindPath', objectId: 'model:Dancer', pathId: 'path:Orbit', orient: true },
  { type: 'deleteObject', objectId: 'model:Dancer' },
  { type: 'renameObject', objectId: 'model:Dancer', name: '舞者' },
  { type: 'transformGroup', groupId: 'audience-row', translation: { x: 2, y: 0, z: 0 } },
] as const)('sends the revision-guarded $type operation through the stage capability', async (operation) => {
  const input = {
    sceneId: 'scene-3d-1', expectedRevision: 5,
    operation,
  } as const
  const result = { type: 'editStage', sceneId: input.sceneId, operation: input.operation, revision: 6 } as const
  const executor = vi.fn(async () => result)
  const tools = buildAgentTools({ ...execution, cameraStudio: executor })

  expect(await callTool(tools, 'edit_camera_studio_stage', input)).toEqual(result)
  expect(executor).toHaveBeenCalledExactlyOnceWith({ type: 'editStage', ...input }, undefined)
  expect(tools.edit_camera_studio_stage?.metadata).toMatchObject({ impact: 'write' })
  expect(tools.list_camera_studio_resources?.metadata).toMatchObject({ impact: 'read' })
})

test('inspection can use the current scene and returns its identifiers', async () => {
  const cameraStudio = vi.fn(async () => ({
    type: 'inspect' as const,
    sceneId: 'scene-3d-1',
    name: 'Warehouse',
    revision: 3,
    activeCameraId: null,
    cameras: [],
  }))
  const tools = buildAgentTools({ ...execution, cameraStudio })

  expect(await callTool(tools, 'inspect_camera_studio', {})).toMatchObject({
    sceneId: 'scene-3d-1', revision: 3, cameras: [],
  })
  expect(cameraStudio).toHaveBeenCalledExactlyOnceWith({ type: 'inspect' }, undefined)
  expect(tools.inspect_camera_studio?.metadata).toMatchObject({ impact: 'read' })
})

test('rejects a group edit receipt for a different group', async () => {
  const input = {
    sceneId: 'scene-3d-1', expectedRevision: 5,
    operation: { type: 'deleteGroup', groupId: 'audience' },
  }
  const cameraStudio = vi.fn(async () => ({
    type: 'editStage' as const, sceneId: input.sceneId, revision: 6,
    operation: { type: 'deleteGroup' as const, groupId: 'orchestra' },
  }))
  const tools = buildAgentTools({ ...execution, cameraStudio })

  expect(await callTool(tools, 'edit_camera_studio_stage', input)).toMatchObject({ error: { code: 'COMMAND_FAILED' } })
})

test('a desktop agent finds an existing stage in the drama and opens it for the requested roll', async () => {
  const sceneId = 'stage_farm'
  const rollId = 'proll_farm'
  const target = { sceneId, rollId, episodeId: 'episode_farm', scriptSceneId: 'scene_farm', name: 'Farmyard' }
  const fetchRoute = vi.fn(async () => Response.json({ scenes: [{ id: sceneId, name: target.name, revision: 1 }] }))
  const executeScript = vi.fn(async () => target)
  const cameraStudio = vi.fn(async () => ({ type: 'openProductionStage' as const, ...target, background: true }))
  const tools = buildAgentTools({ ...execution, agentApi: createAgentApi('drama-1', fetchRoute), executeScript, cameraStudio })

  expect(await callTool(tools, 'list_camera_studio_scenes', {})).toMatchObject({ scenes: [{ sceneId, name: target.name }] })
  expect(await callTool(tools, 'open_camera_studio_for_roll', { sceneId, rollId })).toMatchObject(target)
  expect(fetchRoute).toHaveBeenCalledWith('/api/dramas/drama-1/scenes3d', { method: 'GET' })
  expect(executeScript).toHaveBeenCalledWith('attach_production_stage', { rollId, stage: { id: sceneId, name: target.name } })
  expect(cameraStudio).toHaveBeenCalledWith({ type: 'openProductionStage', ...target, background: true }, undefined)
})

test.each([
  ['desktop', false],
  ['web', true],
] as const)('the %s Agent finds a named base scene, duplicates it, and opens the returned copy', async (_platform, editorOnly) => {
  const source = { id: 'stage_base', name: '码头基础场景' }
  const copy = { id: 'stage_copy', name: '码头雨夜', sourceSceneId: source.id }
  const root = '/api/dramas/drama-1/scenes3d'
  const scenes = [source]
  const fetchRoute = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === root && init?.method === 'GET') return Response.json({ scenes })
    if (path === `${root}/${source.id}/duplicate` && init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toEqual({ name: copy.name, inheritProtocol: true })
      scenes.push(copy)
      return Response.json({ scene: copy }, { status: 201 })
    }
    throw new Error(`Unexpected request ${path}`)
  })
  const executeScript = vi.fn()
  const opened = { type: 'openStage', sceneId: copy.id, name: copy.name, background: true } as const
  const cameraStudio = vi.fn(async () => opened)
  const tools = buildAgentTools({
    ...execution, agentApi: createAgentApi('drama-1', fetchRoute), executeScript, cameraStudio,
    cameraStudioEditorOnly: editorOnly,
  })

  expect(await callTool(tools, 'list_camera_studio_scenes', {})).toEqual({ scenes: [{ sceneId: source.id, name: source.name }] })
  const duplicate = await callTool(tools, 'duplicate_camera_studio_scene', { sourceSceneId: source.id, name: copy.name })
  expect(duplicate).toEqual({ sceneId: copy.id, sourceSceneId: source.id, name: copy.name })
  expect(await callTool(tools, 'open_camera_studio_scene', { sceneId: copy.id })).toEqual(opened)
  expect(cameraStudio).toHaveBeenCalledExactlyOnceWith({ type: 'openStage', sceneId: copy.id, background: true }, undefined)
  expect(executeScript).not.toHaveBeenCalled()
  expect('open_camera_studio_for_roll' in tools).toBe(!editorOnly)
  expect('export_camera_studio_still' in tools).toBe(!editorOnly)
  expect('export_camera_studio_video' in tools).toBe(!editorOnly)
})

test('saves the rendered file and its roll attachment in a single scoped business request', async () => {
  const target = { sceneId: 'stage', rollId: 'roll', episodeId: 'episode', scriptSceneId: 'scene' }
  const receipt = { rollId: 'roll', assetId: 'asset', nodeId: 'image:still' }
  const signal = new AbortController().signal
  const fetchRoute = vi.fn(async (_path: string, _init?: RequestInit) => Response.json(receipt))
  const tools = buildAgentTools({
    ...execution, agentApi: createAgentApi('drama-1', fetchRoute),
    executeScript: async () => { throw new Error('The export must reach the server in one piece') },
    cameraStudio: async (_command, _signal, save) => ({
      type: 'exportStill', status: 'saved', sceneId: target.sceneId,
      production: await save!(target, { kind: 'image', fileName: 'still.png', mimeType: 'image/png', data: new ArrayBuffer(4) }, signal),
    }),
  })
  expect(await callTool(tools, 'export_camera_studio_still', { sceneId: 'stage', rollId: 'roll' }))
    .toMatchObject({ status: 'saved', production: receipt })
  expect(fetchRoute).toHaveBeenCalledTimes(1)
  const [path, init] = fetchRoute.mock.calls[0]!
  const url = new URL(path, 'http://system.local')
  expect(url.pathname).toBe('/api/dramas/drama-1/agent/camera-exports')
  expect(Object.fromEntries(url.searchParams)).toEqual({ ...target, kind: 'image' })
  expect(init).toMatchObject({ method: 'POST', signal })
  expect((init?.body as FormData).get('file')).toMatchObject({ name: 'still.png', size: 4 })
})

test.each([
  ['add_camera_studio_camera', {}],
  ['update_camera_studio_camera', { objectId: 'camera:1', position: { x: 1, y: 2, z: 3 } }],
  ['activate_camera_studio_camera', { objectId: 'camera:1' }],
  ['export_camera_studio_still', {}],
  ['export_camera_studio_video', {}],
])('%s requires an explicit sceneId before invoking the desktop', async (name, input) => {
  const cameraStudio = vi.fn(async () => { throw new Error('Unexpected Camera Studio call') })
  const tools = buildAgentTools({ ...execution, cameraStudio })
  await expect(callTool(tools, name, input)).rejects.toThrow(/sceneId/)
  expect(cameraStudio).not.toHaveBeenCalled()
})

test('export forwards the selected scene and reports cancellation through a structured result', async () => {
  const cameraStudio = vi.fn(async () => ({
    type: 'exportVideo' as const,
    sceneId: 'scene-3d-1',
    status: 'canceled' as const,
  }))
  const tools = buildAgentTools({ ...execution, cameraStudio })
  const signal = new AbortController().signal
  const input = { sceneId: 'scene-3d-1', cameraId: 'camera:2', range: { startMs: 0, endMs: 1000 } }

  expect(await callTool(tools, 'export_camera_studio_video', input, signal)).toEqual({
    type: 'exportVideo', sceneId: 'scene-3d-1', status: 'canceled',
  })
  expect(cameraStudio).toHaveBeenCalledExactlyOnceWith({ type: 'exportVideo', ...input }, signal)
  expect(tools.export_camera_studio_video?.metadata).toMatchObject({ impact: 'write' })
})

test('export results never include a destination path or media bytes', async () => {
  const cameraStudio = async () => ({
    type: 'exportStill' as const,
    sceneId: 'scene-3d-1',
    status: 'saved' as const,
    fileName: '/Users/local/private/shot.png',
    data: new Uint8Array([137, 80, 78, 71]),
  })
  const tools = buildAgentTools({ ...execution, cameraStudio })

  expect(await callTool(tools, 'export_camera_studio_still', { sceneId: 'scene-3d-1' })).toEqual({
    error: { code: 'COMMAND_FAILED', message: '摄影棚操作失败。' },
  })
})

test('unexpected desktop errors become a localized failure without leaking native details', async () => {
  const cameraStudio = async () => { throw new Error('permission denied for /Users/local/private/shot.png') }
  const tools = buildAgentTools({ ...execution, cameraStudio })
  const output = await callTool(tools, 'export_camera_studio_still', { sceneId: 'scene-3d-1' })

  expect(output).toMatchObject({ error: { code: 'COMMAND_FAILED', message: expect.stringContaining('摄影棚') } })
  expect(JSON.stringify(output)).not.toContain('/Users/local')
})

test('Scene Pipe exposes read-only preflight and revision-checked edits through the host', async () => {
  const sceneId = 'scene-1'
  const script = 'part = solid("result = box(1, 1, 1)")'
  const plan = { sceneId, steps: 1, assetIds: [], revision: 4 }
  const receipt = { type: 'executePipe', steps: 1, assetIds: [], objects: { part: 'model:Box' }, stripIds: [], clipIds: [], jobIds: [] } as const
  const host = vi.fn().mockResolvedValueOnce({ ...plan, type: 'validatePipe' })
    .mockResolvedValueOnce({ type: 'editStage', sceneId, revision: 5, operation: receipt })
  const tools = buildAgentTools({ ...execution, cameraStudio: host })
  expect(await callTool(tools, 'validate_camera_studio_pipe', { sceneId, script })).toMatchObject(plan)
  const input = { sceneId, expectedRevision: 4, operation: { type: 'executePipe', script } }
  expect(await callTool(tools, 'edit_camera_studio_stage', input)).toMatchObject({ revision: 5, operation: receipt })
  expect(host.mock.calls[1]?.[0]).toEqual({ ...input, type: 'editStage' })
})

test('context and generation-checked topology commands use the scoped host', async () => {
  const sceneId = 'scene-1'
  const context = { type: 'inspectContext', sceneId, region: 'viewport', mode: 'mesh', tool: null,
    selectionCount: 1, busy: false, operators: ['mesh.slide'], topologyOperations: ['slide'] }
  const operation = { type: 'editTopology', objectId: 'model:A', expectedGeneration: 3, expectedInputHash: 'hash',
    ops: [{ op: 'slide', selection: { vertices: [13] }, factor: 0.2 }] }
  const host = vi.fn().mockResolvedValueOnce(context).mockResolvedValueOnce({
    type: 'editStage', sceneId, revision: 6, operation: { ...operation, generation: 4, inputHash: 'new',
      stats: { vertices: 3, edges: 3, faces: 1, triangles: 1 } },
  })
  const tools = buildAgentTools({ ...execution, cameraStudio: host })
  expect(await callTool(tools, 'inspect_camera_studio_context', { sceneId })).toMatchObject(context)
  const input = { sceneId, expectedRevision: 5, operation }
  expect(await callTool(tools, 'edit_camera_studio_stage', input)).toMatchObject({ operation: { generation: 4 } })
  await expect(callTool(tools, 'edit_camera_studio_stage', { ...input, operation: { ...operation, expectedGeneration: undefined } })).rejects.toThrow()
  expect(host).toHaveBeenCalledTimes(2)
})

test('Scene Pipe preserves context checks and motion output through Agent IPC', async () => {
  const sceneId = 'scene-1'
  const context = { region: 'viewport', mode: 'object', tool: null, selectionCount: 1, busy: false, operators: [] }
  const plan = { steps: 3, assetIds: [], context }
  const motion = [{ tool: 'contacts', data: { contacts: [{ contactId: 'hand', startMs: 100 }] } }]
  const receipt = { ...plan, type: 'executePipe', objects: {}, stripIds: [], clipIds: [], jobIds: [], motion }
  const host = vi.fn().mockResolvedValueOnce({ ...plan, revision: 5, sceneId, type: 'validatePipe' })
    .mockResolvedValueOnce({ sceneId, type: 'editStage', revision: 5, operation: receipt })
  const tools = buildAgentTools({ ...execution, cameraStudio: host })
  const script = 'require_context(mode="object")\nactor = object("model:Actor")\nactor | list_contacts()'
  expect(await callTool(tools, 'validate_camera_studio_pipe', { sceneId, script })).toMatchObject({ context })
  expect(await callTool(tools, 'edit_camera_studio_stage', { sceneId, expectedRevision: 5,
    operation: { type: 'executePipe', script } })).toMatchObject({ operation: { motion, context } })
})

test('a batch receipt must match the requested mesh order', async () => {
  const sceneId = 'scene-1'
  const targets = ['model:A', 'model:B'].map(objectId => ({ objectId, expectedGeneration: 3, expectedInputHash: 'hash',
    ops: [{ op: 'dissolve', edges: [2] }] }))
  const results = targets.map(({ objectId }) => ({ objectId, inputHash: 'new', generation: 4, warnings: [],
    stats: { vertices: 4, edges: 4, faces: 1, triangles: 2 }, selection: {}, remap: {},
    diagnostics: { solid: false, boundary: [1], nonManifold: [] } }))
  const reply = { type: 'editStage', sceneId, revision: 6 }
  const host = vi.fn().mockResolvedValueOnce({ ...reply, operation: { type: 'editMeshes', results } })
    .mockResolvedValueOnce({ ...reply, operation: { type: 'editMeshes', results: [...results].reverse() } })
  const tools = buildAgentTools({ ...execution, cameraStudio: host })
  const run = () => callTool(tools, 'edit_camera_studio_stage', { sceneId, expectedRevision: 5, operation: { type: 'editMeshes', targets } })
  expect(await run()).toMatchObject({ operation: { results } })
  expect(await run()).toMatchObject({ error: { code: 'COMMAND_FAILED' } })
})

test('the Agent receives the failing Pipe step and its validation reason', async () => {
  const pipe = { code: 'INVALID_ARGUMENT', message: 'Pipe 1:38 未知参数 opacityTypo', line: 1, column: 38, command: 'material' }
  const tools = buildAgentTools({ ...execution, cameraStudio: async () => { throw new CameraAgentError('INVALID_STAGE_EDIT', pipe) } })
  const script = 'a = solid("result = box(1, 2, 3)") | material("#ffffff", opacityTypo=0.3)'
  expect(await callTool(tools, 'validate_camera_studio_pipe', { sceneId: 'stage', script }))
    .toMatchObject({ error: { code: 'INVALID_STAGE_EDIT', pipe } })
})

test.each(['zh-CN', 'en'] as const)('models retain nested provenance and incomplete diagnostics in %s', async locale => {
  const sceneId = 'scene-1'
  const objectId = 'model:Wall'
  const view = {
    type: 'inspectModel', sceneId, objectId, revision: 5, inputHash: 'hash', modifiers: [],
    stats: { vertices: 8, edges: 12, faces: 6, triangles: 12 },
    placementId: 'wall', sourceId: 'wall-geo',
    sources: { depth: 2, units: 3, parts: [{ key: 'frame', sourceId: 'frame-geo' }], issue: 'SOURCE_CHANGED' },
    topology: { generation: 3, offset: 0, totals: { vertices: 8, edges: 12, faces: 6 },
      vertices: [], edges: [], faces: [],
      diagnostics: { solid: false, boundary: [], nonManifold: [], intersections: [[3, 5]], incomplete: true } },
  }
  const tools = buildAgentTools({ ...execution, locale, cameraStudio: vi.fn().mockResolvedValue(view) })
  expect(await callTool(tools, 'inspect_camera_studio_model', { sceneId, objectId, topology: true })).toEqual(view)
  expect(tools.inspect_camera_studio_context?.description).toContain('modeling.capabilities')
  expect(tools.inspect_camera_studio_context?.description).toContain(locale === 'en' ? 'free roam' : '自由漫游')
  expect(tools.edit_camera_studio_stage?.description).toContain('modeling.applyMulti')
  expect(tools.edit_camera_studio_stage?.description).toContain('setBooleanOperand')
  expect(tools.edit_camera_studio_stage?.description).toContain('duplicateModifier')
  expect(tools.inspect_camera_studio_model?.description).toContain('linked')
  expect(tools.validate_camera_studio_pipe?.description).toContain('meshKnife')
  expect(cameraStudioDirective(locale, true, true)).toContain('focus')
  expect(cameraStudioDirective(locale, false)).toContain('Scene Pipe')
})


test('MCP reserves modeling time only for the registered camera tools', () => {
  const timeout = (name: string) => mcpCameraTimeoutMs({ method: 'tools/call', params: { name } })
  expect(timeout('edit_camera_studio_stage')).toBeGreaterThan(120_000)
  expect(timeout('inspect_camera_studio_model')).toBeGreaterThan(120_000)
  expect(mcpCameraTimeoutMs({ method: 'tools/list' })).toBe(30_000)
  expect(timeout('export_camera_studio_video')).toBeUndefined()
  expect(timeout('list_props')).toBeUndefined()
})
