import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import {
  bytesToBase64, createDramaSession, createHttpDramaStore, parseCameraAgentResult, restoreDrama, seedFeatureFilm,
  snapshotRowFromSession, type CameraAgentResult,
} from '@dreamloom/script-core'
import { cameraPreviewCaptureSize } from '@dreamloom/script-core/camera-agent'
import { farmyardCatalogFiles, farmyardStage } from './fixtures/farmyard-stage.js'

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

async function startModelServer(script?: (last: LastToolMessage | undefined, messages: ChatRequest['messages']) => ToolReply | Promise<ToolReply>) {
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
    const reply = script ? await script(last, chat.messages) : (() => {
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

function launchCameraApp(workDir: string, baseUrl: string, extraEnv: Record<string, string> = {}) {
  const { DREAMLOOM_WEB_DEV_URL: _devUrl, DREAMLOOM_CAMERA_E2E_EXECUTABLE: executablePath, ...env } = process.env
  return electron.launch({
    ...(executablePath ? { executablePath } : {}),
    args: [...(executablePath ? [] : ['.']), `--user-data-dir=${join(workDir, 'profile')}`],
    env: {
      ...Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
      DREAMLOOM_USER_DATA_DIR: workDir,
      DREAMLOOM_DESKTOP_AGENT_MODE: test.info().project.name === 'camera-subprocess' ? 'subprocess' : 'embedded',
      AGENT_LLM_DEFAULT_PROVIDER: 'openai',
      OPENAI_API_KEY: 'camera-agent-test-key',
      AGENT_OPENAI_BASE_URL: baseUrl,
      ...extraEnv,
    },
  })
}

for (const background of [false, true]) test(`Agent adjusts a character with local and fullbody IK ${background ? 'in background' : 'in editor'}`, async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-stage-ik-e2e-'))
  let actorId = ''
  let revision = 0
  let page: Page
  let dramaId = ''
  let resume!: () => void
  const ready = new Promise<void>((resolve) => { resume = resolve })
  const model = await startModelServer(async (last) => {
    if (!last) return toolCall('inspect', 'inspect_camera_studio', {})
    const response = JSON.parse(last.content)
    if (response.error) throw new Error(`${last.tool_call_id}: ${JSON.stringify(response.error)}`)
    const result = parseCameraAgentResult(response)
    if (result.type === 'inspect') {
      revision = result.revision
      return toolCall('model', 'list_camera_studio_resources', { sceneId: result.sceneId, kind: 'model', query: 'Manny' })
    }
    if (result.type === 'listResources' && result.kind === 'model') {
      const entry = result.entries[0]
      if (!entry) throw new Error('Missing Manny')
      return toolCall('place', 'edit_camera_studio_stage', {
        sceneId: result.sceneId, expectedRevision: revision,
        operation: { type: 'placeModel', assetId: entry.id, position: { x: 0, y: 0, z: 0 } },
      })
    }
    if (result.type === 'editStage') {
      revision = result.revision
      if (result.operation.type === 'placeModel') {
        actorId = result.operation.objectId
        await ready
      }
      if (last.tool_call_id === 'fullbody') return { content: 'Both pose frames are saved.' }
      if (last.tool_call_id === 'local') {
        const positions = await page.evaluate(async ({ dramaId, sceneId, actorId }) => {
          const response = await fetch(`/api/dramas/${dramaId}/scenes3d/${sceneId}`)
          const { scene } = await response.json()
          const tracks = scene.state?.sheetsById.Scene.sequence?.tracksByObject[actorId.slice('model:'.length)]
          const pose = tracks?.trackData[tracks.trackIdByPropPath[JSON.stringify(['pose'])]]
          const frames: Record<string, { position: number }> = pose?.keyframes.byId ?? {}
          return Object.values(frames).map((frame) => frame.position)
        }, { dramaId, sceneId: result.sceneId, actorId })
        if (!positions.includes(0)) throw new Error(`Local pose receipt missing frame 0: ${JSON.stringify({ revision, positions })}`)
      }
      return toolCall(last.tool_call_id === 'local' ? 'points-fullbody' : 'points-local', 'list_camera_studio_resources', {
        sceneId: result.sceneId, kind: 'poseControls', objectId: actorId,
        timeSeconds: last.tool_call_id === 'local' ? 1 : 0,
      })
    }
    if (result.type === 'listResources' && result.kind === 'poseControls') {
      const point = result.entries.find((entry) => entry.id === 'armL')
      if (!point?.position) throw new Error('Missing armL control point')
      const mode = last.tool_call_id === 'points-local' ? 'local' : 'fullbody'
      return toolCall(mode, 'edit_camera_studio_stage', {
        sceneId: result.sceneId, expectedRevision: revision,
        operation: { type: 'adjustPose', objectId: actorId, mode, timeSeconds: mode === 'local' ? 0 : 1,
          targets: [{ pointId: point.id, position: { ...point.position, y: point.position.y + 0.2 } }] },
      })
    }
    throw new Error(`Unexpected result: ${last.tool_call_id}`)
  })
  let app: ElectronApplication | undefined
  try {
    app = await launchCameraApp(workDir, model.baseUrl)
    page = await app.firstWindow()
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const scene = await page.evaluate(async () => {
      async function create(url: string, name: string) {
        const response = await fetch(url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
        })
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      }
      const drama = await create('/api/dramas', 'Pose IK drama')
      const { scene } = await create(`/api/dramas/${drama.id}/scenes3d`, 'Pose IK stage')
      localStorage.setItem('dreamloom-language', 'en')
      return { dramaId: drama.id as string, sceneId: scene.id as string }
    })
    dramaId = scene.dramaId
    const sceneId = scene.sceneId
    await page.reload()
    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
    await expect(page.getByTestId('stage-editor').getByRole('button', { name: 'Add camera', exact: true }))
      .toBeEnabled({ timeout: 25_000 })
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const panel = page.getByTestId('pi-panel')
    await panel.getByRole('textbox').fill('Adjust the character pose locally and with fullbody IK.')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(() => actorId).toBeTruthy()
    if (background) await page.getByTestId('stage-editor').getByRole('button', { name: 'Close scene', exact: true }).click()
    resume()
    await expect(panel.getByText('Both pose frames are saved.')).toBeVisible({ timeout: 90_000 })
    await expect.poll(() => page.evaluate(async ({ dramaId, sceneId, actorId }) => {
      const response = await fetch(`/api/dramas/${dramaId}/scenes3d/${sceneId}`)
      const { scene } = await response.json()
      const tracks = scene.state?.sheetsById.Scene.sequence?.tracksByObject[actorId.slice('model:'.length)]
      const pose = tracks?.trackData[tracks.trackIdByPropPath[JSON.stringify(['pose'])]]
      const frames: Record<string, { position: number }> = pose?.keyframes.byId ?? {}
      return Object.values(frames).map((frame) => frame.position).sort()
    }, { dramaId, sceneId, actorId })).toEqual([0, 1])
    expect(model.failures).toEqual([])
  } finally {
    resume()
    await app?.close()
    await model.close()
    await rm(workDir, { recursive: true, force: true })
  }
})

test('switching the default provider in Settings changes the next reply in the same chat', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-provider-switch-e2e-'))
  const first = await startModelServer(() => ({ content: 'Reply from the first provider' }))
  const second = await startModelServer(() => ({ content: 'Reply from the second provider' }))
  let app: ElectronApplication | undefined
  try {
    app = await launchCameraApp(workDir, first.baseUrl, {
      DEEPSEEK_API_KEY: 'local-deepseek-test-key', DEEPSEEK_BASE_URL: second.baseUrl,
    })
    const page = await app.firstWindow()
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const session = await page.evaluate(async () => {
      const created = await fetch('/api/dramas', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Provider switch' }),
      })
      if (!created.ok) throw new Error(await created.text())
      const { id } = await created.json()
      const base = `/api/dramas/${id}/agent`
      const response = await fetch(`${base}/sessions`, { method: 'POST' })
      if (!response.ok) throw new Error(await response.text())
      localStorage.setItem('dreamloom-language', 'en')
      location.hash = '#/settings'
      return { base, id: (await response.json()).session.id as string }
    })
    await page.reload()
    const chat = (id: string) => page.evaluate(async ({ session, id }) => {
      const response = await fetch(`${session.base}/chat`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id, messages: [{ id, role: 'user', parts: [{ type: 'text', text: 'Continue the scene' }] }],
        }),
      })
      if (!response.ok) throw new Error(await response.text())
      return response.text()
    }, { session, id })
    expect(await chat('first')).toContain('Reply from the first provider')
    await page.getByRole('button', { name: 'Providers', exact: true }).click()
    const selector = page.getByRole('combobox', { name: 'Default provider' })
    await expect(selector).toContainText('OpenAI')
    await selector.click()
    const [saved] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith('/api/settings/providers') && res.request().method() === 'PUT'),
      page.getByRole('option', { name: 'DeepSeek' }).click(),
    ])
    expect(saved.ok()).toBe(true)
    expect(await chat('second')).toContain('Reply from the second provider')
  } finally {
    await app?.close()
    await Promise.all([first.close(), second.close()])
    await rm(workDir, { recursive: true, force: true })
  }
})

