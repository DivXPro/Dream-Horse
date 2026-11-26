import { expect, test, _electron as electron, type ElectronApplication } from '@playwright/test'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseCameraAgentResult, type CameraAgentResult } from '@dreamloom/script-core'

const answer = 'The new camera is active and the still image and video are saved.'
const output = { width: 640, height: 360 }
const position = { x: 2, y: 3, z: 5 }

type ChatRequest = {
  model: string
  stream?: boolean
  tools?: { function: { name: string } }[]
  messages: (
    | { role: 'tool'; content: string; tool_call_id: string }
    | { role: 'system' | 'assistant'; content: string }
    | { role: 'user'; content: string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[] }
  )[]
}

function toolCall(id: string, name: string, input: object) {
  return {
    tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(input) } }],
  }
}

function nextReply(previous: CameraAgentResult | undefined, cameraId: string | undefined) {
  switch (previous?.type) {
    case undefined:
      return toolCall('inspect', 'inspect_camera_studio', {})
    case 'inspect':
      return cameraId
        ? { content: answer }
        : toolCall('create', 'add_camera_studio_camera', { sceneId: previous.sceneId })
    case 'createCamera':
      return toolCall('update', 'update_camera_studio_camera', {
        sceneId: previous.sceneId,
        objectId: previous.objectId,
        expectedRevision: previous.revision,
        position,
      })
    case 'updateCamera':
      return toolCall('activate', 'activate_camera_studio_camera', {
        sceneId: previous.sceneId, objectId: previous.objectId,
      })
    case 'activateCamera':
      if (previous.objectId !== cameraId) throw new Error('Camera Studio selected a different camera')
      return toolCall('export', 'export_camera_studio_still', { sceneId: previous.sceneId, output })
    case 'exportStill':
      if (previous.status !== 'saved') throw new Error('Camera Studio did not save the still')
      return toolCall('video', 'export_camera_studio_video', {
        sceneId: previous.sceneId,
        output,
        range: { startMs: 0, endMs: 500 },
        fps: 12,
      })
    case 'exportVideo':
      if (previous.status !== 'saved') throw new Error('Camera Studio did not save the video')
      return toolCall('verify', 'inspect_camera_studio', { sceneId: previous.sceneId })
    default:
      throw new Error('Unexpected Camera Studio tool result')
  }
}

type ToolReply = ReturnType<typeof toolCall> | { content: string }
type LastToolMessage = Extract<ChatRequest['messages'][number], { role: 'tool' }>

