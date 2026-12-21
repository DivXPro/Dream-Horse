import { EventEmitter } from 'node:events'
import { CameraAgentError, type CameraAgentCapability, type CameraAgentExecutor } from '@dreamloom/script-core/camera-agent'
import { expect, test, vi } from 'vitest'
import { createDesktopAgentProcess } from '../src/agent-process.js'
import { createCameraWorkerClient } from '../src/agent-camera-process.js'

const scope = { dramaId: 'drama_1', userId: 'user_1', sessionId: 'session_1' }
const destination = { sceneId: 'stage_1', rollId: 'roll_1', episodeId: 'episode_1', scriptSceneId: 'scene_1' }
const receipt = { rollId: destination.rollId, assetId: 'asset_1', nodeId: 'image:still_1' }

function pair(bind: CameraAgentCapability) {
  const child = Object.assign(new EventEmitter(), {
    kill: () => { child.emit('exit', 0); return true },
    postMessage: (message: unknown) => queueMicrotask(() => worker.receive(structuredClone(message))),
  })
  const worker = createCameraWorkerClient((message) => queueMicrotask(() => child.emit('message', structuredClone(message))))
  const agent = createDesktopAgentProcess(() => child)
  agent.start({ systemOrigin: 'http://127.0.0.1:3000', dataDir: '/data', skillsDir: 'file:///skills/' })
  child.emit('spawn')
  child.emit('message', { port: 4321 })
  const turn = agent.remoteAgent.openCameraTurn(scope, bind(scope))!
  const execute = worker.forTurn(turn.id)(scope)
  return { child, agent, worker, turn, execute }
}

test('only an active chat turn can operate its bound scene through the Camera Studio command schema', async () => {
  let sceneId = 'at_start'
  const bind: CameraAgentCapability = () => {
    const bound = sceneId
    return async () => ({ type: 'inspect', sceneId: bound, name: bound, cameras: [], revision: 0, activeCameraId: null })
  }
  const { agent, worker, turn, execute } = pair(bind)
  try {
    sceneId = 'later'
    const next = agent.remoteAgent.openCameraTurn(scope, bind(scope))!
    expect(agent.remoteAgent.isCameraTurnActive(turn.id, scope)).toBe(true)
    expect(agent.remoteAgent.isCameraTurnActive(turn.id, { ...scope, sessionId: 'other' })).toBe(false)
    await expect(execute({ type: 'inspect' })).resolves.toMatchObject({ sceneId: 'at_start' })
    await expect(execute({ type: 'close' } as never)).rejects.toMatchObject({ code: 'COMMAND_FAILED' })
    turn.close()
    expect(agent.remoteAgent.isCameraTurnActive(turn.id, scope)).toBe(false)
    await expect(execute({ type: 'inspect' })).rejects.toMatchObject({ code: 'EDITOR_UNAVAILABLE' })
    await expect(worker.forTurn(next.id)(scope)({ type: 'inspect' })).resolves.toMatchObject({ sceneId: 'later' })
  } finally {
    await agent.close()
  }
})

test('a production export completes only after the bound tool saves the rendered bytes to its roll', async () => {
  const output = { kind: 'image', mimeType: 'image/png', fileName: 'farm.png', data: Uint8Array.of(1, 2, 3).buffer } as const
  const { agent, execute } = pair(() => async (command, signal, save) => {
    if (command.type !== 'exportStill' || !signal || !save) throw new CameraAgentError('COMMAND_FAILED')
    const production = await save(destination, output, signal)
    return { type: command.type, sceneId: destination.sceneId, status: 'saved', production }
  })
  try {
    const save = vi.fn<NonNullable<Parameters<CameraAgentExecutor>[2]>>(async (target, file) => {
      expect(target).toEqual(destination)
      expect(file).toEqual(output)
      return receipt
    })
    const command = { type: 'exportStill', sceneId: destination.sceneId, rollId: destination.rollId } as const
    await expect(execute(command, undefined, save)).resolves.toMatchObject({ status: 'saved', production: receipt })
    await expect(execute({ ...command, rollId: 'other' }, undefined, save)).rejects.toMatchObject({
      code: 'PRODUCTION_DESTINATION_UNAVAILABLE',
    })
    expect(save).toHaveBeenCalledTimes(1)
  } finally {
    await agent.close()
  }
})

test('closing the editor cancels a production save in the worker before its renderer reply arrives', async () => {
  const render = new AbortController()
  let saving!: (signal: AbortSignal) => void
  const upload = new Promise<AbortSignal>((resolve) => { saving = resolve })
  let finishRender!: () => void
  const rendered = new Promise<void>((resolve) => { finishRender = resolve })
  const { agent, execute } = pair(() => async (_command, _signal, save) => {
    try {
      await save!(destination, {
        kind: 'video', mimeType: 'video/webm', fileName: 'clip.webm', data: new ArrayBuffer(1),
      }, render.signal)
    } finally {
      await rendered
    }
    throw new CameraAgentError('ABORTED')
  })
  try {
    const rejected = expect(execute({
      type: 'exportVideo', sceneId: destination.sceneId, rollId: destination.rollId,
    }, undefined, (_target, _output, signal) => new Promise((_resolve, reject) => {
      saving(signal)
      signal.addEventListener('abort', () => reject(new CameraAgentError('ABORTED')), { once: true })
    }))).rejects.toMatchObject({ code: 'ABORTED' })
    const savingSignal = await upload
    render.abort()
    await vi.waitFor(() => expect(savingSignal.aborted).toBe(true))
    finishRender()
    await rejected
  } finally {
    finishRender()
    await agent.close()
  }
})

test.each(['tool', 'turn', 'exit'] as const)('canceling the %s interrupts work already dispatched to the editor', async (cause) => {
  let started!: (signal: AbortSignal) => void
  const dispatched = new Promise<AbortSignal>((resolve) => { started = resolve })
  const abort = new AbortController()
  const { agent, child, turn, execute } = pair(() => (_command, signal) => new Promise((_resolve, reject) => {
    started(signal!)
    signal!.addEventListener('abort', () => reject(new CameraAgentError('ABORTED')), { once: true })
  }))
  try {
    const response = execute({ type: 'inspect' }, abort.signal)
    const rejected = cause === 'exit' ? undefined : expect(response).rejects.toMatchObject({ code: 'ABORTED' })
    const hostSignal = await dispatched
    if (cause === 'exit') child.emit('exit', 1)
    else if (cause === 'turn') turn.close()
    else abort.abort()
    await vi.waitFor(() => expect(hostSignal.aborted).toBe(true))
    if (rejected) await rejected
    else expect(agent.remoteAgent.isCameraTurnActive(turn.id, scope)).toBe(false)
  } finally {
    await agent.close()
  }
})

test('Pipe diagnostics survive the camera worker round trip', async () => {
  const pipe = { code: 'CAPABILITY_UNAVAILABLE', command: 'solid', message: 'READ_ONLY', line: 1, column: 5 }
  const { agent, execute } = pair(() => async () => { throw new CameraAgentError('COMMAND_FAILED', pipe) })
  try {
    await expect(execute({ type: 'validatePipe', sceneId: 'stage_1', script: 'p = solid("result = box(1,1,1)")' }))
      .rejects.toMatchObject({ code: 'COMMAND_FAILED', pipe })
  } finally {
    await agent.close()
  }
})
