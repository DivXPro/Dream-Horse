import type { FilmFollowUp, FilmManifestV1, FilmManifestV2, FilmManifestV3 } from '@dreamloom/wrangler'
import type { MediaResolver } from '@dreamloom/wrangler/web'
import type { InteractionRendererHandle } from '@dreamloom/wrangler-plugin-sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFilmPlayerView, type FilmPlayerView } from '../src/index.js'
import type { PluginCatalog } from '../src/plugin-catalog.js'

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
  const playing = new WeakSet<HTMLMediaElement>()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
    playing.add(this)
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    playing.delete(this)
  })
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return !playing.has(this)
  })
})

afterEach(() => {
  view?.dispose()
  view = undefined
  container.remove()
  vi.useRealTimers()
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

function endVideo(video: HTMLVideoElement) {
  vi.spyOn(video, 'ended', 'get').mockReturnValue(true)
  video.dispatchEvent(new Event('ended'))
}

async function startWithSettlement(
  settle: NonNullable<InteractionRendererHandle['settle']>,
  afterChoice?: InteractionRendererHandle['afterChoice'],
  followUp?: FilmFollowUp,
  source: FilmManifestV1 | FilmManifestV2 = manifest,
) {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'] })
  const film = structuredClone(source)
  film.flows[0]!.nodes[0]!.interactionPlugin = { id: 'test-renderer', version: '1.0.0', config: {} }
  if (followUp) film.flows[0]!.edges[0]!.followUp = followUp
  const player = createFilmPlayerView({
    container, manifest: film, resolveMedia: (ref) => ref === 'clip' ? '/clip.webm' : `/${ref}.mp3`,
    renderers: {
      'test-renderer@1.0.0': {
        apiVersion: 1,
        supportedTemplates: ['choice', 'choice-with-follow-up', 'action'],
        parseConfig: () => ({}),
        renderer: {
          mount({ container: overlay, dispatch, prepareAudio }) {
            if (afterChoice) prepareAudio?.('dialogue')
            const choice = document.createElement('button')
            choice.textContent = 'Plugin choice'
            choice.onclick = () => { dispatch({ type: 'choose', edgeId: 'leave' }) }
            const response = document.createElement('button')
            response.textContent = 'Plugin response'
            response.hidden = true
            overlay.append(choice, response)
            return {
              get supportsFollowUp() { return !response.hidden },
              update(frame) {
                choice.hidden = frame.options.length === 0
                const option = frame.followUp?.options[0]
                response.hidden = !option
                response.onclick = option ? () => { dispatch({ type: 'respond', optionId: option.id }) } : null
              },
              settle,
              ...(afterChoice && { afterChoice }),
              dispose() { choice.remove(); response.remove() },
            }
          },
        },
      },
    },
  })
  view = player
  player.start()
  const video = await videoReady()
  video.currentTime = 0.2
  video.dispatchEvent(new Event('timeupdate'))
  return { player, video, choice: button('Plugin choice')! }
}

const dialogue: FilmFollowUp = {
  introAudioRef: 'opening', timeoutMs: 1500, defaultOptionId: 'response',
  options: [{ id: 'response', label: 'Respond', audioRef: 'dialogue',
    effects: [{ variableId: 'collected', operation: 'set', value: true }] }],
}

function pathFilm(): FilmManifestV3 {
  const film: FilmManifestV3 = { ...structuredClone(manifest), schemaVersion: 3 }
  const node = film.flows[0]!.nodes[0]!
  delete node.action
  node.interactionTemplate = 'path-choice'
  node.interactionPlugin = {
    id: 'test-paths', version: '1.0.0', config: {}, pathBindings: {
      answer: {
        label: 'Answer', audioRef: 'opening',
        onSelectEffects: [{ variableId: 'collected', operation: 'set', value: true }],
      },
      'answer/leave': { edgeId: 'leave' },
    },
  }
  return film
}

describe('component path presentation', () => {
  it('fires afterChoice on both stages, holds through audio and exits only after a leaf', async () => {
    const afterChoice = vi.fn<NonNullable<InteractionRendererHandle['afterChoice']>>()
    const settle = vi.fn<NonNullable<InteractionRendererHandle['settle']>>(() => true)
    view = createFilmPlayerView({
      container, manifest: pathFilm(), resolveMedia: (ref) => `/${ref}`,
      renderers: {
        'test-paths@1.0.0': {
          apiVersion: 1, supportedTemplates: ['path-choice'], parseConfig: () => ({}),
          renderer: {
            mount({ container: overlay, dispatch }) {
              const control = document.createElement('button')
              overlay.append(control)
              return {
                update(frame) {
                  const option = frame.pathOptions?.[0]
                  control.hidden = !option
                  control.textContent = option?.label ?? ''
                  control.onclick = option ? () => { dispatch({ type: 'select-path', path: option.path }) } : null
                },
                afterChoice, settle, dispose() { control.remove() },
              }
            },
          },
        },
      },
    })
    view.start()
    const video = await videoReady()
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    button('Answer')!.click()
    expect(video.paused).toBe(true)
    expect(afterChoice).toHaveBeenLastCalledWith(expect.objectContaining({
      intent: { type: 'select-path', path: 'answer' },
      interactionPath: expect.objectContaining({ isLeaf: false }),
    }))
    expect(view.snapshot().film?.globalValues.collected).toBe(true)
    expect(view.snapshot().film?.pendingChoice).toBeUndefined()
    expect(button('Leave')).toBeUndefined()
    await vi.waitFor(() => expect(container.querySelector('audio')).toBeTruthy())
    container.querySelector('audio')!.dispatchEvent(new Event('ended'))
    await vi.waitFor(() => expect(button('Leave')).toBeTruthy())
    expect(video.paused).toBe(true)
    expect(settle).not.toHaveBeenCalled()
    button('Leave')!.click()
    expect(afterChoice).toHaveBeenLastCalledWith(expect.objectContaining({
      intent: { type: 'select-path', path: 'answer/leave' },
      interactionPath: expect.objectContaining({ isLeaf: true, edgeId: 'leave' }),
    }))
    expect(afterChoice).toHaveBeenCalledTimes(2)
    expect(settle).toHaveBeenCalledTimes(1)
    expect(video.paused).toBe(false)
    expect(view.snapshot().film?.pendingChoice?.id).toBe('leave')
    video.dispatchEvent(new Event('ended'))
    expect(view.snapshot().film?.trail.at(-1)?.edgeId).toBe('leave')
  })

  it('uses the same path buttons and settlement when the component is unavailable', async () => {
    const film = pathFilm()
    delete film.flows[0]!.nodes[0]!.interactionPlugin!.pathBindings!.answer!.audioRef
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: (ref) => `/${ref}` })
    view.start()
    const video = await videoReady()
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    button('Answer')!.click()
    expect(video.paused).toBe(true)
    expect(view.snapshot().film?.globalValues.collected).toBe(true)
    button('Leave')!.click()
    expect(view.snapshot().film?.pendingChoice?.id).toBe('leave')
    video.dispatchEvent(new Event('ended'))
    expect(view.snapshot().film?.trail.at(-1)?.edgeId).toBe('leave')
  })

  it('restores an open path group paused, then continues on timeout without reapplying its effect', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const film = pathFilm()
    const binding = film.flows[0]!.nodes[0]!.interactionPlugin!.pathBindings!.answer!
    delete binding.audioRef
    film.variables.push({ id: 'calls', name: 'Calls', type: 'integer', initial: 0 })
    binding.onSelectEffects = [{ variableId: 'calls', operation: 'add', value: 1 }]
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: (ref) => `/${ref}` })
    view.start()
    const original = await videoReady()
    original.currentTime = 0.2
    original.dispatchEvent(new Event('timeupdate'))
    button('Answer')!.click()

    view.restore(view.checkpoint())
    const restored = await videoReady()
    expect(restored.paused).toBe(true)
    expect(button('Leave')).toBeTruthy()
    expect(view.snapshot().film?.globalValues.calls).toBe(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(restored.paused).toBe(false)
    restored.dispatchEvent(new Event('ended'))
    expect(view.snapshot().film?.trail.at(-1)?.edgeId).toBe('default')
    expect(view.snapshot().film?.globalValues.calls).toBe(1)
  })
})

