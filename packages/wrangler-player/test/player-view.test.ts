import type { FilmManifestV1 } from '@dreamloom/wrangler'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFilmPlayerView, type FilmPlayerView } from '../src/index.js'

const intro = { flowId: 'main', nodeId: 'intro' }
const exit = { flowId: 'main', nodeId: 'exit' }
const manifest: FilmManifestV1 = {
  schemaVersion: 1,
  entry: intro,
  variables: [{ id: 'collected', name: 'Collected', type: 'boolean', initial: false }],
  flows: [{
    id: 'main', name: 'Main', variables: [],
    nodes: [{
      id: 'intro', name: 'Intro', media: { kind: 'video', ref: 'clip' },
      choiceWindow: { openAtMs: 100 },
      action: { id: 'collect', label: 'Collect', openAtMs: 100, effects: [{ variableId: 'collected', operation: 'set', value: true }] },
    }, { id: 'exit', name: 'Exit', ending: 'The end' }],
    edges: [
      { id: 'leave', from: intro, to: exit, kind: 'choice', label: 'Leave', order: 0 },
      { id: 'default', from: intro, to: exit, kind: 'continue', label: '', order: 1 },
    ],
  }],
}

let container: HTMLDivElement
let view: FilmPlayerView | undefined

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
})

afterEach(() => {
  view?.dispose()
  view = undefined
  container.remove()
  vi.restoreAllMocks()
})

function button(text: string) {
  return Array.from(container.querySelectorAll('button')).find((element) => element.textContent === text)
}

async function videoReady() {
  await Promise.resolve()
  const video = container.querySelector('video')!
  video.dispatchEvent(new Event('loadedmetadata'))
  return video
}

describe('createFilmPlayerView', () => {
  it('mounts controls outside the stage, applies actions immediately and commits choices at the end', async () => {
    view = createFilmPlayerView({ container, manifest, resolveMedia: () => '/clip.webm' })
    expect(container.querySelector('video')).toBeNull()
    const updates = vi.fn()
    const stop = view.subscribe(updates)
    expect(updates).toHaveBeenCalledTimes(1)
    const start = button('Start playing')!
    expect(start.closest('[data-wrangler-stage]')).toBeNull()
    start.click()
    const video = await videoReady()
    expect(video.controls).toBe(false)
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    button('Collect')!.click()
    expect(view.snapshot().film?.globalValues.collected).toBe(true)
    expect(button('Collect')).toBeUndefined()
    button('Leave')!.click()
    expect(view.snapshot().film?.pendingChoice?.id).toBe('leave')
    expect(view.snapshot().film?.current).toEqual(intro)
    video.dispatchEvent(new Event('ended'))
    expect(view.snapshot().film?.ending).toBe('The end')
    stop()
    updates.mockClear()
    view.start(exit)
    expect(view.snapshot().film?.globalValues.collected).toBe(false)
    expect(updates).not.toHaveBeenCalled()
  })

  it('retries the same visit and disregards events from old video elements', async () => {
    const resolveMedia = vi.fn()
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValue('/clip.webm')
    view = createFilmPlayerView({ container, manifest, resolveMedia })
    view.start()
    await vi.waitFor(() => expect(view?.snapshot().mediaStatus).toBe('failed'))
    const ticket = view.snapshot().film?.visitToken
    const failed = container.querySelector('video')!
    view.retry()
    const active = await videoReady()
    expect(active).not.toBe(failed)
    expect(view.snapshot().film?.visitToken).toEqual(ticket)
    failed.dispatchEvent(new Event('ended'))
    expect(view.snapshot().film?.current).toEqual(intro)
    active.dispatchEvent(new Event('ended'))
    expect(view.snapshot().film?.ending).toBe('The end')
  })

  it('delegates controls and releases the custom UI on disposal', () => {
    const cleanup = vi.fn()
    view = createFilmPlayerView({
      container, manifest, resolveMedia: () => '/clip.webm',
      mountControls({ container: controls, player }) {
        const start = document.createElement('button')
        start.textContent = 'Custom start'
        start.onclick = () => player.start(exit)
        controls.append(start)
        return cleanup
      },
    })
    button('Custom start')!.click()
    expect(view.snapshot().film?.ending).toBe('The end')
    view.restart()
    expect(view.snapshot().film?.current).toEqual(exit)
    view.dispose()
    view.dispose()
    expect(cleanup).toHaveBeenCalledOnce()
    expect(container.children).toHaveLength(0)
  })
})
