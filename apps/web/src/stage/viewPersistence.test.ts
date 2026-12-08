import { _roots } from '@react-three/fiber'
import { afterEach, expect, test, vi } from 'vitest'
import {
  applyStageView,
  attachStageViewPersistence,
  captureStageView,
  readStageView,
  stageViewStorageKey,
  writeStageView,
  type StageView,
  type StageViewControls,
} from './viewPersistence.js'

const view: StageView = {
  position: { x: 4.5, y: 3.25, z: -8 },
  target: { x: 1, y: 2, z: 0.5 },
}

function vector(x = 0, y = 0, z = 0) {
  return {
    x,
    y,
    z,
    set(nextX: number, nextY: number, nextZ: number) {
      this.x = nextX
      this.y = nextY
      this.z = nextZ
    },
  }
}

function controls() {
  const position = vector()
  const target = vector()
  const updateMatrixWorld = vi.fn()
  const update = vi.fn()
  const eventTarget = new EventTarget()
  const value = Object.assign(eventTarget, {
    enabled: true,
    object: { position, updateMatrixWorld },
    target,
    update,
  })
  return { value: value as unknown as StageViewControls, position, target, update, updateMatrixWorld, eventTarget }
}

afterEach(() => {
  localStorage.clear()
})

test('stores the view per scene and reads it back', () => {
  writeStageView('stage:scene_a', view, localStorage)
  writeStageView('stage:scene_b', { ...view, position: { x: 9, y: 9, z: 9 } }, localStorage)

  expect(stageViewStorageKey('stage:scene_a')).toBe('dreamloom.stage-view.v1:stage:scene_a')
  expect(readStageView('stage:scene_a', localStorage)).toEqual(view)
  expect(readStageView('stage:scene_b', localStorage)?.position.x).toBe(9)
})

test('ignores corrupt or non-finite stored views', () => {
  localStorage.setItem(stageViewStorageKey('stage:broken'), '{not json')
  localStorage.setItem(stageViewStorageKey('stage:partial'), JSON.stringify({ position: view.position }))
  localStorage.setItem(stageViewStorageKey('stage:nan'), JSON.stringify({
    position: { x: Number.NaN, y: 1, z: 2 },
    target: view.target,
  }))

  expect(readStageView('stage:broken', localStorage)).toBeNull()
  expect(readStageView('stage:partial', localStorage)).toBeNull()
  expect(readStageView('stage:nan', localStorage)).toBeNull()
})

test('captures and applies a camera position and orbit target', () => {
  const camera = controls()
  camera.position.set(2, 4, 6)
  camera.target.set(1, 0, -1)

  expect(captureStageView(camera.value)).toEqual({
    position: { x: 2, y: 4, z: 6 },
    target: { x: 1, y: 0, z: -1 },
  })

  expect(applyStageView(view, camera.value)).toBe(true)
  expect(camera.position).toMatchObject(view.position)
  expect(camera.target).toMatchObject(view.target)
  expect(camera.update).toHaveBeenCalled()
  expect(camera.updateMatrixWorld).toHaveBeenCalled()
})

test('restores the saved view when the scene mounts and saves later camera changes', async () => {
  const projectId = 'stage:scene_restore'
  writeStageView(projectId, view, localStorage)

  const container = document.createElement('main')
  const canvas = document.createElement('canvas')
  container.append(canvas)
  document.body.append(container)

  const camera = controls()
  const state = {
    controls: camera.value,
    camera: {},
    invalidate: vi.fn(),
    gl: { domElement: canvas },
  }
  _roots.set(canvas, {
    state: { status: 'open' },
    store: { getState: () => state },
  } as never)

  const stop = attachStageViewPersistence({ projectId, container, storage: localStorage, saveDelayMs: 0 })
  try {
    expect(camera.position).toMatchObject(view.position)
    expect(camera.target).toMatchObject(view.target)
    expect(state.invalidate).toHaveBeenCalled()

    camera.position.set(10, 20, 30)
    camera.target.set(0, 1, 2)
    camera.eventTarget.dispatchEvent(new Event('change'))
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(readStageView(projectId, localStorage)).toEqual({
      position: { x: 10, y: 20, z: 30 },
      target: { x: 0, y: 1, z: 2 },
    })
  } finally {
    stop()
    _roots.delete(canvas)
    container.remove()
  }
})