test('PI Agent adjusts a camera and exports a still and video through desktop IPC', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-camera-agent-e2e-'))
  let model: Awaited<ReturnType<typeof startModelServer>> | undefined
  let child: ReturnType<ElectronApplication['process']> | undefined
  try {
    model = await startModelServer()
    const app = await launchCameraApp(workDir, model.baseUrl)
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
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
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

test('Agent keeps editing and sees the walk after the visible 3D scene closes', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-stage-walk-e2e-'))
  const answer = 'The character has a walking animation and the sampled frames show it moving.'
  const edits: Extract<CameraAgentResult, { type: 'editStage' }>[] = []
  let actorId = ''
  let walkId: string
  let rig: string | undefined
  let revision: number
  let existingCameraIds: string[] = []
  let firstFrame: string | undefined
  let app: ElectronApplication | undefined
  let continueEditing!: () => void
  const mayContinue = new Promise<void>((resolve) => { continueEditing = resolve })
  const model = await startModelServer(async (last, messages) => {
    if (!last) return toolCall('inspect', 'inspect_camera_studio', {})
    if (last.tool_call_id === 'preview-motion-start' || last.tool_call_id === 'preview-motion-end') {
      const first = last.tool_call_id === 'preview-motion-start'
      const receipt = JSON.parse(last.content)
      expect(receipt).toEqual({ sceneId: expect.any(String), cameraId: null, timesMs: first ? [0] : [0, 3000, 6000] })
      const rendered = messages.flatMap((message) => message.role === 'user' && Array.isArray(message.content)
        ? message.content.flatMap((part) => part.type === 'image_url' ? [part.image_url.url] : []) : [])
      // The vision request carries only the last frame from the latest capture.
      expect(rendered.length).toBe(1)
      const url = rendered[0]!
      expect(/^data:image\/(?:jpeg|png);base64,/.test(url)).toBe(true)
      const { loadImage } = await import('@napi-rs/canvas')
      const image = await loadImage(Buffer.from(url.split(',')[1]!, 'base64'))
      expect({ width: image.width, height: image.height }).toEqual(cameraPreviewCaptureSize)
      if (first) {
        firstFrame = url
        return toolCall('preview-motion-end', 'preview_camera_studio_frames', {
          sceneId: receipt.sceneId, timesMs: [0, 3000, 6000],
          view: { position: { x: 0, y: 9, z: 14 }, target: { x: 0, y: 0, z: 0 } },
        })
      }
      expect(firstFrame !== undefined && firstFrame !== url).toBe(true)
      return toolCall('verify-private-camera', 'inspect_camera_studio', { sceneId: receipt.sceneId })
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
      existingCameraIds = result.cameras.map(({ objectId }) => objectId)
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
        await mayContinue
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
      if (last.tool_call_id === 'seek-start') return toolCall('preview-motion-start', 'preview_camera_studio_frames', {
        sceneId: result.sceneId, timesMs: [0],
        view: { position: { x: 0, y: 9, z: 14 }, target: { x: 0, y: 0, z: 0 } },
      })
    }
    if (result.type === 'inspect') {
      if (last.tool_call_id === 'verify-private-camera') {
        expect(result.cameras.map(({ objectId }) => objectId)).toEqual(existingCameraIds)
        return { content: answer }
      }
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
    app = await launchCameraApp(workDir, model.baseUrl)
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => { throw new Error('Preview must not open the native save dialog') }
    })
    const page = await app.firstWindow()
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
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
    const stage = page.getByTestId('stage-editor')
    const addCamera = stage.getByRole('button', { name: 'Add camera', exact: true })
    const canvas = stage.locator('canvas').first()
    const viewportImage = () => canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL())
    await expect(addCamera).toBeEnabled({ timeout: 25_000 })
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const emptyStage = await viewportImage()
    const panel = page.getByTestId('pi-panel')
    await panel.getByRole('textbox').fill('Place X Bot on this stage, have it walk around a circular path, and inspect the rendered motion.')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(stage.getByText('Agent is editing. You can still explore the scene.')).toBeVisible()
    await expect(addCamera).toBeDisabled()
    await expect.poll(() => actorId).toBeTruthy()
    await expect(stage.getByText(actorId.slice('model:'.length), { exact: true }).first()).toBeAttached()
    await expect.poll(async () => await viewportImage() !== emptyStage).toBe(true)
    const beforeZoom = await viewportImage()
    await canvas.hover({ timeout: 5_000 })
    await page.mouse.wheel(0, 140)
    await expect.poll(async () => await viewportImage() !== beforeZoom).toBe(true)
    await stage.getByRole('button', { name: 'Close scene', exact: true }).click({ timeout: 5_000 })
    await expect(stage).toHaveCount(0)
    continueEditing()
    await expect(panel.getByText(answer)).toBeVisible({ timeout: 60_000 })
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .filter((window) => window.webContents.getURL().includes('stage-background-editor'))
      .map((window) => ({ visible: window.isVisible(), throttled: window.webContents.getBackgroundThrottling() }))))
      .toEqual([{ visible: false, throttled: false }])
    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
    await expect(addCamera).toBeEnabled()
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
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
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: 'Close scene', exact: true }).click()
    await page.evaluate(() => { location.hash = '#/dramas' })
    await expect(page.getByRole('button', { name: 'DreamHorse', exact: true })).toHaveCount(0)
  } catch (error) {
    if (model.failures.length) console.error('Scripted model errors', model.failures)
    throw error
  } finally {
    continueEditing()
    await app?.close()
    await model.close()
    await rm(workDir, { recursive: true, force: true })
  }
})

