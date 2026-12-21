import { _roots } from '@react-three/fiber'

const STORAGE_PREFIX = 'dreamloom.stage-view.v1'
const SAVE_DELAY_MS = 250
const ATTACH_TIMEOUT_MS = 15_000

type VectorLike = {
  x: number
  y: number
  z: number
  set?: (x: number, y: number, z: number) => unknown
}

export type StageView = {
  position: { x: number; y: number; z: number }
  target: { x: number; y: number; z: number }
}

export type StageViewControls = {
  enabled?: boolean
  object: {
    position: VectorLike
    fov?: number
    updateMatrixWorld?: () => void
  }
  target: VectorLike
  update?: () => void
  addEventListener?: (type: string, listener: () => void) => void
  removeEventListener?: (type: string, listener: () => void) => void
}

type StorageReader = Pick<Storage, 'getItem'>
type StorageWriter = Pick<Storage, 'setItem'>
type RootState = {
  controls: unknown
  camera: unknown
  invalidate: () => void
  gl?: { domElement?: unknown }
}

export function stageViewStorageKey(projectId: string): string {
  return `${STORAGE_PREFIX}:${projectId}`
}

function browserStorage(): Storage | undefined {
  if (typeof window === 'undefined') return undefined
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

function isVector(value: unknown): value is { x: number; y: number; z: number } {
  if (!value || typeof value !== 'object') return false
  const { x, y, z } = value as Record<string, unknown>
  return typeof x === 'number' && Number.isFinite(x) &&
    typeof y === 'number' && Number.isFinite(y) &&
    typeof z === 'number' && Number.isFinite(z)
}

function isStageView(value: unknown): value is StageView {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return isVector(record.position) && isVector(record.target)
}

export function readStageView(projectId: string, storage: StorageReader | undefined = browserStorage()): StageView | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(stageViewStorageKey(projectId))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isStageView(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function writeStageView(projectId: string, view: StageView, storage: StorageWriter | undefined = browserStorage()): void {
  if (!storage) return
  try {
    storage.setItem(stageViewStorageKey(projectId), JSON.stringify(view))
  } catch {}
}

export function captureStageView(controls: Pick<StageViewControls, 'object' | 'target'>): StageView | null {
  const { position } = controls.object
  const { target } = controls
  if (!isVector(position) || !isVector(target)) return null
  return {
    position: { x: position.x, y: position.y, z: position.z },
    target: { x: target.x, y: target.y, z: target.z },
  }
}

export function applyStageView(view: StageView, controls: Pick<StageViewControls, 'object' | 'target' | 'update'>): boolean {
  const { position } = controls.object
  const { target } = controls
  if (typeof position.set !== 'function' || typeof target.set !== 'function') return false
  position.set(view.position.x, view.position.y, view.position.z)
  target.set(view.target.x, view.target.y, view.target.z)
  controls.update?.()
  controls.object.updateMatrixWorld?.()
  return true
}

function sameStageView(left: StageView | undefined, right: StageView): boolean {
  if (!left) return false
  return left.position.x === right.position.x &&
    left.position.y === right.position.y &&
    left.position.z === right.position.z &&
    left.target.x === right.target.x &&
    left.target.y === right.target.y &&
    left.target.z === right.target.z
}

function findRootState(container: HTMLElement): RootState | undefined {
  for (const root of _roots.values()) {
    if (root.state.status !== 'open') continue
    const state = root.store.getState()
    const canvas = state.gl?.domElement
    if (canvas instanceof HTMLElement && container.contains(canvas)) {
      return state as unknown as RootState
    }
  }
  return undefined
}

export function currentStageView(container: HTMLElement) {
  const controls = findRootState(container)?.controls
  if (!isStageViewControls(controls)) return null
  const view = captureStageView(controls)
  return view && { ...view, ...(controls.object.fov && { fov: controls.object.fov }) }
}

function isStageViewControls(value: unknown): value is StageViewControls {
  if (!value || typeof value !== 'object') return false
  const controls = value as Partial<StageViewControls>
  return !!controls.object && typeof controls.object === 'object' &&
    isVector(controls.object.position) &&
    isVector(controls.target)
}

export function attachStageViewPersistence({
  projectId,
  container,
  storage = browserStorage(),
  saveDelayMs = SAVE_DELAY_MS,
  attachTimeoutMs = ATTACH_TIMEOUT_MS,
}: {
  projectId: string
  container: HTMLElement
  storage?: Storage | undefined
  saveDelayMs?: number
  attachTimeoutMs?: number
}): () => void {
  if (!storage) return () => {}

  let disposed = false
  let waitTimer: ReturnType<typeof setTimeout> | undefined
  let detach: (() => void) | undefined
  const deadline = Date.now() + attachTimeoutMs

  const waitForControls = () => {
    waitTimer = undefined
    if (disposed) return
    const state = findRootState(container)
    const controls = state?.controls
    if (!state || !isStageViewControls(controls)) {
      if (Date.now() < deadline) waitTimer = setTimeout(waitForControls, 100)
      return
    }
    detach = bindStageView(projectId, state, controls, storage, saveDelayMs)
  }

  waitForControls()
  return () => {
    disposed = true
    if (waitTimer) clearTimeout(waitTimer)
    detach?.()
    detach = undefined
  }
}

function bindStageView(projectId: string, state: RootState, controls: StageViewControls, storage: Storage, saveDelayMs: number) {
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let lastSaved = readStageView(projectId, storage) ?? undefined

  const saveNow = () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = undefined
    }
    if (controls.enabled === false) return
    const view = captureStageView(controls)
    if (!view || sameStageView(lastSaved, view)) return
    writeStageView(projectId, view, storage)
    lastSaved = view
  }

  const scheduleSave = () => {
    if (controls.enabled === false) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(saveNow, saveDelayMs)
  }

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') saveNow()
  }

  if (lastSaved) {
    applyStageView(lastSaved, controls)
    state.invalidate()
  }

  controls.addEventListener?.('change', scheduleSave)
  window.addEventListener('pagehide', saveNow)
  document.addEventListener('visibilitychange', onVisibilityChange)

  return () => {
    saveNow()
    controls.removeEventListener?.('change', scheduleSave)
    window.removeEventListener('pagehide', saveNow)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}