async function startModelServer(script?: (last: LastToolMessage | undefined, messages: ChatRequest['messages']) => ToolReply) {
  const tools = new Set<string>()
  const results = new Map<string, CameraAgentResult>()
  const failures: string[] = []
  const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }

  async function respond(request: IncomingMessage, response: ServerResponse) {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end()
      return
    }
    let body = ''
    for await (const chunk of request) body += chunk
    const chat = JSON.parse(body) as ChatRequest
    const metadata = { id: 'camera-agent-completion', created: 1, model: chat.model }
    if (!chat.stream) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        ...metadata, object: 'chat.completion', usage,
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Camera Studio export' } }],
      }))
      return
    }

    for (const tool of chat.tools ?? []) tools.add(tool.function.name)
    const last = chat.messages.filter((message) => message.role === 'tool').at(-1)
    const reply = script ? script(last, chat.messages) : (() => {
      const previous = last ? parseCameraAgentResult(JSON.parse(last.content)) : undefined
      if (last && previous) results.set(last.tool_call_id, previous)
      const created = results.get('create')
      return nextReply(previous, created?.type === 'createCamera' ? created.objectId : undefined)
    })()
    const finishReason = 'tool_calls' in reply ? 'tool_calls' : 'stop'
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (delta: object, finish_reason: string | null) => response.write(`data: ${JSON.stringify({
      ...metadata, object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason }],
      ...(finish_reason ? { usage } : {}),
    })}\n\n`)
    send({ role: 'assistant', ...reply }, null)
    send({}, finishReason)
    response.end('data: [DONE]\n\n')
  }

  const server = createServer((request, response) => {
    void respond(request, response).catch((error: unknown) => {
      failures.push(String(error))
      response.writeHead(500, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { message: String(error) } }))
    })
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Model server has no TCP address')
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`, tools, results, failures,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
      server.closeAllConnections()
    }),
  }
}

test('PI Agent adjusts a camera and exports a still and video through desktop IPC', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-camera-agent-e2e-'))
  let model: Awaited<ReturnType<typeof startModelServer>> | undefined
  let child: ReturnType<ElectronApplication['process']> | undefined
  try {
    model = await startModelServer()
    const { DREAMLOOM_WEB_DEV_URL: _devUrl, ...env } = process.env
    const app = await electron.launch({
      args: ['.', `--user-data-dir=${join(workDir, 'profile')}`],
      env: {
        ...Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
        DREAMLOOM_USER_DATA_DIR: workDir,
        AGENT_LLM_DEFAULT_PROVIDER: 'openai',
        OPENAI_API_KEY: 'camera-agent-test-key',
        AGENT_OPENAI_BASE_URL: model.baseUrl,
      },
    })
    child = app.process()
    const pngPath = join(workDir, 'camera-agent.png')
    await app.evaluate(({ dialog }, directory) => {
      dialog.showSaveDialog = async (_window: unknown, options?: Electron.SaveDialogOptions) => {
        const extension = /\.(png|mp4|webm)$/.exec(options?.defaultPath ?? '')?.[1]
        if (!extension) throw new Error('Unexpected Camera Studio export extension')
        return { canceled: false, filePath: `${directory}/camera-agent.${extension}` }
      }
    }, workDir)
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    const { dramaId, sceneId, initialRevision } = await page.evaluate(async () => {
      async function create(url: string, name: string) {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name }),
        })
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      }
      const drama = await create('/api/dramas', 'Camera Agent drama')
      const { scene } = await create(`/api/dramas/${drama.id}/scenes3d`, 'Camera Agent stage')
      localStorage.setItem('dreamloom-language', 'en')
      return { dramaId: drama.id as string, sceneId: scene.id as string, initialRevision: scene.revision as number }
    })
    await page.reload()
    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
    const stage = page.getByTestId('stage-editor')
    await expect(stage.getByRole('button', { name: 'Add camera', exact: true })).toBeEnabled({ timeout: 25_000 })
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const panel = page.getByTestId('pi-panel')
    await panel.getByRole('textbox').fill('Add and activate a camera in this stage, adjust its position, and export a still and a short video.')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText(answer)).toBeVisible({ timeout: 60_000 })

    expect(model.failures).toEqual([])
    expect([...model.tools]).toEqual(expect.arrayContaining([
      'inspect_camera_studio', 'add_camera_studio_camera', 'update_camera_studio_camera',
      'activate_camera_studio_camera', 'export_camera_studio_still', 'export_camera_studio_video',
    ]))
    expect(model.results.get('inspect')).toMatchObject({ type: 'inspect', sceneId, name: 'Camera Agent stage' })
    const created = model.results.get('create')
    if (created?.type !== 'createCamera') throw new Error('Agent did not add a camera')
    const updated = model.results.get('update')
    if (updated?.type !== 'updateCamera') throw new Error('Agent did not adjust the camera')
    expect(updated).toMatchObject({ sceneId, objectId: created.objectId })
    expect(updated.revision).toBeGreaterThan(created.revision)
    expect(model.results.get('activate')).toEqual({ type: 'activateCamera', sceneId, objectId: created.objectId })
    expect(model.results.get('export')).toEqual({ type: 'exportStill', sceneId, status: 'saved', fileName: 'camera-agent.png' })
    const video = model.results.get('video')
    if (video?.type !== 'exportVideo' || video.status !== 'saved' || !video.fileName) {
      throw new Error('Agent did not report a saved video file')
    }
    expect(video.sceneId).toBe(sceneId)
    expect(video.fileName).toMatch(/^camera-agent\.(mp4|webm)$/)
    expect(model.results.get('verify')).toMatchObject({
      type: 'inspect',
      sceneId,
      activeCameraId: created.objectId,
      cameras: expect.arrayContaining([expect.objectContaining({ objectId: created.objectId, position })]),
    })
    const getSavedRevision = () => page.evaluate(async ({ dramaId, sceneId }) => {
      const response = await fetch(`/api/dramas/${dramaId}/scenes3d/${sceneId}`)
      if (!response.ok) throw new Error(await response.text())
      return (await response.json()).scene.revision
    }, { dramaId, sceneId })
    await expect.poll(getSavedRevision).toBeGreaterThan(initialRevision)
    const png = await readFile(pngPath)
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(png.readUInt32BE(16)).toBe(output.width)
    expect(png.readUInt32BE(20)).toBe(output.height)
    const encodedVideo = await readFile(join(workDir, video.fileName))
    expect(encodedVideo.byteLength).toBeGreaterThan(100)
    if (video.fileName.endsWith('.mp4')) expect(encodedVideo.subarray(4, 8).toString()).toBe('ftyp')
    else expect(encodedVideo.subarray(0, 4).toString('hex')).toBe('1a45dfa3')
    await app.close()
    if (child.exitCode === null && child.signalCode === null) await once(child, 'exit')
    expect(child.exitCode).toBe(0)
  } catch (error) {
    if (model?.failures.length) console.error('Scripted model errors', model.failures)
    throw error
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGKILL')
      await exited
    }
    await model?.close()
    await rm(workDir, { recursive: true, force: true })
  }
})

test('Agent stages a character, animates a walk, and sees temporary frames around the closed path', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-stage-walk-e2e-'))
  const answer = 'The character has a walking animation and the sampled frames show it moving.'
  const edits: Extract<CameraAgentResult, { type: 'editStage' }>[] = []
  let actorId: string
  let walkId: string
  let rig: string | undefined
  let revision: number
  let app: ElectronApplication | undefined
  const model = await startModelServer((last, messages) => {
    if (!last) return toolCall('inspect', 'inspect_camera_studio', {})
    if (last.tool_call_id === 'preview-motion') {
      expect(JSON.parse(last.content)).toEqual({ sceneId: expect.any(String), cameraId: expect.any(String), timesMs: [0, 3000, 6000] })
      const rendered = messages.flatMap((message) => message.role === 'user' && Array.isArray(message.content)
        ? message.content.flatMap((part) => part.type === 'image_url' ? [part.image_url.url] : []) : [])
      expect(rendered).toHaveLength(3)
      expect(new Set(rendered).size).toBeGreaterThan(1)
      for (const url of rendered) {
        const png = Buffer.from(url.slice('data:image/png;base64,'.length), 'base64')
        expect(url.startsWith('data:image/png;base64,')).toBe(true)
        expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([768, 432])
      }
      return { content: answer }
    }
    const response = JSON.parse(last.content)
    if (response.error) throw new Error(`${last.tool_call_id}: ${JSON.stringify(response.error)}`)
    const result = parseCameraAgentResult(response)
    const list = (id: string, kind: string, query: string) => toolCall(id, 'list_camera_studio_resources', {
      sceneId: result.sceneId, kind, query, ...(kind === 'animation' && { rig }),
    })
    const edit = (id: string, operation: object) => toolCall(id, 'edit_camera_studio_stage', {
      sceneId: result.sceneId, expectedRevision: revision, operation,
    })
    if (result.type === 'inspect' && last.tool_call_id === 'inspect') {
      revision = result.revision
      return list('find-model', 'model', 'X Bot')
    }
    if (result.type === 'listResources') {
      const [entry] = result.entries
      if (!entry) throw new Error(`Missing Camera Studio ${result.kind} resource`)
      if (result.kind === 'model') {
        rig = entry.rig
        return edit('place-model', { type: 'placeModel', assetId: entry.id, position: { x: 0, y: 0, z: 0 } })
      }
      if (result.kind === 'animation') {
        walkId = entry.id
        return edit('apply-walk', { type: 'applyAnimation', objectId: actorId, assetId: walkId })
      }
      return edit('create-path', { type: 'createPath', preset: entry.id, center: { x: 0, y: 0, z: 0 } })
    }
    if (result.type === 'editStage') {
      edits.push(result)
      revision = result.revision
      const { operation } = result
      if (operation.type === 'placeModel') {
        actorId = operation.objectId
        return list('find-walk', 'animation', 'Mixamo Walk In Place')
      }
      if (operation.type === 'applyAnimation') return list('find-path', 'path', 'circle')
      if (operation.type === 'createPath') {
        return edit('bind', { type: 'bindPath', objectId: actorId, pathId: operation.pathId, orient: true })
      }
      if (operation.type === 'bindPath') {
        return edit('start', { type: 'setPathKeyframe', objectId: actorId, timeSeconds: 0, progress: 0 })
      }
      if (last.tool_call_id === 'start') {
        return edit('end', { type: 'setPathKeyframe', objectId: actorId, timeSeconds: 6, progress: 100 })
      }
      if (last.tool_call_id === 'end') return edit('seek-middle', { type: 'seekTimeline', timeSeconds: 3 })
      if (last.tool_call_id === 'seek-middle') return toolCall('verify', 'inspect_camera_studio', { sceneId: result.sceneId })
      if (last.tool_call_id === 'seek-start') return toolCall('preview-camera', 'add_camera_studio_camera', {
        sceneId: result.sceneId,
        transform: { position: { x: 0, y: 9, z: 14 }, rotation: { x: -0.48, y: 0, z: 0 } },
      })
    }
    if (result.type === 'createCamera') return toolCall('preview-motion', 'preview_camera_studio_frames', {
      sceneId: result.sceneId, cameraId: result.objectId, timesMs: [0, 3000, 6000],
    })
    if (result.type === 'inspect') {
      expect(result.timeline?.positionSeconds).toBe(3)
      const actor = result.objects?.find(({ objectId }) => objectId === actorId)
      expect(actor).toMatchObject({ kind: 'model', mounted: true, animationAssetId: walkId })
      expect(actor?.pathProgress).toBeGreaterThan(0)
      expect(actor?.pathProgress).toBeLessThan(100)
      return edit('seek-start', { type: 'seekTimeline', timeSeconds: 0 })
    }
    throw new Error('Unexpected stage-edit reply')
  })

  try {
    const { DREAMLOOM_WEB_DEV_URL: _devUrl, ...env } = process.env
    app = await electron.launch({
      args: ['.', `--user-data-dir=${join(workDir, 'profile')}`],
      env: {
        ...Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
        DREAMLOOM_USER_DATA_DIR: workDir,
        AGENT_LLM_DEFAULT_PROVIDER: 'openai',
        OPENAI_API_KEY: 'camera-agent-test-key',
        AGENT_OPENAI_BASE_URL: model.baseUrl,
      },
    })
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => { throw new Error('Preview must not open the native save dialog') }
    })
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    const { dramaId, sceneId } = await page.evaluate(async () => {
      async function create(url: string, name: string) {
        const response = await fetch(url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
        })
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      }
      const drama = await create('/api/dramas', 'Stage editing drama')
      const { scene } = await create(`/api/dramas/${drama.id}/scenes3d`, 'Stage editing scene')
      localStorage.setItem('dreamloom-language', 'en')
      return { dramaId: drama.id as string, sceneId: scene.id as string }
    })
    await page.reload()
    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
    await expect(page.getByTestId('stage-editor').getByRole('button', { name: 'Add camera', exact: true }))
      .toBeEnabled({ timeout: 25_000 })
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const panel = page.getByTestId('pi-panel')
    await panel.getByRole('textbox').fill('Place X Bot on this stage, have it walk around a circular path, and inspect the rendered motion.')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText(answer)).toBeVisible({ timeout: 60_000 })
    expect(edits.map(({ operation }) => operation.type)).toEqual([
      'placeModel', 'applyAnimation', 'createPath', 'bindPath', 'setPathKeyframe', 'setPathKeyframe', 'seekTimeline', 'seekTimeline',
    ])
    const placed = edits[0]?.operation
    if (placed?.type !== 'placeModel') throw new Error('Character placement was not acknowledged')
    await expect.poll(() => page.evaluate(async ({ dramaId, sceneId, actorId }) => {
      const response = await fetch(`/api/dramas/${dramaId}/scenes3d/${sceneId}`)
      if (!response.ok) throw new Error(await response.text())
      const { scene } = await response.json()
      const tracks = scene.state?.sheetsById.Scene.sequence?.tracksByObject[actorId.slice('model:'.length)]
      const progressTrack = tracks?.trackData[tracks.trackIdByPropPath[JSON.stringify(['characterPathProgress'])]]
      const keyframes: Record<string, { position: number; value: number }> = progressTrack?.keyframes.byId ?? {}
      return Object.values(keyframes).map(({ position, value }) => ({ position, value }))
        .sort((a, b) => a.position - b.position)
    }, { dramaId, sceneId, actorId: placed.objectId }))
      .toEqual([{ position: 0, value: 0 }, { position: 6, value: 100 }])
    expect(model.failures).toEqual([])
  } catch (error) {
    if (model.failures.length) console.error('Scripted model errors', model.failures)
    throw error
  } finally {
    await app?.close()
    await model.close()
    await rm(workDir, { recursive: true, force: true })
  }
})
