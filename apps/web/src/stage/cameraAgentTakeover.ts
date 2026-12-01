import { CameraAgentError } from '@dreamloom/script-core'
import type { CameraStudioHandle } from '@dreamerbird/camera-studio'
import type { CameraAgentViewState } from '../../../desktop/src/camera-protocol.js'
import type { CameraAgentView } from './cameraAgent.js'
import { assertCameraAgentActive } from './desktopCamera.js'

export function createCameraAgentTakeover(
  setReadOnly: CameraStudioHandle['setReadOnly'],
  onChange: (locked: boolean) => void,
  onRelease: () => void = () => {},
  render: Pick<CameraAgentView, 'preview' | 'export' | 'sampleObjects'> = {},
) {
  let current: {
    id: string
    ready: Promise<void>
    view: CameraAgentView
    pending: Set<Promise<unknown>>
    ending: boolean
  } | undefined
  let unlocking = Promise.resolve()

  function release(id?: string) {
    const turn = current
    if (!turn || (id && turn.id !== id) || turn.ending) return unlocking
    turn.ending = true
    unlocking = Promise.allSettled([turn.ready, ...turn.pending]).then(async () => {
      onRelease()
      await setReadOnly(false)
    }).finally(() => {
      current = undefined
      onChange(false)
    })
    return unlocking
  }

  return {
    locked: () => current !== undefined,
    release,
    async run<Result>(id: string | undefined, signal: AbortSignal, execute: (view: CameraAgentView) => Promise<Result>, initialView?: CameraAgentViewState) {
      if (!id) return execute({ timeSeconds: 0, ...render })
      if (current?.ending) await unlocking
      assertCameraAgentActive(signal)
      if (current && current.id !== id) throw new CameraAgentError('EDITOR_UNAVAILABLE')
      if (!current) {
        current = {
          id, view: { timeSeconds: 0, ...initialView, ...render }, pending: new Set(), ending: false,
          ready: Promise.resolve().then(() => setReadOnly(true)),
        }
        onChange(true)
      }
      const turn = current
      const command = turn.ready.then(() => {
        assertCameraAgentActive(signal)
        return execute(turn.view)
      })
      turn.pending.add(command)
      try {
        return await command
      } finally {
        turn.pending.delete(command)
      }
    },
  }
}
