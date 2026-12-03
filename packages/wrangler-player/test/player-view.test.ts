import type { FilmManifestV1 } from '@dreamloom/wrangler'
import type { InteractionRendererHandle } from '@dreamloom/wrangler-plugin-sdk'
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

async function startWithSettlement(
  settle: NonNullable<InteractionRendererHandle['settle']>,
  afterChoice?: InteractionRendererHandle['afterChoice'],
) {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'performance'] })
  const film = structuredClone(manifest)
  film.flows[0]!.nodes[0]!.interactionPlugin = { id: 'test-renderer', version: '1.0.0', config: {} }
  const player = createFilmPlayerView({
    container, manifest: film, resolveMedia: (ref) => ref === 'dialogue' ? '/dialogue.mp3' : '/clip.webm',
    renderers: {
      'test-renderer@1.0.0': {
        apiVersion: 1,
        parseConfig: () => ({}),
        renderer: {
          mount({ container: overlay, dispatch, prepareAudio }) {
            if (afterChoice) prepareAudio?.('dialogue')
            const choice = document.createElement('button')
            choice.textContent = 'Plugin choice'
            choice.onclick = () => { dispatch({ type: 'choose', edgeId: 'leave' }) }
            overlay.append(choice)
            return {
              update(frame) { choice.hidden = frame.options.length === 0 },
              settle,
              ...(afterChoice && { afterChoice }),
              dispose() { choice.remove() },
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

describe('createFilmPlayerView', () => {
  it('offers a PIN fallback, keeps the film paused through reload, and routes at the end', async () => {
    const film = structuredClone(manifest)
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
    const checkpoint = JSON.parse(JSON.stringify(view.checkpoint()))
    view.restore(checkpoint)
    video = await videoReady()
    expect(video.currentTime).toBe(0.2)
    expect(video.paused).toBe(true)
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

  it('lets a draw plugin dismiss its result and releases a stalled plugin hold', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const film = structuredClone(manifest)
    const flow = film.flows[0]!
    flow.nodes[0] = {
      id: 'intro', name: 'Intro', media: { kind: 'video', ref: 'clip' },
      challenge: {
        id: 'pool', kind: 'draw', label: 'Cards', openAtMs: 0, timeoutMs: 1000,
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
    await vi.advanceTimersByTimeAsync(1000)
    expect(video.paused).toBe(false)
    button('Open cards')!.click()
    button('Flip')!.click()
    expect(video.paused).toBe(true)
    button('Key')!.click()
    expect(video.paused).toBe(false)
    expect(view.snapshot().film?.challenge).toBeUndefined()
  })

  it('restores an open follow-up while preserving the locked branch', async () => {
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
    view.restore(view.checkpoint())
    const restored = await videoReady()
    expect(restored.paused).toBe(true)
    button('Answer')!.click()
    expect(restored.paused).toBe(false)
    expect(view.snapshot().film?.selectedFollowUpId).toBe('answer')
    restored.dispatchEvent(new Event('ended'))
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

  it.each(['Respond', 'timeout'])('plays the configured follow-up with the default renderer via %s', async (selection) => {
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
    if (selection === 'timeout') await vi.advanceTimersByTimeAsync(1500)
    else button('Respond')!.click()
    expect(button('Respond')).toBeUndefined()
    expect(container.querySelector('audio')?.getAttribute('src')).toBe('/response')
    expect(view.snapshot().film?.globalValues.collected).toBe(true)
    expect(video.paused).toBe(true)
    container.querySelector('audio')!.dispatchEvent(new Event('ended'))
    await vi.advanceTimersByTimeAsync(0)
    expect(video.paused).toBe(false)
    expect(view.snapshot().film?.pendingChoice?.id).toBe('leave')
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
    const { player, video, choice } = await startWithSettlement(() => true, ({ playAudio }) => playAudio('dialogue'))
    choice.click()
    expect(video.paused).toBe(true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(container.querySelector('audio')).toBeNull()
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
