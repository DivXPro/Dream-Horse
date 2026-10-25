import { useCallback, useRef, useState } from 'react'
import type { StageSceneDocument } from '@dreamloom/script-core'
import { appConfig } from '../config.js'
import { updateStageScene } from './api.js'

export type StageSaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'

function isRevisionConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as { code?: unknown; cause?: unknown }
  if (candidate.code === 'conflict') return true
  if (typeof candidate.cause !== 'object' || candidate.cause === null) return false
  return (candidate.cause as { status?: unknown }).status === 409
}

export function useStageAutosave(scene: StageSceneDocument) {
  const [status, setStatus] = useState<StageSaveStatus>('saved')
  const [error, setError] = useState<unknown>(null)
  const latestState = useRef<unknown>(scene.state)
  const editVersion = useRef(0)
  const savedVersion = useRef(0)
  const revision = useRef(scene.revision)
  const conflict = useRef(false)
  const queue = useRef<Promise<void>>(Promise.resolve())

  const flush = useCallback((): Promise<void> => {
    const request = queue.current.then(async () => {
      const content = latestState.current
      if (content === undefined || conflict.current || savedVersion.current === editVersion.current) return
      const savingVersion = editVersion.current
      setStatus('saving')
      try {
        const next = await updateStageScene(
          { baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''), workspaceId: scene.workspaceId },
          scene.id,
          { name: scene.name, state: content, expectedRevision: revision.current },
        )
        revision.current = next.revision
        savedVersion.current = savingVersion
        setError(null)
        setStatus(editVersion.current === savingVersion ? 'saved' : 'dirty')
      } catch (cause) {
        setError(cause)
        setStatus(isRevisionConflict(cause) ? 'conflict' : 'error')
        if (isRevisionConflict(cause)) conflict.current = true
        throw cause
      }
    })
    queue.current = request.catch(() => {})
    return request
  }, [scene.id, scene.name, scene.workspaceId])

  const onStateChange = useCallback((content: unknown) => {
    latestState.current = content
    editVersion.current += 1
    if (!conflict.current) {
      setError(null)
      setStatus('dirty')
      void flush().catch(() => {})
    }
  }, [flush])

  return { status, error, onStateChange, flush, retry: flush }
}