test('two chats edit separate 3D scenes after switching the editor', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The embedded Agent keeps running when the chat stream disconnects')
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-parallel-scenes-e2e-'))
  const firstMarker = 'First scene marker'
  const secondMarker = 'Second scene marker'
  const inspected = new Set<string>()
  const placed = new Set<string>()
  let finishFirst!: () => void
  let finishSecond!: () => void
  const firstGate = new Promise<void>((resolve) => { finishFirst = resolve })
  const secondGate = new Promise<void>((resolve) => { finishSecond = resolve })
  let app: ElectronApplication | undefined
  const model = await startModelServer(async (last, messages) => {
    const message = messages.find(({ role }) => role === 'user')
    const first = JSON.stringify(message?.content).includes(firstMarker)
    const name = first ? firstMarker : secondMarker
    if (!last) return toolCall('inspect', 'inspect_camera_studio', {})
    const result = parseCameraAgentResult(JSON.parse(last.content))
    if (result.type === 'inspect') {
      inspected.add(result.sceneId)
      await (first ? firstGate : secondGate)
      return toolCall('place', 'edit_camera_studio_stage', {
        sceneId: result.sceneId, expectedRevision: result.revision,
        operation: { type: 'placePrimitive', kind: 'box', name, position: { x: 0, y: 0, z: 0 } },
      })
    }
    if (result.type !== 'editStage') throw new Error(`Unexpected tool reply ${result.type}`)
    placed.add(result.sceneId)
    return { content: `${name} saved.` }
  })

  try {
    app = await launchCameraApp(workDir, model.baseUrl)
    const page = await app.firstWindow()
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const { dramaId, firstScene, secondScene } = await page.evaluate(async () => {
      async function create(url: string, name: string) {
        const response = await fetch(url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
        })
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      }
      const drama = await create('/api/dramas', 'Parallel scenes drama')
      const base = `/api/dramas/${drama.id}/scenes3d`
      const first = await create(base, 'First scene')
      const second = await create(base, 'Second scene')
      localStorage.setItem('dreamloom-language', 'en')
      return { dramaId: drama.id as string, firstScene: first.scene.id as string, secondScene: second.scene.id as string }
    })
    await page.reload()
    const stage = page.getByTestId('stage-editor')
    const panel = page.getByTestId('pi-panel')
    const openScene = async (sceneId: string) => {
      await page.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
      await expect(stage.getByRole('button', { name: 'Add camera', exact: true })).toBeEnabled({ timeout: 25_000 })
      if (!await panel.isVisible()) await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
      await expect(panel).toBeVisible()
    }
    const send = async (text: string) => {
      await panel.getByRole('textbox').fill(text)
      await panel.getByRole('button', { name: 'Send', exact: true }).click()
    }
    const savedScene = (sceneId: string) => page.evaluate(async ({ dramaId, sceneId }) => {
      const response = await fetch(`/api/dramas/${dramaId}/scenes3d/${sceneId}`)
      if (!response.ok) throw new Error(await response.text())
      return JSON.stringify((await response.json()).scene.state)
    }, { dramaId, sceneId })

    await openScene(firstScene)
    await send(`Place ${firstMarker}.`)
    await expect.poll(() => inspected.has(firstScene)).toBe(true)
    await stage.getByRole('button', { name: 'Close scene', exact: true }).click()
    await expect(stage).toHaveCount(0)
    await openScene(secondScene)
    await panel.getByRole('button', { name: 'New chat', exact: true }).click()
    await send(`Place ${secondMarker}.`)
    await expect.poll(() => inspected.has(secondScene)).toBe(true)

    finishFirst()
    await expect.poll(() => placed.has(firstScene)).toBe(true)
    expect(placed.has(secondScene)).toBe(false)
    finishSecond()
    await expect(panel.getByText(`${secondMarker} saved.`)).toBeVisible()
    const firstState = await savedScene(firstScene)
    const secondState = await savedScene(secondScene)
    expect(firstState).toContain(firstMarker)
    expect(firstState).not.toContain(secondMarker)
    expect(secondState).toContain(secondMarker)
    expect(secondState).not.toContain(firstMarker)
    expect(model.failures).toEqual([])
  } catch (error) {
    if (model.failures.length) console.error('Scripted model errors', model.failures)
    throw error
  } finally {
    finishFirst()
    finishSecond()
    await app?.close()
    await model.close()
    await rm(workDir, { recursive: true, force: true })
  }
})

