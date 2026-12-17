import type { WorkbenchHandle } from '@dreamerbird/workbench'
import type { StageSceneSummary } from '@dreamloom/script-core'
import { cameraPreviewCaptureSize } from '@dreamloom/script-core/camera-agent'
import { withEditorOnlyHidden } from '@camera-sdk/editorOnly'
import { getExportRenderContext } from '@camera-sdk/videoExport/exportRenderContext'
import { drawPixels, ExportFrameRenderer } from '@camera-sdk/videoExport/sceneCapture'
import { PerspectiveCamera } from 'three'
import { stageFetch, stageSceneUrl } from './api.js'
import { waitForCameraModels } from './cameraAgent.js'
import type { StagePreviewCamera } from './cameraPreviewRenderer.js'
import { createIsolatedStageRenderer } from './isolatedStageRenderer.js'
import { currentStageView, readStageView } from './viewPersistence.js'

type CoverCamera = Exclude<StagePreviewCamera, { observe: string }>
type CoverView = { reference: CoverCamera; timeMs: number }
type PendingCover = { view?: CoverView; frame?: HTMLCanvasElement }
type CoverSource = Pick<StageSceneSummary, 'revision' | 'coverLocked' | 'coverVersion'>
type CoverConfig = {
  sceneId: string
  dramaId: string
  libraryBaseUrl: string
  container: HTMLElement
  editor(): WorkbenchHandle | undefined | null
}

function renderMountedCover(container: HTMLElement, reference: CoverCamera) {
  const context = getExportRenderContext()
  if (!context || !container.contains(context.renderer.domElement)) return
  const { width, height } = cameraPreviewCaptureSize
  const camera = new PerspectiveCamera()
  if ('key' in reference) {
    const shot = context.getCamera(reference.key)
    if (!shot) return
    camera.copy(shot, false)
  } else {
    const { position, target, fov } = reference.view
    camera.position.copy(position)
    camera.lookAt(target.x, target.y, target.z)
    if (fov !== undefined) camera.fov = fov
  }
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  const frame = new ExportFrameRenderer(context.renderer, width, height)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const pixels = withEditorOnlyHidden(() => frame.render(context.scene, camera))
    drawPixels(canvas, pixels, width, height)
    return canvas
  } finally {
    frame.dispose()
  }
}

function encodeCover(canvas: HTMLCanvasElement) {
  return new Promise<string>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('Cover encoding failed'))
      const reader = new FileReader()
      reader.onerror = () => reject(reader.error)
      reader.onload = () => {
        const data = String(reader.result)
        resolve(data.slice(data.indexOf(',') + 1))
      }
      reader.readAsDataURL(blob)
    }, 'image/jpeg', 0.85)
  })
}

export function createSceneCover(config: CoverConfig, source: CoverSource) {
  const { sceneId, dramaId, libraryBaseUrl } = config
  const projectId = 'stage:' + sceneId
  const url = stageSceneUrl({ baseUrl: libraryBaseUrl, dramaId }, sceneId) + '/cover'
  let revision = source.revision
  let lock = source.coverLocked ? source.coverVersion : undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let automatic: AbortController | undefined
  let pending: PendingCover | undefined
  let manual = false
  let pendingSnapshot: unknown

  async function viewpoint(): Promise<CoverView> {
    const api = config.editor()?.api
    const view = currentStageView(config.container) ?? readStageView(projectId)
    const [camera, sequence] = await Promise.all([api?.view.getState(), api?.sequence.getState()])
    const reference: CoverCamera = camera?.shotView && camera.activeCameraKey
      ? { key: camera.activeCameraKey }
      : { view: view ?? { position: { x: 4, y: 3, z: 6 }, target: { x: 0, y: 1, z: 0 } } }
    return { reference, timeMs: (sequence?.position ?? 0) * 1000 }
  }

  async function renderSnapshot(snapshot: unknown, camera: CoverView, signal: AbortSignal) {
    const renderer = createIsolatedStageRenderer({ projectId, dramaId, libraryBaseUrl })
    try {
      const { reference, timeMs } = camera
      const [frame] = await renderer.preview(snapshot, reference, [timeMs], signal)
      if (!frame) throw new Error('Missing preview frame')
      const bitmap = await createImageBitmap(new Blob([frame.data], { type: 'image/png' }))
      try {
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Canvas unavailable')
        context.drawImage(bitmap, 0, 0)
        return canvas
      } finally {
        bitmap.close()
      }
    } finally {
      renderer.dispose()
    }
  }

  async function render(camera: CoverView, signal: AbortSignal) {
    const api = config.editor()?.api
    const { reference } = camera
    if (api && config.container.isConnected) {
      await waitForCameraModels(api, signal, 'key' in reference ? `camera:${reference.key}` : undefined)
    }
    signal.throwIfAborted()
    return renderMountedCover(config.container, reference)
  }

  async function save(canvas: HTMLCanvasElement, expectedRevision: number, locked: boolean, signal: AbortSignal) {
    const jpeg = await encodeCover(canvas)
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
    const job: PendingCover = {}
    pending = job
    const ready = viewpoint().then((view) => { job.view = view }).catch(() => {})
    timer = setTimeout(() => {
      automatic = new AbortController()
      const signal = AbortSignal.any([automatic.signal, AbortSignal.timeout(30_000)])
      void ready.then(async () => {
        if (!job.view || signal.aborted) return
        const canvas = job.frame ?? await render(job.view, signal) ?? await renderSnapshot(snapshot, job.view, signal)
        if (pending === job) pending = undefined
        await save(canvas, savedRevision, false, signal)
      }).catch((error) => {
        if (!signal.aborted) console.warn('Stage cover render failed', error)
      }).finally(() => {
        if (pending === job) pending = undefined
      })
    }, 1500)
  }

  return {
    saved,
    prepareExit() {
      if (!pending?.view || pending.frame) return
      // The editor may close during the debounce delay. Keep just the pixels for the pending save.
      try {
        const frame = renderMountedCover(config.container, pending.view.reference)
        if (frame) pending.frame = frame
      } catch (error) {
        console.warn('Stage cover capture failed', error)
      }
    },
    locked: () => !!lock,
    async setCover(locked: boolean) {
      const editor = config.editor()
      if (!editor || manual) throw new Error('Editor unavailable')
      manual = true
      pending = undefined
      clearTimeout(timer)
      automatic?.abort()
      try {
        await editor.flushState()
        const camera = await viewpoint()
        const signal = AbortSignal.timeout(30_000)
        const expectedRevision = revision
        const canvas = await render(camera, signal)
        if (!canvas) throw new Error('Editor unavailable')
        await save(canvas, expectedRevision, locked, signal)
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
