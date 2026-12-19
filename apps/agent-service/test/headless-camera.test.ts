import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fastifyStatic from '@fastify/static'
import { createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import { AgentSessionsStore } from '@dreamloom/server/src/agent/sessions.js'
import { LOCAL_USER_ID } from '@dreamloom/server/src/identity.js'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
import { registerDrama } from '@dreamloom/server/src/tenancy.js'
import { expect, test } from 'vitest'
import { createHeadlessCamera } from '../src/headless-camera.js'
import { buildAgentService } from '../src/runtime.js'

// This suite needs the production Web bundle and a Chromium executable.
test.runIf(process.env.DREAMLOOM_TEST_WEB_DIST === '1')('MCP edits a bound scene in headless Chromium and reopens its saved modifiers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dreamloom-mcp-camera-'))
  const keys = generateKeyPairSync('ed25519')
  const sign = createAgentDelegationSigner(keys.privateKey)
  let origin: string
  let camera: ReturnType<typeof createHeadlessCamera> | undefined
  let system: Awaited<ReturnType<typeof buildServer>> | undefined
  const worker = buildAgentService({
    providers: 'system', delegationPublicKey: keys.publicKey,
    systemOrigin: () => new URL(origin),
    mcpCameraStudio: (scope, signal) => camera?.bind(scope, signal),
  })
  try {
    const workerUrl = await worker.listen({ port: 0, host: '127.0.0.1' })
    system = await buildServer({
      dbPath: ':memory:', assetStorage: createLocalObjectStorage(directory),
      remoteAgent: { origin: new URL(workerUrl), privateKey: keys.privateKey, mcpOnly: true },
    })
    await system.register(fastifyStatic, { root: fileURLToPath(new URL('../../web/dist/', import.meta.url)) })
    const dramaId = 'modeling'
    await registerDrama(system.db, dramaId, 'Modeling')
    origin = await system.listen({ port: 0, host: '127.0.0.1' })
    const base = `${origin}/api/dramas/${dramaId}`
    const createScene = async (name: string, protocol?: 4) => {
      const response = await fetch(`${base}/scenes3d`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, protocol }),
      })
      expect(response.ok).toBe(true)
      return (await response.json()).scene.id as string
    }
    let sceneId = await createScene('Workbench')
    const otherScene = await createScene('Out of scope')
    const sessions = new AgentSessionsStore(system.db)
    const { id: sessionId } = await sessions.create(dramaId, LOCAL_USER_ID)
    const scope = { dramaId, userId: LOCAL_USER_ID, sessionId }
    const open = () => createHeadlessCamera({
      ...scope,
      origin,
      sceneId,
      chromiumSandbox: false,
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH ?? process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    })
    camera = open()

    let id = 0
    const rpc = async (method: string, params: object, session = sessionId, permission = 'drama:write') => {
      const token = sign('mcp-client', { ...scope, sessionId: session, scopes: [permission] })
      const response = await fetch(`${base}/agent/sessions/${session}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      })
      expect(response.status).toBe(200)
      return response.json()
    }
    const tool = async (name: string, args: object = {}, error?: string) => {
      const reply = await rpc('tools/call', { name, arguments: { sceneId, ...args } })
      expect(reply.error).toBeUndefined()
      const result = reply.result.structuredContent
      if (error) expect(reply.result).toMatchObject({ isError: true, structuredContent: { error: { code: error } } })
      else {
        expect(reply.result.isError, JSON.stringify(reply.result.content)).not.toBe(true)
        expect(result.sceneId).toBe(sceneId)
      }
      return result
    }
    const edit = 'edit_camera_studio_stage'
    const otherSession = await sessions.create(dramaId, LOCAL_USER_ID)
    const attempt = { name: edit, arguments: { sceneId, expectedRevision: 1, operation: { type: 'createMesh' } } }
    expect((await rpc('tools/call', attempt, otherSession.id)).error.code).toBe(-32602)
    expect((await rpc('tools/call', attempt, sessionId, 'drama:read')).error.code).toBe(-32602)
    expect((await rpc('tools/list', {})).result.tools).toContainEqual(expect.objectContaining({ name: edit }))
    await tool(edit, { ...attempt.arguments, sceneId: otherScene }, 'SCENE_MISMATCH')
    const context = await tool('inspect_camera_studio_context')
    expect(context.modeling).toMatchObject({ version: 25, backend: 'rust-wasm' })
    expect(context.readOnlyReason).toBeUndefined()

    const script = 'part = solid("result = box(1,1,1)")'
    const { revision } = await tool('validate_camera_studio_pipe', { script })
    const created = await tool(edit, { expectedRevision: revision, operation: { type: 'executePipe', script } })
    const objectId = created.operation.objects.part
    const inspect = () => tool('inspect_camera_studio_model', { objectId, topology: true })
    const before = await inspect()
    expect(before.topology.diagnostics.solid).toBe(true)
    const operation = {
      type: 'editModifiers', objectId, expectedInputHash: before.inputHash,
      ops: [{ op: 'append', modifier: {
        kind: 'meshEdit', id: 'op2', op: 'knife', enabled: true,
        anchors: [-0.5, 0.25, 0.5, 0.1, 0.6, 0.5, 0.5, 0.65, 0.5],
      } }],
    }
    const edited = await tool(edit, { expectedRevision: before.revision, operation })
    expect(edited.operation.inputHash).not.toBe(before.inputHash)
    const stale = await tool(edit, { expectedRevision: edited.revision, operation }, 'REVISION_CONFLICT')
    expect(stale.error.pipe.reason).toBe('INPUT_HASH_MISMATCH')
    const saved = await inspect()
    expect(saved.modifiers[1]).toMatchObject(operation.ops[0]!.modifier)
    expect(saved.inputHash).toBe(edited.operation.inputHash)
    // The third step is atomic. The two previously committed creations must
    // reach storage before the failed Pipe receipt is returned.
    const edits = [
      [{ op: 'createVertex', position: [4, 4, 4] }],
      [{ op: 'connect', vertices: [1, 2] }],
    ].map(ops => JSON.stringify(ops))
    const partial = await tool(edit, {
      expectedRevision: saved.revision,
      operation: { type: 'executePipe', script: `a = mesh()\nb = mesh()\nmeshEdit([a,b],${JSON.stringify(edits)})` },
    }, 'INVALID_STAGE_EDIT')
    expect(partial.error.pipe).toMatchObject({ command: 'meshEdit', completed: 2, targetIndex: 1 })
    await camera.close()
    camera = open()
    const reopened = await tool('inspect_camera_studio')
    expect(reopened.objects.filter((item: { kind: string }) => item.kind === 'model')).toHaveLength(3)
    const restored = await inspect()
    expect(restored).toMatchObject({
      inputHash: saved.inputHash, sourceId: saved.sourceId, placementId: saved.placementId,
      modifiers: saved.modifiers, topology: saved.topology, stats: saved.stats,
    })
    expect(restored.revision).not.toBe(saved.revision)
    const disable = {
      type: 'editModifiers', objectId, expectedInputHash: restored.inputHash,
      ops: [{ op: 'setEnabled', id: 'op2', enabled: false }],
    }
    await tool(edit, { expectedRevision: saved.revision, operation: disable }, 'REVISION_CONFLICT')
    expect((await inspect()).inputHash).toBe(saved.inputHash)
    await tool(edit, { expectedRevision: restored.revision, operation: disable })
    expect((await inspect()).modifiers[1].enabled).toBe(false)

    await camera.close()
    sceneId = await createScene('Studio Agent', 4)
    camera = open()
    const plan = await tool('validate_camera_studio_pipe', { script })
    const shared = await tool(edit, { expectedRevision: plan.revision, operation: { type: 'executePipe', script } })
    expect(shared.revision).toBe(plan.revision + 1)
    const sharedId = shared.operation.objects.part
    expect(sharedId).toBe('model:part')
    const inspectShared = () => tool('inspect_camera_studio_model', { objectId: sharedId, topology: true })
    const initial = await inspectShared()
    expect(initial.stats).toEqual(before.stats)
    expect(initial.topology).toEqual(before.topology)
    const modified = await tool(edit, {
      expectedRevision: initial.revision, operation: { ...operation, objectId: sharedId, expectedInputHash: initial.inputHash },
    })
    const final = await inspectShared()
    expect(final.inputHash).toBe(modified.operation.inputHash)
    expect(final.stats).toEqual(saved.stats)
    expect(final.topology).toEqual(saved.topology)
    expect(final.modifiers).toEqual(saved.modifiers)
    await camera.close()
    camera = open()
    await tool('inspect_camera_studio')
    expect(await inspectShared()).toMatchObject({
      inputHash: final.inputHash, topology: final.topology, stats: final.stats, modifiers: final.modifiers,
    })
  } finally {
    await camera?.close()
    await Promise.all([system?.close(), worker.close()])
    await rm(directory, { recursive: true, force: true })
  }
}, 240_000)