test('Agent finds a base scene, names and opens a copy, then edits the copy in the same turn', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-agent-stage-copy-e2e-'))
  const baseName = 'Dock set'
  const copyName = 'Dock in the rain'
  const propName = 'Rain shelter'
  const answer = 'The rain shelter is on the Dock in the rain stage.'
  let app: ElectronApplication | undefined
  let copyId: string | undefined
  const model = await startModelServer((last) => {
    if (!last) return toolCall('load-skill', 'load_agent_skill', { skillId: 'camera-studio-production' })
    const response = JSON.parse(last.content)
    if (response.error) throw new Error(`${last.tool_call_id}: ${JSON.stringify(response.error)}`)
    switch (last.tool_call_id) {
      case 'load-skill':
        expect(response.content).toContain('duplicate_camera_studio_scene')
        return toolCall('find-base', 'list_camera_studio_scenes', {})
      case 'find-base': {
        const scenes = response.scenes as { sceneId: string; name: string }[]
        const source = scenes.find(({ name }) => name === baseName)
        if (!source) throw new Error('Missing the requested base scene')
        return toolCall('copy-base', 'duplicate_camera_studio_scene', { sourceSceneId: source.sceneId, name: copyName })
      }
      case 'copy-base':
        expect(response).toMatchObject({ sceneId: expect.any(String), name: copyName })
        copyId = response.sceneId as string
        return toolCall('open-copy', 'open_camera_studio_scene', { sceneId: copyId })
      case 'open-copy':
        expect(parseCameraAgentResult(response)).toEqual({ type: 'openStage', sceneId: copyId, name: copyName })
        return toolCall('inspect-copy', 'inspect_camera_studio', { sceneId: copyId })
      case 'inspect-copy': {
        const result = parseCameraAgentResult(response)
        if (result.type !== 'inspect') throw new Error('The copy was not inspected')
        expect(result.sceneId).toBe(copyId)
        expect(result.objects).toContainEqual(expect.objectContaining({ label: 'Dock platform' }))
        return toolCall('edit-copy', 'edit_camera_studio_stage', {
          sceneId: result.sceneId, expectedRevision: result.revision,
          operation: { type: 'placePrimitive', kind: 'box', name: propName, position: { x: 2, y: 0, z: 0 } },
        })
      }
      case 'edit-copy':
        expect(parseCameraAgentResult(response)).toMatchObject({ type: 'editStage', sceneId: copyId, operation: { name: propName } })
        return { content: answer }
      default:
        throw new Error(`Unexpected tool result ${last.tool_call_id}`)
    }
  })

  try {
    app = await launchCameraApp(workDir, model.baseUrl)
    const page = await app.firstWindow()
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const { root, sourceId, currentId } = await page.evaluate(async (name) => {
      async function write(url: string, payload: object, method = 'POST') {
        const response = await fetch(url, {
          method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
        })
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      }
      const drama = await write('/api/dramas', { name: 'Stage variants' })
      const root = `/api/dramas/${drama.id}/scenes3d`
      const { scene: source } = await write(root, { name })
      const { scene: current } = await write(root, { name: 'Another scene' })
      await write(`${root}/${source.id}`, {
        name, expectedRevision: source.revision,
        state: {
          definitionVersion: '0.4.0', revisionHistory: [], sheetsById: {
            Scene: { staticOverrides: { byObject: { Placements: { list: JSON.stringify([
              { key: 'Dock platform', primitive: 'box', position: { x: 0, y: 0, z: 0 } },
            ]) } } } },
          },
        },
      }, 'PUT')
      localStorage.setItem('dreamloom-language', 'en')
      return { root, sourceId: source.id as string, currentId: current.id as string }
    }, baseName)
    await page.reload()
    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, currentId)
    const stage = page.getByTestId('stage-editor')
    await expect(stage.getByRole('button', { name: 'Add camera', exact: true })).toBeEnabled({ timeout: 25_000 })
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const panel = page.getByTestId('pi-panel')
    await panel.getByRole('textbox').fill(`Use ${baseName} as the base for a copy named ${copyName}. Open the copy and place a ${propName}.`)
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText(answer, { exact: true })).toBeVisible({ timeout: 45_000 })
    expect(copyId).toBeDefined()
    await expect(stage).toHaveAttribute('data-stage-editor', copyId!)
    const prop = stage.getByRole('region', { name: 'Scene objects' }).getByRole('listitem')
      .filter({ hasText: /^Rain shelter$/ })
    await expect(prop).toBeVisible()

    const snapshots = await page.evaluate(async ({ root, sourceId, copyId }) => {
      const source = (await (await fetch(`${root}/${sourceId}`)).json()).scene
      const copy = (await (await fetch(`${root}/${copyId}`)).json()).scene
      return { source, copy }
    }, { root, sourceId, copyId })
    expect(snapshots.source).toMatchObject({ id: sourceId, name: baseName, revision: 2 })
    expect(JSON.stringify(snapshots.source.state)).not.toContain(propName)
    expect(snapshots.copy).toMatchObject({ sourceSceneId: sourceId, name: copyName })
    expect(JSON.stringify(snapshots.copy.state)).toContain(propName)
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

