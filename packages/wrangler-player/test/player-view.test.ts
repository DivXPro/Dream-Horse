import type { FilmFollowUp, FilmManifestV1, FilmManifestV2 } from '@dreamloom/wrangler'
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

describe('createFilmPlayerView', () => {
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

  it('plays a V2 slot-bound choice and follows the settled result at the end of the clip', async () => {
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
      { id: 'ignore', from: intro, to: exit, kind: 'choice', label: 'Ignore', order: 2 },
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
              const pick = document.createElement('button')
              pick.textContent = 'Pick up'
              pick.onclick = () => { dispatch({ type: 'choose', edgeId: choiceSlots!.answer! }) }
              overlay.append(pick)
              return { update() {}, dispose() { pick.remove() } }
            },
          },
        },
      },
    })
    view.start()
    const video = await videoReady()
    video.currentTime = 0.2
    video.dispatchEvent(new Event('timeupdate'))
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
    film.flows[0]!.edges[1]!.effects = [{ variableId: 'collected', operation: 'add', value: 1 }]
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

  it('opens the default response after an afterChoice timeout and ignores late completion', async () => {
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

  it.each([
    { failure: 'error', response: 'timeout' },
    { failure: 'timeout', response: 'click' },
  ])('holds playback through exit after an intro audio $failure and a response by $response', async ({ failure, response }) => {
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
    if (response === 'timeout') await vi.advanceTimersByTimeAsync(dialogue.timeoutMs)
    else button('Respond')!.click()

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

  it.each([false, true])('releases a rejected default response after intro failure (host paused: %s)', async (paused) => {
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
      options: [{
        ...dialogue.options[0]!, resultEdgeId: 'reply-route',
        effects: [...dialogue.options[0]!.effects!, { variableId: 'points', operation: 'add', value: 1 }],
      }],
    }
    const settle = vi.fn(() => true)
    const { player, video, choice } = await startWithSettlement(settle, undefined, followUp, film)
    choice.click()
    container.querySelector('audio')!.dispatchEvent(new Event('error'))
    await vi.advanceTimersByTimeAsync(0)

    expect(button('Respond')?.closest('[hidden]')).toBeNull()
    expect(video.paused).toBe(true)
    expect(player.snapshot().film?.globalValues.points).toBe(max)
    if (paused) player.pause()
    await vi.advanceTimersByTimeAsync(followUp.timeoutMs)

    const state = player.snapshot()
    expect(state.settling).toBeUndefined()
    expect(state.followUp).toBeUndefined()
    expect(settle).toHaveBeenCalledTimes(1)
    expect(container.querySelector('audio')).toBeNull()
    expect(video.paused).toBe(paused)
    expect(state.film).toMatchObject({
      current: intro, pendingChoice: { id: 'leave' }, globalValues: { points: max, collected: false },
    })
    expect(state.film?.selectedFollowUpId).toBeUndefined()
    expect(state.film?.pendingResultEdgeId).toBeUndefined()

    let playingVideo = video
    if (paused) {
      player.restore(player.checkpoint(), { autoplay: false })
      playingVideo = await videoReady()
      expect(playingVideo.paused).toBe(true)
      expect(player.snapshot().settling).toBeUndefined()
      await player.play()
      expect(playingVideo.paused).toBe(false)
    }
    playingVideo.dispatchEvent(new Event('ended'))
    playingVideo.dispatchEvent(new Event('ended'))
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
    active.dispatchEvent(new Event('ended'))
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
