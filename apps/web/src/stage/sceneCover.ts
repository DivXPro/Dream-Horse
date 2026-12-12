import type { CameraStudioHandle } from '@dreamerbird/camera-studio'
import type { StageSceneSummary } from '@dreamloom/script-core'
import { stageFetch, stageSceneUrl } from './api.js'
import type { StagePreviewCamera } from './cameraPreviewRenderer.js'
import { createIsolatedStageRenderer } from './isolatedStageRenderer.js'
import { currentStageView, readStageView } from './viewPersistence.js'

type CoverView = { reference: StagePreviewCamera; timeMs: number }
type CoverSource = Pick<StageSceneSummary, 'revision' | 'coverLocked' | 'coverVersion'>
type CoverConfig = {
  sceneId: string
  dramaId: string
  libraryBaseUrl: string
  container: HTMLElement
  editor(): CameraStudioHandle | undefined | null
}

async function encodeCover(data: ArrayBuffer) {
  const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }))
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable')
    context.drawImage(bitmap, 0, 0)
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
    return dataUrl.slice(dataUrl.indexOf(',') + 1)
  } finally {
    bitmap.close()
  }
}

export function createSceneCover(config: CoverConfig, source: CoverSource) {
  const { sceneId, dramaId, libraryBaseUrl } = config
  const projectId = 'stage:' + sceneId
  const url = stageSceneUrl({ baseUrl: libraryBaseUrl, dramaId }, sceneId) + '/cover'
  let revision = source.revision
  let lock = source.coverLocked ? source.coverVersion : undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let automatic: AbortController | undefined
  let manual = false
  let pendingSnapshot: unknown

  async function viewpoint(): Promise<CoverView> {
    const api = config.editor()?.api
    const view = currentStageView(config.container) ?? readStageView(projectId)
    const [camera, sequence] = await Promise.all([api?.view.getState(), api?.sequence.getState()])
    const reference: StagePreviewCamera = camera?.shotView && camera.activeCameraKey
      ? { key: camera.activeCameraKey }
      : { view: view ?? { position: { x: 4, y: 3, z: 6 }, target: { x: 0, y: 1, z: 0 } } }
    return { reference, timeMs: (sequence?.position ?? 0) * 1000 }
  }

  async function capture(
    snapshot: unknown,
    expectedRevision: number,
    camera: CoverView,
    locked: boolean,
    signal: AbortSignal,
  ) {
    const renderer = createIsolatedStageRenderer({ projectId, dramaId, libraryBaseUrl })
    try {
      const { reference, timeMs } = camera
      const [frame] = await renderer.preview(snapshot, reference, [timeMs], signal)
      if (!frame) throw new Error('Missing preview frame')
      const jpeg = await encodeCover(frame.data)
      signal.throwIfAborted()
      const result = await stageFetch<{ coverVersion: string }>(fetch, url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jpeg, expectedRevision, locked, previousLock: lock ?? null }),
        signal,
      })
      signal.throwIfAborted()
      lock = locked ? result.coverVersion : undefined
      window.dispatchEvent(new CustomEvent('stage-cover-saved', {
        detail: { dramaId, sceneId, version: result.coverVersion },
      }))
    } finally {
      renderer.dispose()
    }
  }

  function saved(snapshot: unknown, savedRevision: number) {
    revision = savedRevision
    if (manual) {
      pendingSnapshot = snapshot
      return
    }
    if (lock || !snapshot) return
    clearTimeout(timer)
    automatic?.abort()
    const camera = viewpoint().catch(() => null)
    // Keep the detached snapshot available when the user has already returned to the catalog.
    timer = setTimeout(() => {
      automatic = new AbortController()
      const signal = AbortSignal.any([automatic.signal, AbortSignal.timeout(30_000)])
      void camera.then((view) => {
        if (view && !signal.aborted) return capture(snapshot, savedRevision, view, false, signal)
      }).catch((error) => {
        if (!signal.aborted) console.warn('Stage cover render failed', error)
      })
    }, 1500)
  }

  return {
    saved,
    locked: () => !!lock,
    async setCover(locked: boolean) {
      const editor = config.editor()
      if (!editor || manual) throw new Error('Editor unavailable')
      manual = true
      clearTimeout(timer)
      automatic?.abort()
      try {
        await editor.flushState()
        const camera = await viewpoint()
        await capture(editor.getCommittedSceneState(), revision, camera, locked, AbortSignal.timeout(30_000))
        pendingSnapshot = undefined
      } finally {
        manual = false
        if (pendingSnapshot) {
          saved(pendingSnapshot, revision)
          pendingSnapshot = undefined
        }
      }
    },
  }
}