test('Agent names placed models and primitives and preserves an instance rename in a scene copy', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-stage-names-e2e-'))
  const actorName = '门口守卫'
  const renamedActor = '雨夜值守'
  const markerName = 'Entrance Marker'
  const labels = [renamedActor, markerName, `${markerName}-2`]
  const answer = 'The guard and both entrance markers are on the stage.'
  let app: ElectronApplication | undefined
  let revision: number
  const model = await startModelServer((last) => {
    if (!last) return toolCall('inspect', 'inspect_camera_studio', {})
    if (!last.content.startsWith('{')) throw new Error(`${last.tool_call_id}: ${last.content}`)
    const response = JSON.parse(last.content)
    if (response.error) throw new Error(`${last.tool_call_id}: ${JSON.stringify(response.error)}`)
    const result = parseCameraAgentResult(response)
    const edit = (id: string, operation: object) => toolCall(id, 'edit_camera_studio_stage', {
      sceneId: result.sceneId, expectedRevision: revision, operation,
    })
    const marker = { type: 'placePrimitive', kind: 'box', name: markerName }
    if (result.type === 'inspect') {
      revision = result.revision
      if (last.tool_call_id === 'verify-rename') {
        expect(result.objects).toContainEqual(expect.objectContaining({ objectId: `model:${actorName}`, label: renamedActor }))
        return { content: answer }
      }
      return toolCall('find-model', 'list_camera_studio_resources', { sceneId: result.sceneId, kind: 'model', query: 'X Bot' })
    }
    if (result.type === 'listResources') {
      const [entry] = result.entries
      if (!entry) throw new Error('Missing X Bot model')
      return edit('place-actor', { type: 'placeModel', assetId: entry.id, name: actorName, position: { x: 0, y: 0, z: 0 } })
    }
    if (result.type === 'editStage') {
      revision = result.revision
      if (last.tool_call_id === 'place-actor') {
        expect(result.operation).toMatchObject({ type: 'placeModel', name: actorName, objectId: `model:${actorName}` })
        return edit('place-marker', { ...marker, position: { x: -5, y: 0, z: 0 } })
      }
      if (last.tool_call_id === 'place-marker') {
        expect(result.operation).toMatchObject({ type: 'placePrimitive', name: markerName, objectId: `model:${markerName}` })
        return edit('place-second-marker', { ...marker, position: { x: 5, y: 0, z: 0 } })
      }
      if (last.tool_call_id === 'place-second-marker') {
        expect(result.operation).toMatchObject({ type: 'placePrimitive', name: markerName, objectId: `model:${markerName}-2` })
        return edit('rename-actor', { type: 'renameObject', objectId: `model:${actorName}`, name: renamedActor })
      }
      expect(result.operation).toEqual({ type: 'renameObject', objectId: `model:${actorName}`, name: renamedActor })
      return toolCall('verify-rename', 'inspect_camera_studio', { sceneId: result.sceneId })
    }
    throw new Error(`Unexpected named placement reply for ${last.tool_call_id}`)
  })

  try {
    app = await launchCameraApp(workDir, model.baseUrl)
    const page = await app.firstWindow()
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const sceneId = await page.evaluate(async () => {
      async function create(url: string, name: string) {
        const response = await fetch(url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
        })
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      }
      const drama = await create('/api/dramas', 'Named placements drama')
      const { scene } = await create(`/api/dramas/${drama.id}/scenes3d`, 'Named placements scene')
      localStorage.setItem('dreamloom-language', 'en')
      return scene.id as string
    })
    await page.reload()
    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
    const stage = page.getByTestId('stage-editor')
    await expect(stage.getByRole('button', { name: 'Add camera', exact: true })).toBeEnabled({ timeout: 25_000 })
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const panel = page.getByTestId('pi-panel')
    await panel.getByRole('textbox').fill('Place X Bot as 门口守卫 and two boxes as entrance markers, then rename the guard to 雨夜值守.')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText(answer)).toBeVisible()
    const sceneObjects = stage.getByRole('region', { name: 'Scene objects' }).getByRole('listitem')
    for (const name of labels) {
      const row = sceneObjects.filter({ has: page.getByText(name, { exact: true }) }).last()
      await expect(row).toBeVisible()
    }
    await stage.getByRole('button', { name: 'Close scene', exact: true }).click()
    await expect(stage).toHaveCount(0)
    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
    for (const name of labels) {
      const row = sceneObjects.filter({ has: page.getByText(name, { exact: true }) }).last()
      await expect(row).toBeVisible()
    }
    await stage.getByRole('button', { name: 'Close scene', exact: true }).click()
    await expect(stage).toHaveCount(0)
    await page.getByRole('button', { name: 'Actions for scene Named placements scene' }).click()
    await page.getByRole('menuitem', { name: 'Duplicate scene' }).click()
    const copyDialog = page.getByRole('dialog', { name: 'Duplicate scene' })
    await copyDialog.getByRole('textbox', { name: 'Scene name' }).fill('Rainy version')
    await copyDialog.getByRole('button', { name: 'Duplicate scene', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Open scene Named placements scene' })).toBeVisible()
    await page.getByRole('button', { name: 'Open scene Rainy version' }).click()
    await expect(stage).not.toHaveAttribute('data-stage-editor', sceneId)
    await expect(sceneObjects.filter({ has: page.getByText(renamedActor, { exact: true }) }).last()).toBeVisible()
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

test('Agent transforms eight Forma chairs as a group, then moves and renames the third chair', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-forma-e2e-'))
  const built = 'Eight chairs share one model and a native group. Chair 3 was moved and renamed independently.'
  const inspectStoredChairs = 'Inspect the stored chair layout'
  const groupName = 'Audience chair row'
  const renamedChair = 'Aisle chair'
  const chairs = Array.from({ length: 8 }, (_, index) => ({
    name: `Chair ${index + 1}`, position: { x: index, y: 0, z: -1 },
  }))
  const thirdChair = 2
  const moved = { x: 2, y: 0, z: -2 }
  const rotation = { x: 0, y: Math.PI / 2, z: 0 }
  const translation = { x: 3, y: 0, z: 2 }
  const pivot = { x: 0, y: 0, z: -1 }
  const script = [
    '_backrest = box(0.45,0.06,0.46) | align(z,min,0) | move(0,0.19,0.44)',
    '_leg_1 = box(0.05,0.05,0.46) | align(z,min,0) | move(-0.18,-0.18,0)',
    '_leg_2 = box(0.05,0.05,0.46) | align(z,min,0) | move(0.18,-0.18,0)',
    '_leg_3 = box(0.05,0.05,0.46) | align(z,min,0) | move(-0.18,0.18,0)',
    '_leg_4 = box(0.05,0.05,0.46) | align(z,min,0) | move(0.18,0.18,0)',
    'chair = box(0.45,0.45,0.05) | align(z,min,0) | move(0,0,0.45)',
    '  | add(_backrest) | add(_leg_1) | add(_leg_2) | add(_leg_3) | add(_leg_4)',
  ].join('\n')
  const releasedForma = process.env.DREAMLOOM_CAMERA_E2E_USE_RELEASED_FORMA === '1'
  const formaVersion = releasedForma ? '1.3.3' : '1.3.0'
  const catalogUrl = releasedForma
    ? 'https://github.com/DivXPro/dreamhorse-skills/releases/download/skills-v0.1.2/skills-index.json'
    : 'https://test.dreamhorse.invalid/skills-index.json'
  const archiveUrl = 'https://test.dreamhorse.invalid/forma-1.3.0.json.gz'
  const runtime = {
    id: 'forma-3d', version: '0.4.5', source: 'npm',
    url: 'https://registry.npmjs.org/forma-3d/-/forma-3d-0.4.5.tgz',
    sha512: 'K4qMpTNS9VO/uPjDF1jLlk/D22ru4sFW1v0Jpt5Zx3dLZ8TxLXSEtuqwOz7OWpZ67fKGBkjBdXXNDKC2BlyjIw==',
    maxBytes: 8 * 1024 * 1024, entry: 'package/lib/edge.mjs', wasm: 'package/wasm/forma.wasm',
  }
  const modelingGuide = 'Create one Forma-Pipe script for one independently placeable object. Reuse its asset for the remaining placements.'
  const plugin = {
    id: 'forma', version: '1.3.0', kind: 'skills+runtime',
    skills: [{ id: 'forma', group: 'system', version: '1.3.0' }],
    tools: ['create_camera_studio_forma_model'], runtime,
  }
  const archive = gzipSync(JSON.stringify({
    schemaVersion: 1,
    files: {
      'plugin.json': Buffer.from(JSON.stringify(plugin)).toString('base64'),
      'skills/forma/SKILL.md': Buffer.from(
        `---\nname: forma\ndescription: Model in Forma\nmetadata:\n  version: "1.3.0"\n---\n\n${modelingGuide}\n`,
      ).toString('base64'),
    },
  }))
  const catalog = {
    schemaVersion: 2, releaseTag: 'skills-v0.1.0',
    plugins: [{
      ...plugin, description: 'Forma modeling for Camera Studio', archive: 'forma-1.3.0.json.gz',
      downloadUrl: archiveUrl, size: archive.length, sha256: createHash('sha256').update(archive).digest('hex'),
    }],
  }
  let app: ElectronApplication | undefined
  let assetId = ''
  let groupId = ''
  const objectIds: string[] = []
  function expectChairs(result: Extract<CameraAgentResult, { type: 'inspect' }>, afterIndividualEdit: boolean) {
    expect(result.groups).toEqual([{ groupId, name: groupName, objectIds }])
    expect(result.objects).toHaveLength(chairs.length)
    for (const [index, chair] of chairs.entries()) {
      const edited = afterIndividualEdit && index === thirdChair
      expect(result.objects).toContainEqual(expect.objectContaining({
        objectId: objectIds[index], label: edited ? renamedChair : chair.name, kind: 'model', mounted: true,
        position: edited ? moved : { x: expect.closeTo(3), y: expect.closeTo(0), z: expect.closeTo(1 - index) },
        rotation: { x: expect.closeTo(0), y: expect.closeTo(Math.PI / 2), z: expect.closeTo(0) },
      }))
    }
  }
  let input: { sceneId: string; expectedRevision: number; name: string; position: typeof moved }
  const model = await startModelServer((last, messages) => {
    const userIndex = messages.map(({ role }) => role).lastIndexOf('user')
    const userContent = messages[userIndex]?.content
    const userText = typeof userContent === 'string'
      ? userContent
      : userContent?.flatMap((part) => part.type === 'text' ? [part.text] : []).join(' ')
    const inspectionNumber = /Inspect the stored chair layout (\d+)\./.exec(userText ?? '')?.[1]
    if (inspectionNumber) {
      const inspection = messages.slice(userIndex + 1).filter(
        (message): message is LastToolMessage => message.role === 'tool' && message.tool_call_id === 'inspect-stored-chairs',
      ).at(-1)
      if (!inspection) return toolCall('inspect-stored-chairs', 'inspect_camera_studio', {})
      const stored = parseCameraAgentResult(JSON.parse(inspection.content))
      if (stored.type !== 'inspect') throw new Error('The stored chairs could not be inspected')
      expect(stored.sceneId).toBe(input.sceneId)
      expectChairs(stored, true)
      return { content: `Stored chair layout ${inspectionNumber} verified.` }
    }
    if (!last) {
      expect(messages.some(({ role, content }) => role === 'system' && content.includes(`[system] forma (version ${formaVersion})`))).toBe(true)
      return toolCall('skill', 'load_agent_skill', { skillId: 'forma' })
    }
    if (last.tool_call_id === 'skill') {
      expect(JSON.parse(last.content)).toMatchObject({
        skillId: 'forma', content: releasedForma ? expect.stringContaining('何时主动建组') : modelingGuide,
      })
      return toolCall('inspect', 'inspect_camera_studio', {})
    }
    const result = parseCameraAgentResult(JSON.parse(last.content))
    if (result.type === 'inspect' && last.tool_call_id === 'inspect') {
      input = { sceneId: result.sceneId, expectedRevision: result.revision, ...chairs[0]! }
      return toolCall('invalid', 'create_camera_studio_forma_model', { ...input, script: 'body = unknown_op()' })
    }
    if (result.type === 'createFormaModel' && 'error' in result) {
      expect(last.tool_call_id).toBe('invalid')
      expect(result.error).toMatchObject({ code: 'FORMA_MODEL_FAILED', message: expect.stringContaining('unknown_op') })
      return toolCall('build', 'create_camera_studio_forma_model', { ...input, script })
    }
    if (result.type === 'createFormaModel' && last.tool_call_id === 'build') {
      expect(result.revision).toBeGreaterThan(input.expectedRevision)
      assetId = result.assetId
      objectIds.push(result.objectId)
    }
    if (result.type === 'editStage' && result.operation.type === 'placeModel') {
      expect(result.operation.assetId).toBe(assetId)
      objectIds.push(result.operation.objectId)
    }
    if (result.type === 'createFormaModel' || (result.type === 'editStage' && result.operation.type === 'placeModel')) {
      const next = chairs[objectIds.length]
      if (next) {
        return toolCall(`place-${objectIds.length + 1}`, 'edit_camera_studio_stage', {
          sceneId: result.sceneId, expectedRevision: result.revision,
          operation: { type: 'placeModel', assetId, ...next },
        })
      }
      expect(new Set(objectIds).size).toBe(8)
      return toolCall('group', 'edit_camera_studio_stage', {
        sceneId: result.sceneId, expectedRevision: result.revision,
        operation: { type: 'createGroup', name: groupName, objectIds },
      })
    }
    if (result.type === 'editStage' && result.operation.type === 'createGroup') {
      groupId = result.operation.groupId
      return toolCall('transform-group', 'edit_camera_studio_stage', {
        sceneId: result.sceneId, expectedRevision: result.revision,
        operation: { type: 'transformGroup', groupId, translation, rotation, pivot },
      })
    }
    if (result.type === 'editStage' && result.operation.type === 'transformGroup') {
      return toolCall('verify-group', 'inspect_camera_studio', { sceneId: result.sceneId })
    }
    if (result.type === 'inspect' && last.tool_call_id === 'verify-group') {
      expectChairs(result, false)
      return toolCall('move', 'edit_camera_studio_stage', {
        sceneId: result.sceneId, expectedRevision: result.revision,
        operation: { type: 'transformModel', objectId: objectIds[thirdChair], transform: { position: moved } },
      })
    }
    if (result.type === 'editStage' && last.tool_call_id === 'move') {
      return toolCall('rename', 'edit_camera_studio_stage', {
        sceneId: result.sceneId, expectedRevision: result.revision,
        operation: { type: 'renameObject', objectId: objectIds[thirdChair], name: renamedChair },
      })
    }
    if (result.type === 'editStage' && last.tool_call_id === 'rename') {
      expect(result.operation).toEqual({ type: 'renameObject', objectId: objectIds[thirdChair], name: renamedChair })
      return toolCall('verify', 'inspect_camera_studio', { sceneId: result.sceneId })
    }
    if (result.type === 'inspect' && last.tool_call_id === 'verify') {
      expectChairs(result, true)
      return { content: built }
    }
    throw new Error(`Unexpected Forma tool reply for ${last.tool_call_id}`)
  })

  try {
    app = await launchCameraApp(workDir, model.baseUrl, { DREAMLOOM_AGENT_PLUGIN_CATALOG_URL: catalogUrl })
    const archivePath = join(workDir, 'agent-plugins', 'packages', 'forma', formaVersion, 'runtime', 'forma-3d-0.4.5.tgz')
    await expect(readFile(archivePath)).rejects.toMatchObject({ code: 'ENOENT' })
    await app.evaluate(({ dialog }, sources) => {
      dialog.showSaveDialog = async () => { throw new Error('Forma must not open a save dialog') }
      const fetch = globalThis.fetch
      let downloaded = false
      globalThis.fetch = async (input, options) => {
        const url = String(input)
        if (!sources.releasedForma && url === sources.catalogUrl) return Response.json(sources.catalog)
        if (!sources.releasedForma && url === sources.archiveUrl) return new Response(Uint8Array.from(Buffer.from(sources.archive, 'base64')))
        if (url === sources.runtimeUrl) {
          if (downloaded) throw new Error('Forma must reuse the verified archive')
          downloaded = true
        }
        return fetch(input, options)
      }
    }, { catalog, catalogUrl, archive: archive.toString('base64'), archiveUrl, runtimeUrl: runtime.url, releasedForma })
    const page = await app.firstWindow()
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const { dramaId, sceneId } = await page.evaluate(async () => {
      async function create(url: string, name: string) {
        const response = await fetch(url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
        })
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      }
      const drama = await create('/api/dramas', 'Forma drama')
      const { scene } = await create(`/api/dramas/${drama.id}/scenes3d`, 'Forma stage')
      localStorage.setItem('dreamloom-language', 'en')
      return { dramaId: drama.id as string, sceneId: scene.id as string }
    })
    await page.reload()
    const sidebar = page.locator('[data-app-sidebar]')
    await sidebar.getByRole('button', { name: 'Customize', exact: true }).click()
    const plugins = page.getByRole('main', { name: 'Plugins', exact: true })
    await plugins.getByRole('button', { name: 'Install Forma', exact: true }).click()
    await expect(plugins.getByText(`Installed ${formaVersion}`, { exact: true })).toBeVisible({ timeout: 45_000 })
    expect(createHash('sha512').update(await readFile(archivePath)).digest('base64')).toBe(runtime.sha512)

    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
    const stage = page.getByTestId('stage-editor')
    await expect(stage.getByRole('button', { name: 'Add camera', exact: true })).toBeEnabled({ timeout: 25_000 })
    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const panel = page.getByTestId('pi-panel')
    await panel.getByRole('textbox').fill(`Place eight identical custom chairs in a group named ${groupName}. Rotate and move the row, then move Chair 3 on its own and rename it ${renamedChair}.`)
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText(built)).toBeVisible({ timeout: 45_000 })
    const outline = stage.getByRole('region', { name: 'Scene objects' })
    const groupRow = outline.getByRole('listitem').filter({ has: page.getByText(groupName, { exact: true }) }).last()
    const renamedRow = groupRow.getByRole('listitem').filter({ has: page.getByText(renamedChair, { exact: true }) })
    await expect(groupRow).toBeVisible()
    await expect(groupRow.getByRole('listitem')).toHaveCount(chairs.length)
    await expect(renamedRow).toBeVisible()
    expect(model.tools.has('create_camera_studio_forma_model')).toBe(true)
    expect(model.failures).toEqual([])

    const persisted = await page.evaluate(async ({ dramaId, assetId, sceneId, objectIds, groupId }) => {
      const base = `/api/dramas/${dramaId}`
      const library = `${base}/stage-library`
      const { entries } = await fetch(`${library}/entries?kind=model`).then((response) => response.json())
      const entry = entries.find(({ id }: { id: string }) => id === assetId)
      const blob = await fetch(`${library}/blobs/${entry.blobId}`)
      const { scene } = await fetch(`${base}/scenes3d/${sceneId}`).then((response) => response.json())
      const state = JSON.stringify(scene.state)
      return {
        entry, count: entries.length,
        mimeType: blob.headers.get('content-type'),
        bytes: Array.from(new Uint8Array(await blob.arrayBuffer())),
        saved: objectIds.every((id) => state.includes(id.slice('model:'.length))),
        savedGroup: state.includes(groupId),
      }
    }, { dramaId, assetId, sceneId, objectIds, groupId })
    expect(persisted).toMatchObject({
      entry: { id: assetId, name: chairs[0]!.name, kind: 'model' }, count: 1,
      mimeType: 'model/gltf-binary', saved: true, savedGroup: true,
    })
    const glb = Buffer.from(persisted.bytes)
    expect(glb.subarray(0, 4).toString()).toBe('glTF')
    const data = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString())
    expect(data.nodes).toEqual([expect.objectContaining({ name: 'chair', mesh: 0 })])
    const bounds = data.accessors[data.meshes[0].primitives[0].attributes.POSITION]
    expect(bounds.min).toEqual([expect.closeTo(-0.225), 0, expect.closeTo(-0.225)])
    expect(bounds.max).toEqual([expect.closeTo(0.225), expect.closeTo(0.9), expect.closeTo(0.225)])

    await stage.getByRole('button', { name: 'Close scene', exact: true }).click()
    await expect(stage).toHaveCount(0)
    const backgroundWindowIds = () => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .filter((window) => window.webContents.getURL().includes('stage-background-editor'))
      .map((window) => window.id))
    async function inspectStoredLayout(number: number) {
      await panel.getByRole('textbox').fill(`${inspectStoredChairs} ${number}.`)
      await panel.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(panel.getByText(`Stored chair layout ${number} verified.`)).toBeVisible({ timeout: 25_000 })
    }
    await inspectStoredLayout(1)
    const firstBackground = await backgroundWindowIds()
    expect(firstBackground).toHaveLength(1)
    await inspectStoredLayout(2)
    expect(await backgroundWindowIds()).toEqual(firstBackground)
    await expect.poll(backgroundWindowIds, { timeout: 45_000 }).toEqual([])
    await inspectStoredLayout(3)
    const restoredBackground = await backgroundWindowIds()
    expect(restoredBackground).toHaveLength(1)
    expect(restoredBackground).not.toEqual(firstBackground)
    expect(model.failures).toEqual([])

    await page.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
    await expect(groupRow).toBeVisible({ timeout: 25_000 })
    expect(await backgroundWindowIds()).toEqual([])
    await expect(groupRow.getByRole('listitem')).toHaveCount(chairs.length)
    await expect(renamedRow).toBeVisible()
  } catch (error) {
    if (model.failures.length) console.error('Scripted model errors', model.failures)
    throw error
  } finally {
    await app?.close()
    await model.close()
    await rm(workDir, { recursive: true, force: true })
  }
})