describe('createFilmPlayerView', () => {
  it('lays out the plugin inside the visible video and supplies local viewport coordinates', async () => {
    const film: FilmManifestV3 = { ...structuredClone(manifest), schemaVersion: 3 }
    const node = film.flows[0]!.nodes[0]!
    node.choiceWindow = { openAtMs: 0 }
    node.interactionPlugin = { id: 'test-renderer', version: '1.0.0', config: {} }
    node.interactionPlacement = { anchor: 'bottom-right', offsetX: -10, offsetY: -5, size: 50 }
    const update = vi.fn()
    view = createFilmPlayerView({
      container, manifest: film, resolveMedia: () => '/clip.webm',
      renderers: {
        'test-renderer@1.0.0': {
          apiVersion: 1,
          parseConfig: () => ({}),
          renderer: { mount: () => ({ update, dispose() {} }) },
        },
      },
    })
    vi.spyOn(container.querySelector('.wrangler-stage')!, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 800, 600))
    view.start()
    await Promise.resolve()
    const video = container.querySelector('video')!
    vi.spyOn(video, 'videoWidth', 'get').mockReturnValue(800)
    vi.spyOn(video, 'videoHeight', 'get').mockReturnValue(400)
    await videoReady()
    expect(container.querySelector<HTMLElement>('.wrangler-plugin')?.style.inset).toBe('280px 80px 120px 320px')
    expect(update).toHaveBeenLastCalledWith(expect.objectContaining({
      viewport: expect.objectContaining({
        width: 400, height: 200, visibleVideoRect: { x: 0, y: 0, width: 400, height: 200 },
      }),
    }))
  })

  it.each(['catalog completion', 'wait limit'] as const)('can defer opening time-zero interactions until %s', async (condition) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const film = structuredClone(manifest)
    const node = film.flows[0]!.nodes[0]!
    node.choiceWindow = { openAtMs: 0 }
    node.interactionPlugin = { id: 'external', version: '1.0.0', config: {} }
    let complete!: (value: undefined) => void
    const resolution = new Promise<undefined>((resolve) => { complete = resolve })
    const pluginCatalog: PluginCatalog = { resolve: () => resolution }
    const resolveMedia = vi.fn(() => '/clip.webm')
    view = createFilmPlayerView({ container, manifest: film, resolveMedia, pluginCatalog, waitForPluginBeforeMedia: true })
    view.start()
    await vi.advanceTimersByTimeAsync(1)

    const video = container.querySelector('video')!
    expect(resolveMedia).toHaveBeenCalledTimes(1)
    expect(video.hasAttribute('src')).toBe(false)
    expect(view.snapshot().mediaStatus).toBe('resolving')

    if (condition === 'catalog completion') complete(undefined)
    await vi.advanceTimersByTimeAsync(condition === 'catalog completion' ? 0 : 5_000)
    expect(video.getAttribute('src')).toBe('/clip.webm')
  })

  it.each([1, 2] as const)('keeps V%s PIN attempts and paused playback through reload', async (schemaVersion) => {
    const film = { ...structuredClone(manifest), schemaVersion }
    const flow = film.flows[0]!
    flow.nodes[0] = {
      id: 'intro', name: 'Intro', media: { kind: 'video', ref: 'clip' },
      challenge: {
        id: 'safe', kind: 'unlock', label: 'Safe', openAtMs: 100, closeAtMs: 400,
        digits: 4, maxAttempts: 2, answerHash: 'sha256:5335c1c78b99ea77b73cc03f735adc472835dc47c10e553d20f6e7ba338c0da3',
        successEffects: [{ variableId: 'collected', operation: 'set', value: true }],
      },
    }
    flow.edges.shift()
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: () => '/clip.webm' })
    view.start()
    let video = await videoReady()
    expect(container.querySelector<HTMLElement>('[data-wrangler-default-interaction]')?.hidden).toBe(true)
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    button('Open interaction')!.click()
    expect(video.paused).toBe(true)
    expect(button('Play video')?.disabled).toBe(true)
    const wrongCode = container.querySelector('input')!
    wrongCode.value = '1234'
    wrongCode.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    expect(view.snapshot().film?.challenge?.attemptsRemaining).toBe(1)
    const checkpoint = JSON.parse(JSON.stringify(view.checkpoint()))
    view.restore(checkpoint)
    video = await videoReady()
    expect(video.currentTime).toBe(0.2)
    expect(video.paused).toBe(true)
    expect(view.snapshot().film?.challenge?.attemptsRemaining).toBe(1)
    const input = container.querySelector('input')!
    input.value = '0420'
    input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    expect(view.snapshot().film).toMatchObject({ current: intro, globalValues: { collected: true } })
    expect(video.paused).toBe(true)
    button('Continue')!.click()
    expect(video.paused).toBe(false)
    video.dispatchEvent(new Event('ended'))
    expect(view.snapshot().film?.ending).toBe('The end')
  })

  it.each(['answer', 'decline'] as const)('plays the V2 phone %s branch through its slot binding', async (slot) => {
    const result = { flowId: 'main', nodeId: 'result' }
    const film: FilmManifestV2 = { ...structuredClone(manifest), schemaVersion: 2 }
    film.variables.push({ id: 'points', name: 'Points', type: 'integer', initial: 0 })
    const flow = film.flows[0]!
    const node = flow.nodes[0]!
    delete node.action
    node.interactionPlugin = { id: 'call', version: '1.1.0', config: {}, slotBindings: { answer: 'leave', decline: 'ignore' } }
    flow.nodes.push({ id: 'result', name: 'Result', ending: 'A different ending' })
    const answer = flow.edges[0]!
    answer.onAcceptEffects = [{ variableId: 'collected', operation: 'set', value: true }]
    answer.effects = [{ variableId: 'points', operation: 'add', value: 100 }]
    answer.followUp = {
      timeoutMs: 1500, defaultOptionId: 'reply',
      options: [{
        id: 'reply', label: 'Reply', resultEdgeId: 'reply-route',
        effects: [{ variableId: 'points', operation: 'add', value: 1 }],
      }],
    }
    flow.edges.push(
      { id: 'ignore', from: intro, to: exit, kind: 'choice', label: 'Decline', order: 2 },
      { id: 'reply-route', from: intro, to: result, kind: 'result', label: '', order: 3,
        effects: [{ variableId: 'points', operation: 'add', value: 10 }] },
    )
    view = createFilmPlayerView({
      container, manifest: film, resolveMedia: () => '/clip.webm',
      renderers: {
        'call@1.1.0': {
          apiVersion: 1, supportedTemplates: ['choice-with-follow-up'], parseConfig: () => ({}),
          renderer: {
            mount({ container: overlay, choiceSlots, dispatch }) {
              const answer = document.createElement('button')
              const decline = document.createElement('button')
              answer.textContent = 'Pick up'
              decline.textContent = 'Decline'
              answer.onclick = () => { dispatch({ type: 'choose', edgeId: choiceSlots!.answer! }) }
              decline.onclick = () => { dispatch({ type: 'choose', edgeId: choiceSlots!.decline! }) }
              overlay.append(answer, decline)
              return { update() {}, dispose() { answer.remove(); decline.remove() } }
            },
          },
        },
      },
    })
    view.start()
    const video = await videoReady()
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    if (slot === 'decline') {
      endVideo(video)
      expect(view.snapshot().film?.current).toEqual(intro)
      button('Decline')!.click()
      expect(view.snapshot().film).toMatchObject({ ending: 'The end', globalValues: { collected: false, points: 0 } })
      expect(view.snapshot().film?.trail.at(-1)?.edgeId).toBe('ignore')
      return
    }
    button('Pick up')!.click()
    expect(view.snapshot().film?.globalValues).toEqual({ collected: true, points: 0 })
    expect(video.paused).toBe(true)
    button('Reply')!.click()
    expect(view.snapshot().film).toMatchObject({ current: intro, globalValues: { collected: true, points: 1 } })
    expect(video.paused).toBe(false)
    video.dispatchEvent(new Event('ended'))
    expect(view.snapshot().film).toMatchObject({
      ending: 'A different ending', globalValues: { collected: true, points: 11 },
    })
    expect(view.snapshot().film?.trail.at(-1)?.edgeId).toBe('reply-route')
  })

  it('shows a V2 effect diagnostic with a legacy diagnostic label callback', async () => {
    const film: FilmManifestV2 = { ...structuredClone(manifest), schemaVersion: 2 }
    const flow = film.flows[0]!
    delete flow.nodes[0]!.choiceWindow
    delete flow.nodes[0]!.action
    flow.edges.shift()
    flow.edges[0]!.effects = [{ variableId: 'collected', operation: 'add', value: 1 }]
    const legacyLabels = {
      missingEntry: 'Missing entry', missingTarget: 'Missing target', noAvailableExit: 'No exit',
      automaticStepLimit: 'Step limit', missingMediaAsset: 'Missing video',
    }
    view = createFilmPlayerView({
      container, manifest: film, resolveMedia: () => '/clip.webm',
      labels: { diagnostic: (code: keyof typeof legacyLabels) => legacyLabels[code] },
    })
    view.start()
    const video = await videoReady()
    video.dispatchEvent(new Event('ended'))
    expect(view.snapshot().film?.diagnostic?.code).toBe('invalidEffect')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('A story variable update failed.')
  })

  it('restores a required draw after its window and waits for explicit completion and close', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const film = structuredClone(manifest)
    const flow = film.flows[0]!
    flow.nodes[0] = {
      id: 'intro', name: 'Intro', media: { kind: 'video', ref: 'clip' },
      challenge: {
        id: 'pool', kind: 'draw', label: 'Cards', openAtMs: 100, closeAtMs: 400, timeoutMs: 1000,
        outcomes: [{ id: 'key', label: 'Key', weight: 1 }],
      },
    }
    flow.edges.shift()
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: () => '/clip.webm' })
    view.start()
    const video = await videoReady()
    video.currentTime = 1
    video.dispatchEvent(new Event('timeupdate'))
    expect(container.querySelector('.wrangler-challenge')?.closest('[hidden]')).not.toBeNull()
    endVideo(video)

    expect(view.snapshot().film?.mediaEnded).toBe(true)
    expect(button('Open interaction')?.closest('[hidden]')).toBeNull()
    button('Open interaction')!.click()
    expect(button('Continue')?.hidden).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(65_000)
    expect(view.snapshot().film?.challenge).toMatchObject({ open: true, complete: false })

    view.restore(JSON.parse(JSON.stringify(view.checkpoint())))
    const restored = await videoReady()
    expect(restored.currentTime).toBe(1)
    expect(view.snapshot().mediaStatus).toBe('ended')
    expect(restored.paused).toBe(true)
    await view.play()
    expect(restored.paused).toBe(true)
    button('Draw')!.click()
    expect(view.snapshot().film?.ending).toBeUndefined()
    expect(button('Continue')?.hidden).toBe(false)
    button('Continue')!.click()
    expect(view.snapshot().film?.ending).toBe('The end')
  })

  it.each(['timeout', 'close', 'media end'] as const)('can leave an optional draw incomplete by %s', async (fallback) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const film: FilmManifestV2 = { ...structuredClone(manifest), schemaVersion: 2 }
    const flow = film.flows[0]!
    flow.nodes[0] = {
      id: 'intro', name: 'Intro', media: { kind: 'video', ref: 'clip' },
      challenge: {
        id: 'pool', kind: 'draw', label: 'Cards', openAtMs: 0, allowIncomplete: true,
        ...(fallback === 'timeout' && { timeoutMs: 1000 }),
        outcomes: [{ id: 'key', label: 'Key', weight: 1 }],
      },
    }
    flow.edges.shift()
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: () => '/clip.webm' })
    view.start()
    const video = await videoReady()
    button('Open interaction')!.click()
    expect(button('Continue')?.hidden).toBe(false)
    expect(video.paused).toBe(fallback === 'timeout')
    if (fallback === 'timeout') await vi.advanceTimersByTimeAsync(1000)
    if (fallback === 'close') button('Continue')!.click()
    if (fallback !== 'media end') {
      expect(view.snapshot().film?.challenge).toBeUndefined()
      expect(video.paused).toBe(false)
    }
    endVideo(video)
    expect(view.snapshot().film?.ending).toBe('The end')
  })

  it('releases an optional draw hold when the draw window closes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const film: FilmManifestV2 = { ...structuredClone(manifest), schemaVersion: 2 }
    const flow = film.flows[0]!
    flow.nodes[0] = {
      id: 'intro', name: 'Intro', media: { kind: 'video', ref: 'clip' },
      challenge: {
        id: 'pool', kind: 'draw', label: 'Cards', openAtMs: 0, closeAtMs: 1000,
        timeoutMs: 5000, allowIncomplete: true,
        outcomes: [{ id: 'key', label: 'Key', weight: 1 }],
      },
    }
    flow.edges.shift()
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: () => '/clip.webm' })
    view.start()
    const video = await videoReady()
    button('Open interaction')!.click()
    expect(video.paused).toBe(true)
    expect(view.snapshot().challengeHolding).toBe(true)

    video.currentTime = 1.1
    video.dispatchEvent(new Event('timeupdate'))
    expect(view.snapshot().film?.challenge).toBeUndefined()
    expect(view.snapshot().challengeHolding).toBeUndefined()
    expect(video.paused).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(view.snapshot().film?.challenge).toBeUndefined()
    expect(video.paused).toBe(false)
  })

  it('gives an optional draw renderer time to reveal its result after playback ends', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] })
    const film: FilmManifestV2 = { ...structuredClone(manifest), schemaVersion: 2 }
    const flow = film.flows[0]!
    flow.nodes[0] = {
      id: 'intro', name: 'Intro', media: { kind: 'video', ref: 'clip' },
      challenge: {
        id: 'pool', kind: 'draw', label: 'Cards', openAtMs: 0, timeoutMs: 1000, allowIncomplete: true,
        outcomes: [{ id: 'key', label: 'Key', weight: 1 }],
      },
      interactionPlugin: { id: 'cards', version: '1.0.0', config: {} },
    }
    flow.edges.shift()
    view = createFilmPlayerView({
      container, manifest: film, resolveMedia: () => '/clip.webm',
      renderers: {
        'cards@1.0.0': {
          apiVersion: 1, supportedTemplates: ['draw'], parseConfig: () => ({}),
          renderer: {
            mount({ container: overlay, dispatch }) {
              const control = document.createElement('button')
              overlay.append(control)
              return {
                update({ challenge }) {
                  control.textContent = challenge?.outcome?.kind === 'draw' ? challenge.outcome.label
                    : challenge?.open ? 'Flip' : 'Open cards'
                  control.onclick = () => {
                    if (!challenge) return
                    dispatch({ type: challenge.complete ? 'close' : challenge.open ? 'draw' : 'open', challengeId: challenge.id })
                  }
                },
                dispose() { control.remove() },
              }
            },
          },
        },
      },
    })
    view.start()
    const video = await videoReady()
    button('Open cards')!.click()
    expect(video.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(950)
    button('Flip')!.click()
    endVideo(video)
    await vi.advanceTimersByTimeAsync(2000)
    expect(video.paused).toBe(true)
    expect(view.snapshot().film?.challenge).toMatchObject({ open: true, complete: true })
    expect(button('Key')?.closest('[hidden]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    button('Key')!.click()
    expect(view.snapshot().film?.ending).toBe('The end')
  })

  it('passes draw outcomes and an abortable asset resolver to the plugin', async () => {
    const film: FilmManifestV2 = { ...structuredClone(manifest), schemaVersion: 2 }
    const flow = film.flows[0]!
    flow.nodes[0] = {
      id: 'intro', name: 'Intro', media: { kind: 'video', ref: 'clip' },
      challenge: {
        id: 'pool', kind: 'draw', label: 'Cards', openAtMs: 0,
        outcomes: [
          { id: 'key', label: 'Key', weight: 1, imageRef: 'key-art' },
          { id: 'blank', label: 'Blank', weight: 0 },
        ],
      },
      interactionPlugin: { id: 'cards', version: '1.0.0', config: {} },
    }
    flow.edges.shift()
    const imageRequest = new AbortController()
    const resolveMedia = vi.fn<MediaResolver>((ref) => `/assets/${ref}`)
    view = createFilmPlayerView({
      container, manifest: film, resolveMedia,
      renderers: {
        'cards@1.0.0': {
          apiVersion: 1, supportedTemplates: ['draw'], parseConfig: () => ({}),
          renderer: {
            mount({ container: overlay, resolveMedia }) {
              const card = document.createElement('img')
              overlay.append(card)
              return {
                update({ challenge }) {
                  if (!challenge || card.hasAttribute('src')) return
                  card.alt = (challenge.outcomes ?? []).map(({ label }) => label).join(', ')
                  const imageRef = challenge.outcomes?.[0]?.imageRef
                  if (imageRef) {
                    void Promise.resolve(resolveMedia?.(imageRef, { signal: imageRequest.signal })).then((url) => {
                      if (url) card.setAttribute('src', url)
                    })
                  }
                },
                dispose() { card.remove() },
              }
            },
          },
        },
      },
    })
    view.start()
    await videoReady()
    await Promise.resolve()
    expect(container.querySelector('img')?.alt).toBe('Key, Blank')
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/assets/key-art')
    const request = resolveMedia.mock.calls.find(([ref]) => ref === 'key-art')
    expect(request?.[1].signal.aborted).toBe(false)
    view.start(exit)
    expect(request?.[1].signal.aborted).toBe(true)
  })

  it.each([false, true])('restores an open follow-up with the branch locked (media ended: %s)', async (ended) => {
    const film = structuredClone(manifest)
    film.flows[0]!.edges[0]!.followUp = {
      timeoutMs: 3000, defaultOptionId: 'answer',
      options: [{ id: 'answer', label: 'Answer' }],
    }
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: () => '/clip.webm' })
    view.start()
    const video = await videoReady()
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    button('Leave')!.click()
    expect(button('Answer')).toBeDefined()
    if (ended) {
      endVideo(video)
      expect(view.snapshot().film?.mediaEnded).toBe(true)
      expect(button('Answer')?.closest('[hidden]')).toBeNull()
    }
    view.restore(view.checkpoint())
    const restored = await videoReady()
    expect(restored.paused).toBe(true)
    button('Answer')!.click()
    if (ended) {
      expect(view.snapshot().film?.ending).toBe('The end')
      return
    }
    expect(view.snapshot().film?.selectedFollowUpId).toBe('answer')
    expect(restored.paused).toBe(false)
    endVideo(restored)
    expect(view.snapshot().film?.ending).toBe('The end')
  })

  it('reopens a legacy skipped follow-up without dispatching a reply', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const film: FilmManifestV2 = { ...structuredClone(manifest), schemaVersion: 2 }
    film.flows[0]!.edges[0]!.followUp = {
      timeoutMs: 1500, defaultOptionId: 'answer',
      options: [{ id: 'answer', label: 'Answer' }],
    }
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: () => '/clip.webm' })
    view.start()
    const video = await videoReady()
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    button('Leave')!.click()
    const checkpoint = JSON.parse(JSON.stringify(view.checkpoint())) as Record<string, unknown>
    checkpoint.followUpOpen = false
    checkpoint.followUpSkipped = true
    delete checkpoint.selectedFollowUpId

    view.restore(checkpoint)
    const restored = await videoReady()
    expect(restored.paused).toBe(true)
    expect(button('Answer')?.closest('[hidden]')).toBeNull()
    await vi.advanceTimersByTimeAsync(2000)
    expect(view.snapshot().film?.selectedFollowUpId).toBeUndefined()
    expect(restored.paused).toBe(true)
    button('Answer')!.click()
    expect(view.snapshot().film?.selectedFollowUpId).toBe('answer')
    expect(restored.paused).toBe(false)
    endVideo(restored)
    expect(view.snapshot().film?.ending).toBe('The end')
  })

  it.each([false, true])('uses a second-stage-capable renderer when declared (%s)', async (compatible) => {
    const film = structuredClone(manifest)
    const flow = film.flows[0]!
    flow.nodes[0]!.interactionPlugin = { id: 'renderer', version: '1.0.0', config: {} }
    flow.edges[0]!.followUp = {
      timeoutMs: 3000, defaultOptionId: 'respond',
      options: [{ id: 'respond', label: 'Respond', effects: [{ variableId: 'collected', operation: 'set', value: true }] }],
    }
    view = createFilmPlayerView({
      container, manifest: film, resolveMedia: () => '/clip.webm',
      renderers: {
        'renderer@1.0.0': {
          apiVersion: 1, parseConfig: () => ({}),
          supportedTemplates: compatible ? ['choice-with-follow-up', 'action'] : ['choice', 'action'],
          renderer: {
            mount({ container: overlay, template, dispatch }) {
              expect(template).toBe('choice-with-follow-up')
              const control = document.createElement('button')
              overlay.append(control)
              return {
                supportsFollowUp: true,
                update(frame) {
                  control.textContent = frame.followUp ? 'Plugin response' : 'Plugin choice'
                  control.onclick = frame.followUp
                    ? () => { dispatch({ type: 'respond', optionId: frame.followUp!.options[0]!.id }) }
                    : () => { dispatch({ type: 'choose', edgeId: frame.options[0]!.edgeId }) }
                },
                dispose() { control.remove() },
              }
            },
          },
        },
      },
    })
    view.start()
    const video = await videoReady()
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    expect(view.snapshot().pluginIssue?.code).toBe(compatible ? undefined : 'unsupported-template')
    button(compatible ? 'Plugin choice' : 'Leave')!.click()
    expect(video.paused).toBe(true)
    button(compatible ? 'Plugin response' : 'Respond')!.click()
    expect(view.snapshot().film?.globalValues.collected).toBe(true)
    expect(view.snapshot().film?.pendingChoice?.id).toBe('leave')
  })

  it('keeps the default follow-up open until an explicit reply, even with legacy timeout data', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const film = structuredClone(manifest)
    film.flows[0]!.edges[0]!.followUp = {
      introAudioRef: 'opening', timeoutMs: 1500, defaultOptionId: 'response',
      options: [{ id: 'response', label: 'Respond', audioRef: 'response',
        effects: [{ variableId: 'collected', operation: 'set', value: true }] }],
    }
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: (ref) => `/${ref}` })
    view.start()
    const video = await videoReady()
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    button('Leave')!.click()
    expect(video.paused).toBe(true)
    expect(button('Respond')).toBeUndefined()
    expect(container.querySelector('audio')?.getAttribute('src')).toBe('/opening')
    container.querySelector('audio')!.dispatchEvent(new Event('ended'))
    await vi.advanceTimersByTimeAsync(0)
    expect(button('Respond')).toBeDefined()
    await view.play()
    expect(video.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(button('Respond')?.closest('[hidden]')).toBeNull()
    expect(view.snapshot().film?.selectedFollowUpId).toBeUndefined()
    expect(view.snapshot().film?.globalValues.collected).toBe(false)
    expect(container.querySelector('audio')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    button('Respond')!.click()
    expect(button('Respond')).toBeUndefined()
    expect(container.querySelector('audio')?.getAttribute('src')).toBe('/response')
    expect(view.snapshot().film?.globalValues.collected).toBe(true)
    expect(video.paused).toBe(true)
    container.querySelector('audio')!.dispatchEvent(new Event('ended'))
    await vi.advanceTimersByTimeAsync(0)
    expect(video.paused).toBe(false)
    expect(view.snapshot().film?.pendingChoice?.id).toBe('leave')
  })

  it('waits for a player reply after an afterChoice timeout and ignores late completion', async () => {
    let completeOpening: (() => void) | undefined
    const afterChoice = vi.fn<NonNullable<InteractionRendererHandle['afterChoice']>>(
      () => new Promise<void>((resolve) => { completeOpening = resolve }),
    )
    const { player, video, choice } = await startWithSettlement(() => true, afterChoice, dialogue)
    const visit = player.snapshot().film?.visitToken
    choice.click()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(video.paused).toBe(true)
    expect(afterChoice.mock.calls[0]?.[0].signal.aborted).toBe(true)
    expect(choice.isConnected).toBe(false)
    expect(player.snapshot().pluginIssue?.code).toBe('renderer-failed')
    expect(button('Respond')?.closest('[hidden]')).toBeNull()
    expect(container.querySelector('audio')).toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    completeOpening!()
    await vi.advanceTimersByTimeAsync(500)

    expect(player.snapshot().film?.selectedFollowUpId).toBeUndefined()
    expect(button('Respond')?.closest('[hidden]')).toBeNull()
    button('Respond')!.click()
    expect(player.snapshot().film).toMatchObject({
      visitToken: visit, selectedFollowUpId: 'response', globalValues: { collected: true },
    })
    const response = container.querySelector('audio')!
    expect(response.getAttribute('src')).toBe('/dialogue.mp3')
    expect(video.paused).toBe(true)
    response.dispatchEvent(new Event('ended'))
    await vi.advanceTimersByTimeAsync(0)
    expect(video.paused).toBe(false)
  })

  it.each([
    () => { throw new Error('Opening failed') },
    async () => { throw new Error('Opening failed') },
  ])('uses template dialogue when the afterChoice hook fails', async (afterChoice) => {
    const { player, video, choice } = await startWithSettlement(() => true, afterChoice, dialogue)
    choice.click()
    await vi.advanceTimersByTimeAsync(0)

    expect(choice.isConnected).toBe(false)
    expect(player.snapshot().pluginIssue?.code).toBe('renderer-failed')
    expect(video.paused).toBe(true)
    const opening = container.querySelector('audio')!
    expect(opening.getAttribute('src')).toBe('/opening.mp3')
    opening.dispatchEvent(new Event('error'))
    await vi.advanceTimersByTimeAsync(0)
    expect(button('Respond')?.closest('[hidden]')).toBeNull()
    button('Respond')!.click()
    expect(player.snapshot().film?.selectedFollowUpId).toBe('response')
    expect(video.paused).toBe(true)
  })

  it.each(['error', 'timeout'] as const)('holds playback through exit after an intro audio %s and an explicit reply', async (failure) => {
    const settle = vi.fn<NonNullable<InteractionRendererHandle['settle']>>(({ elapsedMs }) => elapsedMs >= 160)
    const { player, video, choice } = await startWithSettlement(settle, undefined, dialogue)
    choice.click()
    const opening = container.querySelector('audio')!
    expect(opening.getAttribute('src')).toBe('/opening.mp3')
    if (failure === 'error') {
      opening.dispatchEvent(new Event('error'))
      await vi.advanceTimersByTimeAsync(0)
    } else {
      for (let elapsed = 4000; elapsed < 60_000; elapsed += 4000) {
        await vi.advanceTimersByTimeAsync(4000)
        opening.currentTime = elapsed / 1000
        opening.dispatchEvent(new Event('timeupdate'))
      }
      await vi.advanceTimersByTimeAsync(4000)
    }

    expect(opening.isConnected).toBe(false)
    expect(button('Respond')?.closest('[hidden]')).toBeNull()
    expect(button('Plugin response')?.hidden).toBe(true)
    expect(settle).not.toHaveBeenCalled()
    expect(video.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(1500)
    expect(player.snapshot().film?.selectedFollowUpId).toBeUndefined()
    button('Respond')!.click()

    expect(player.snapshot().film?.selectedFollowUpId).toBe('response')
    expect(player.snapshot().film?.globalValues.collected).toBe(true)
    const reply = container.querySelector('audio')!
    expect(reply.getAttribute('src')).toBe('/dialogue.mp3')
    expect(video.paused).toBe(true)
    reply.dispatchEvent(new Event('ended'))
    await vi.advanceTimersByTimeAsync(80)
    expect(settle).toHaveBeenCalled()
    expect(video.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(video.paused).toBe(false)
  })

  it('keeps the reply open after a rejected response so the player can select another', async () => {
    const film: FilmManifestV2 = { ...structuredClone(manifest), schemaVersion: 2 }
    const max = Number.MAX_SAFE_INTEGER
    film.variables.push({ id: 'points', name: 'Points', type: 'integer', initial: max - 1 })
    const flow = film.flows[0]!
    const primary = flow.edges[0]!
    primary.onAcceptEffects = [{ variableId: 'points', operation: 'add', value: 1 }]
    primary.effects = [{ variableId: 'points', operation: 'add', value: -10 }]
    const fallback = { flowId: 'main', nodeId: 'fallback' }
    flow.nodes.push({ id: 'fallback', name: 'Fallback', ending: 'Fallback' })
    flow.edges[1]!.to = fallback
    flow.edges.push({ id: 'reply-route', from: intro, to: fallback, kind: 'result', label: '', order: 2 })
    const followUp: FilmFollowUp = {
      ...dialogue,
      options: [
        {
          ...dialogue.options[0]!, resultEdgeId: 'reply-route',
          effects: [...dialogue.options[0]!.effects!, { variableId: 'points', operation: 'add', value: 1 }],
        },
        { id: 'alternate', label: 'Alternate' },
      ],
    }
    const settle = vi.fn(() => true)
    const { player, video, choice } = await startWithSettlement(settle, undefined, followUp, film)
    choice.click()
    container.querySelector('audio')!.dispatchEvent(new Event('error'))
    await vi.advanceTimersByTimeAsync(0)

    expect(button('Respond')?.closest('[hidden]')).toBeNull()
    expect(video.paused).toBe(true)
    expect(player.snapshot().film?.globalValues.points).toBe(max)
    button('Respond')!.click()
    await vi.advanceTimersByTimeAsync(1500)

    const state = player.snapshot()
    expect(state.settling).toBe(true)
    expect(button('Alternate')?.closest('[hidden]')).toBeNull()
    expect(settle).not.toHaveBeenCalled()
    expect(container.querySelector('audio')).toBeNull()
    expect(video.paused).toBe(true)
    expect(state.film).toMatchObject({
      current: intro, pendingChoice: { id: 'leave' }, globalValues: { points: max, collected: false },
    })
    expect(state.film?.selectedFollowUpId).toBeUndefined()
    expect(state.film?.pendingResultEdgeId).toBeUndefined()

    button('Alternate')!.click()
    expect(player.snapshot().film?.selectedFollowUpId).toBe('alternate')
    expect(settle).toHaveBeenCalledTimes(1)
    expect(video.paused).toBe(false)
    endVideo(video)
    expect(player.snapshot().film).toMatchObject({
      ending: 'The end', globalValues: { points: max - 10, collected: false },
      trail: [{ ref: intro, visit: 1 }, { ref: exit, visit: 2, edgeId: 'leave' }],
    })
  })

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

  it('reopens an expired standalone action at media end and advances after the action', async () => {
    const film = structuredClone(manifest)
    const flow = film.flows[0]!
    delete flow.nodes[0]!.choiceWindow
    flow.nodes[0]!.action!.closeAtMs = 400
    flow.edges.shift()
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: () => '/clip.webm', postClipChoices: 'external' })
    view.start()
    const video = await videoReady()
    video.currentTime = 1
    video.dispatchEvent(new Event('timeupdate'))
    expect(button('Collect')).toBeUndefined()
    endVideo(video)
    expect(view.snapshot().film).toMatchObject({ current: intro, globalValues: { collected: false } })
    expect(button('Collect')?.closest('[hidden]')).toBeNull()
    button('Collect')!.click()
    expect(view.snapshot().film).toMatchObject({ ending: 'The end', globalValues: { collected: true } })
  })

  it('reopens an expired plugin choice at media end and advances after reply audio and settlement', async () => {
    const film = structuredClone(manifest)
    film.flows[0]!.nodes[0]!.choiceWindow!.closeAtMs = 400
    const { player, video, choice } = await startWithSettlement(
      ({ elapsedMs }) => elapsedMs >= 160, undefined, dialogue, film,
    )
    video.currentTime = 1
    video.dispatchEvent(new Event('timeupdate'))
    expect(choice.closest('[hidden]')).not.toBeNull()
    endVideo(video)
    expect(player.snapshot().film?.mediaEnded).toBe(true)
    expect(choice.closest('[hidden]')).toBeNull()
    choice.click()
    container.querySelector('audio')!.dispatchEvent(new Event('ended'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(player.snapshot().film?.current).toEqual(intro)
    expect(button('Plugin response')?.closest('[hidden]')).toBeNull()
    button('Plugin response')!.click()
    expect(player.snapshot().film?.selectedFollowUpId).toBe('response')
    const reply = container.querySelector('audio')!
    expect(reply.getAttribute('src')).toBe('/dialogue.mp3')
    expect(player.snapshot().film?.current).toEqual(intro)
    reply.dispatchEvent(new Event('ended'))
    await vi.advanceTimersByTimeAsync(80)
    expect(player.snapshot().film?.current).toEqual(intro)
    await vi.advanceTimersByTimeAsync(100)
    expect(player.snapshot().film).toMatchObject({ ending: 'The end', globalValues: { collected: true } })
  })

  it('keeps an in-progress choice settlement mounted when the video ends', async () => {
    const { player, video, choice } = await startWithSettlement(({ elapsedMs }) => elapsedMs >= 160)
    choice.click()
    endVideo(video)
    expect(choice.isConnected).toBe(true)
    expect(player.snapshot().film?.current).toEqual(intro)
    expect(player.checkpoint()?.mediaEnded).toBe(true)
    await vi.advanceTimersByTimeAsync(80)
    expect(player.snapshot().film?.current).toEqual(intro)
    await vi.advanceTimersByTimeAsync(100)
    expect(player.snapshot().film?.ending).toBe('The end')
  })

  it('holds the video and keeps the plugin mounted while an accepted choice settles', async () => {
    const { player, video, choice } = await startWithSettlement(({ elapsedMs, intent, mediaTimeMs, paused }) => {
      expect(intent).toEqual({ type: 'choose', edgeId: 'leave' })
      expect(mediaTimeMs).toBe(200)
      expect(paused).toBe(true)
      return elapsedMs >= 160
    })
    expect(video.paused).toBe(false)
    choice.click()
    expect(video.paused).toBe(true)
    expect(player.snapshot().film?.pendingChoice?.id).toBe('leave')
    expect(player.snapshot().film?.current).toEqual(intro)
    expect(button('Play video')?.disabled).toBe(true)
    await player.play()
    await vi.advanceTimersByTimeAsync(80)
    expect(choice.closest('[hidden]')).toBeNull()
    expect(video.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(choice.isConnected).toBe(false)
    expect(video.paused).toBe(false)
    expect(video.currentTime).toBe(0.2)
    expect(player.snapshot().film?.current).toEqual(intro)
    video.dispatchEvent(new Event('ended'))
    expect(player.snapshot().film?.ending).toBe('The end')
  })

  it('keeps a manually paused clip paused after the plugin settles', async () => {
    const { player, video, choice } = await startWithSettlement(({ elapsedMs }) => elapsedMs >= 160)
    player.pause()
    choice.click()
    expect(button('Play video')?.disabled).toBe(true)
    await vi.advanceTimersByTimeAsync(180)
    expect(choice.isConnected).toBe(false)
    expect(button('Play video')?.disabled).toBe(false)
    expect(video.paused).toBe(true)
  })

  it('waits for choice audio to end before starting the exit animation', async () => {
    const settle = vi.fn(({ elapsedMs }) => elapsedMs >= 160)
    const { player, video, choice } = await startWithSettlement(settle, ({ playAudio }) => playAudio('dialogue'))
    choice.click()
    const audio = container.querySelector('audio')!
    expect(video.paused).toBe(true)
    expect(audio.paused).toBe(false)
    await vi.advanceTimersByTimeAsync(1200)
    expect(settle).not.toHaveBeenCalled()
    expect(player.snapshot().mediaTimeMs).toBe(200)
    expect(button('Play video')?.disabled).toBe(true)

    audio.dispatchEvent(new Event('ended'))
    await vi.advanceTimersByTimeAsync(0)
    expect(container.querySelector('audio')).toBeNull()
    expect(settle.mock.calls[0]?.[0].elapsedMs).toBe(0)
    expect(video.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(180)
    expect(video.paused).toBe(false)
    expect(player.snapshot().film?.pendingChoice?.id).toBe('leave')
  })

  it('stops choice audio when leaving the current visit', async () => {
    const settle = vi.fn(() => true)
    const { player, video, choice } = await startWithSettlement(settle, ({ playAudio }) => playAudio('dialogue'))
    choice.click()
    const audio = container.querySelector('audio')!
    expect(audio.paused).toBe(false)
    player.start(exit)
    await vi.advanceTimersByTimeAsync(0)
    expect(audio.isConnected).toBe(false)
    expect(audio.paused).toBe(true)
    expect(settle).not.toHaveBeenCalled()
    expect(video.paused).toBe(true)
    expect(player.snapshot().film?.ending).toBe('The end')
  })

  it('settles the choice if audio stalls', async () => {
    const settle = vi.fn<NonNullable<InteractionRendererHandle['settle']>>(({ elapsedMs }) => elapsedMs >= 160)
    const { player, video, choice } = await startWithSettlement(settle, ({ playAudio }) => playAudio('dialogue'))
    choice.click()
    expect(video.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(container.querySelector('audio')).toBeNull()
    expect(settle).toHaveBeenCalled()
    expect(video.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(180)
    expect(video.paused).toBe(false)
    expect(player.snapshot().film?.pendingChoice?.id).toBe('leave')
  })

  it.each([
    ['stalls', () => false],
    ['throws', () => { throw new Error('Renderer stopped') }],
  ])('releases the video when the settlement renderer %s', async (_failure, settle) => {
    const { player, video, choice } = await startWithSettlement(settle)
    choice.click()
    await vi.advanceTimersByTimeAsync(800)
    expect(player.snapshot().pluginIssue?.code).toBe('renderer-failed')
    expect(choice.isConnected).toBe(false)
    expect(video.paused).toBe(false)
    expect(player.snapshot().film?.pendingChoice?.id).toBe('leave')
  })

  it('drops the pending resume when starting from another node during settlement', async () => {
    const { player, video, choice } = await startWithSettlement(() => false)
    choice.click()
    expect(video.paused).toBe(true)
    player.start(exit)
    await vi.advanceTimersByTimeAsync(900)
    expect(choice.isConnected).toBe(false)
    expect(video.paused).toBe(true)
    expect(player.snapshot().film?.ending).toBe('The end')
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
    endVideo(active)
    expect(view.snapshot().film?.current).toEqual(intro)
    button('Leave')!.click()
    expect(view.snapshot().film?.ending).toBe('The end')
  })

  it('retries interrupted video without replaying the completed introduction', async () => {
    const film = structuredClone(manifest)
    film.flows[0]!.edges[0]!.followUp = dialogue
    view = createFilmPlayerView({ container, manifest: film, resolveMedia: (ref) => `/${ref}` })
    view.start()
    const video = await videoReady()
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
    button('Leave')!.click()
    container.querySelector('audio')!.dispatchEvent(new Event('ended'))
    await Promise.resolve()
    expect(button('Respond')).toBeDefined()

    const visit = view.snapshot().film?.visitToken
    video.dispatchEvent(new Event('error'))
    view.retry()
    const replacement = await videoReady()
    expect(replacement.paused).toBe(true)
    expect(container.querySelector('audio')).toBeNull()
    button('Respond')!.click()
    expect(view.snapshot().film).toMatchObject({ visitToken: visit, selectedFollowUpId: 'response' })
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
