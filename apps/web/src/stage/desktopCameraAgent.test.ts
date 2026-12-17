// @vitest-environment node

import type { IProject } from '@dreamerbird/core'
import { expect, test, vi } from 'vitest'
import type { CameraIpc } from '../../../desktop/src/camera-protocol.js'
import { listenForDesktopCameraAgent } from './desktopCameraAgent'
import { stageModeling, withModelingAccess } from './modelingAccess'

test('ending a desktop turn revokes the active modeling lease and cancels its queued edits only', async () => {
  let command!: Parameters<CameraIpc['onAgentCommand']>[0]
  let end!: Parameters<CameraIpc['onAgentTurnEnded']>[0]
  const ipc: Pick<CameraIpc, 'onAgentCommand' | 'onAgentCancel' | 'onAgentTurnEnded'> = {
    onAgentCommand(handler) { command = handler; return vi.fn() },
    onAgentCancel: () => vi.fn(),
    onAgentTurnEnded(handler) { end = handler; return vi.fn() },
  }
  const project = {} as IProject
  const executed: number[] = []
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  const release = vi.fn(() => expect(stageModeling.agentEditLease(project)).toBeUndefined())
  const agent = listenForDesktopCameraAgent(ipc as CameraIpc, ({ id, sceneId }, signal) =>
    withModelingAccess(project, signal, async () => {
      executed.push(id)
      await pending
      signal.throwIfAborted()
      return { type: 'validatePipe' as const, sceneId, revision: 3, steps: 1, assetIds: [] }
    }), release)
  const request = (id: number, turnId: string) => command({
    id, turnId, dramaId: 'drama', sceneId: 'scene', command: { type: 'validatePipe', sceneId: 'scene', script: 'a = mesh()' },
  })
  try {
    const results = Promise.allSettled([request(1, 'old'), request(2, 'old'), request(3, 'new')])
    await vi.waitFor(() => expect(stageModeling.agentEditLease(project)).toBeDefined())
    end('old')
    expect(release).toHaveBeenCalledWith('old')
    finish()
    expect((await results).map(r => r.status)).toEqual(['rejected', 'rejected', 'fulfilled'])
    expect(executed).toEqual([1, 3])
  } finally {
    finish()
    agent.dispose()
  }
})