test('Agent links the farmyard, opens it and returns both exports to the selected roll', async ({}, testInfo) => {
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-farmyard-e2e-'))
  const episodeId = 'episode_001'
  const scriptSceneId = 'scene_001'
  const rollId = 'proll_farmyard'
  const otherRollId = 'proll_other'
  const name = 'Farmhouse Yard'
  const answer = 'The farmyard still and video are on the selected production roll.'
  const output = { width: 1024, height: 576 }
  const position = { x: 2.8, y: 6.7, z: 14.6 }
  const rotation = { x: -0.35, y: 0.19, z: 0.05 }
  let stageId: string
  let cameraId: string
  let app: ElectronApplication | undefined
  let child: ReturnType<ElectronApplication['process']> | undefined
  const model = await startModelServer((last, messages) => {
    const result = last ? JSON.parse(last.content) : undefined
    switch (last?.tool_call_id) {
      case undefined:
        expect(messages.some((message) => message.role === 'system' && message.content.includes(`rollId=${rollId}`))).toBe(true)
        return toolCall('skill', 'load_agent_skill', { skillId: 'camera-studio-production' })
      case 'skill':
        expect(result.content).toContain('open_camera_studio_for_roll')
        return toolCall('list', 'list_camera_studio_scenes', {})
      case 'list':
        expect(result.scenes).toContainEqual({ sceneId: stageId, name })
        return toolCall('open', 'open_camera_studio_for_roll', { sceneId: stageId, rollId })
      case 'open':
        expect(result).toEqual({ type: 'openProductionStage', sceneId: stageId, episodeId, scriptSceneId, rollId, name })
        return toolCall('inspect', 'inspect_camera_studio', { sceneId: stageId })
      case 'inspect':
        expect(result).toMatchObject({ type: 'inspect', sceneId: stageId })
        return toolCall('create', 'add_camera_studio_camera', {
          sceneId: stageId, transform: { position: { ...position, z: position.z + 1 }, rotation },
        })
      case 'create':
        expect(result).toMatchObject({ type: 'createCamera', sceneId: stageId })
        cameraId = result.objectId
        return toolCall('adjust', 'update_camera_studio_camera', {
          sceneId: stageId, objectId: cameraId, expectedRevision: result.revision, position, rotation,
        })
      case 'adjust':
        expect(result).toMatchObject({ type: 'updateCamera', objectId: cameraId })
        return toolCall('active', 'activate_camera_studio_camera', { sceneId: stageId, objectId: cameraId })
      case 'active':
        expect(result).toMatchObject({ type: 'activateCamera', objectId: cameraId })
        return toolCall('still', 'export_camera_studio_still', { sceneId: stageId, rollId, cameraId, output, timeMs: 1000 })
      case 'still':
        expect(result).toMatchObject({ status: 'saved', production: { rollId, nodeId: expect.stringMatching(/^image:/) } })
        return toolCall('video', 'export_camera_studio_video', {
          sceneId: stageId, rollId, cameraId, output, range: { startMs: 1000, endMs: 2000 }, fps: 12,
        })
      case 'video':
        expect(result).toMatchObject({ status: 'saved', production: { rollId, nodeId: expect.stringMatching(/^video:/) } })
        return { content: answer }
      default:
        throw new Error('Unexpected farmyard tool response')
    }
  })

  try {
    app = await launchCameraApp(workDir, model.baseUrl)
    child = app.process()
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => { throw new Error('Production exports must skip the native dialog') }
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(20_000)
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const loadedCatalogFiles = new Set<string>()
    page.on('response', (response) => {
      const path = new URL(response.url()).pathname
      if (response.ok() && path.startsWith('/camera-studio-catalog/')) {
        loadedCatalogFiles.add(decodeURIComponent(path.slice(path.lastIndexOf('/') + 1)))
      }
    })
    const dramaId = await page.evaluate(async () => {
      localStorage.setItem('dreamloom-language', 'en')
      const response = await fetch('/api/dramas', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Farmyard verification' }),
      })
      if (!response.ok) throw new Error(await response.text())
      return (await response.json()).id as string
    })
    const session = createDramaSession({ ...seedFeatureFilm(), dramaId })
    session.upsertProductionRoll({ id: rollId, name: 'Farmyard roll', episodeId, sceneId: scriptSceneId, order: 0, createdAt: 1 })
    session.upsertProductionRoll({ id: otherRollId, name: 'Control roll', episodeId, sceneId: scriptSceneId, order: 1, createdAt: 1 })
    const snapshot = snapshotRowFromSession(session)
    const snapshotDto = { ...snapshot, snapshotBytes: bytesToBase64(snapshot.snapshotBytes), version: bytesToBase64(snapshot.version) }
    stageId = await page.evaluate(async ({ dramaId, snapshotDto, name, state }) => {
      const base = `/api/dramas/${dramaId}`
      const headers = { 'content-type': 'application/json' }
      async function ok(response: Response) {
        if (!response.ok) throw new Error(await response.text())
        return response
      }
      const snapshot = await fetch(`${base}/snapshot`, { method: 'PUT', headers, body: JSON.stringify(snapshotDto) })
      await ok(snapshot)
      const response = await ok(await fetch(`${base}/scenes3d`, { method: 'POST', headers, body: JSON.stringify({ name }) }))
      const { scene } = await response.json() as { scene: { id: string; revision: number } }
      await ok(await fetch(`${base}/scenes3d/${scene.id}`, {
        method: 'PUT', headers,
        body: JSON.stringify({ name, expectedRevision: scene.revision, state }),
      }))
      return scene.id
    }, { dramaId, snapshotDto, name, state: farmyardStage })

    const stageHash = `#/dramas/${dramaId}/stage/${stageId}`
    const rollHash = `#/dramas/${dramaId}/production/${episodeId}/${scriptSceneId}?roll=${rollId}`
    const linkedStageHash = `${stageHash}?episode=${episodeId}&scene=${scriptSceneId}&roll=${rollId}`
    await page.reload()
    await page.evaluate((hash) => { location.hash = hash }, rollHash)
    const editor = page.getByTestId('stage-editor')
    await expect(editor).toHaveCount(0)

    await page.getByRole('button', { name: 'DreamHorse', exact: true }).click()
    const panel = page.getByTestId('pi-panel')
    await panel.getByRole('textbox').fill('Attach and open Farmhouse Yard for this roll, frame the farmhouse, farmer and garden, then save a still and a short video to this roll.')
    await panel.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(panel.getByText(answer)).toBeVisible({ timeout: 80_000 })
    expect(model.failures).toEqual([])
    expect([...loadedCatalogFiles]).toEqual(expect.arrayContaining(farmyardCatalogFiles))
    const library = await page.evaluate(async (id) => {
      const response = await fetch(`/api/dramas/${id}/stage-library/entries`)
      if (!response.ok) throw new Error(await response.text())
      return response.json()
    }, dramaId)
    expect(library.entries).toEqual([])
    expect(new URL(page.url()).hash).toBe(linkedStageHash)
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(editor.getByRole('button', { name: 'Back to production canvas' })).toHaveCount(0)
    await editor.getByRole('button', { name: 'Close scene', exact: true }).click()
    await expect.poll(() => new URL(page.url()).hash).toBe(rollHash)
    await expect(page.getByTestId(`flow-stage-node-${stageId}`)).toBeVisible()

    const remote = createHttpDramaStore('/api', dramaId, async (input) => {
      const { status, text } = await page.evaluate(async (url) => {
        const response = await fetch(url)
        return { status: response.status, text: await response.text() }
      }, String(input))
      return new Response(text, { status })
    })
    const saved = await restoreDrama(remote, dramaId)
    const roll = saved.getProductionRoll(rollId)
    expect(roll?.stageNodes).toMatchObject([{ id: stageId, name }])
    expect(roll?.imageNodes).toHaveLength(1)
    expect(roll?.videoNodes).toHaveLength(1)
    const still = roll?.imageNodes?.[0]
    const video = roll?.videoNodes?.[0]
    expect(still).toMatchObject({ sourceStageId: stageId })
    expect(video).toMatchObject({ sourceStageId: stageId })
    expect(saved.getProductionRoll(otherRollId)).not.toHaveProperty('stageNodes')
    expect(saved.getProductionRoll(otherRollId)).not.toHaveProperty('imageNodes')
    expect(saved.getProductionRoll(otherRollId)).not.toHaveProperty('videoNodes')
    await expect(page.getByTestId(`flow-image-node-${still?.id}`)).toBeVisible()
    await expect(page.getByTestId(`flow-video-node-${video?.id}`)).toBeVisible()

    const download = async (assetId: string) => Buffer.from(await page.evaluate(async (url) => {
      const response = await fetch(url)
      if (!response.ok) throw new Error(await response.text())
      return [...new Uint8Array(await response.arrayBuffer())]
    }, `/api/dramas/${dramaId}/assets/${assetId}`))
    if (!still?.imageAssetId || !video?.assetId) throw new Error('Farmyard exports have no stored assets')
    const png = await download(still.imageAssetId)
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(png.readUInt32BE(16)).toBe(output.width)
    expect(png.readUInt32BE(20)).toBe(output.height)
    expect(png.byteLength).toBeGreaterThan(15_000)
    const clip = await download(video.assetId)
    expect(clip.byteLength).toBeGreaterThan(2_000)
    const extension = clip.subarray(4, 8).toString() === 'ftyp' ? 'mp4' : 'webm'
    if (extension === 'webm') expect(clip.subarray(0, 4).toString('hex')).toBe('1a45dfa3')
    const pngPath = testInfo.outputPath('farmyard.png')
    const videoPath = testInfo.outputPath(`farmyard.${extension}`)
    await mkdir(testInfo.outputDir, { recursive: true })
    await writeFile(pngPath, png)
    await writeFile(videoPath, clip)
    await testInfo.attach('Farmyard still from production', { path: pngPath, contentType: 'image/png' })
    await testInfo.attach('Farmyard video from production', { path: videoPath, contentType: `video/${extension}` })
    // Leaving the workspace closes its EventSource before Electron shuts down the local server.
    await page.evaluate(() => { location.hash = '#/dramas' })
    await expect(page.getByRole('button', { name: 'DreamHorse', exact: true })).toHaveCount(0)
    await app.close()
  } catch (error) {
    if (model.failures.length) console.error('Farmyard scripted model errors', model.failures)
    throw error
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGKILL')
      await exited
    }
    await model.close()
    await rm(workDir, { recursive: true, force: true })
  }
})
