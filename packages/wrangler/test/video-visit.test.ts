// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { createFilmPlayer } from '../src/index.js'
import { bindVideoVisit } from '../src/web.js'
import type { MediaResolver, VideoVisitOptions } from '../src/web.js'

const ticket: VideoVisitOptions['ticket'] = {
  runId: Symbol('film'),
  visit: 1,
  kind: 'video',
  ref: { flowId: 'lobby', nodeId: 'intro' },
  mediaRef: 'intro-video',
}

function deferred<Value>() {
  let resolve!: (value: Value) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function createVideo() {
  const video = document.createElement('video')
  const play = vi.spyOn(video, 'play').mockResolvedValue(undefined)
  const pause = vi.spyOn(video, 'pause').mockImplementation(() => {})
  return { video, play, pause }
}

function callbacks() {
  return {
    onTime: vi.fn<VideoVisitOptions['onTime']>(),
    onChoose: vi.fn<VideoVisitOptions['onChoose']>().mockReturnValue(true),
    onAction: vi.fn<NonNullable<VideoVisitOptions['onAction']>>().mockReturnValue({ accepted: true }),
    onEnded: vi.fn<VideoVisitOptions['onEnded']>(),
    onStatus: vi.fn<VideoVisitOptions['onStatus']>(),
  }
}

function resolveClip() {
  return '/clip.webm'
}

function fire(video: HTMLVideoElement, type: string) {
  video.dispatchEvent(new Event(type))
}

describe('bindVideoVisit', () => {
  it.each(['fulfills', 'rejects'] as const)('ignores a resolver that %s after disposal', async (outcome) => {
    const { video, play, pause } = createVideo()
    const clip = deferred<string>()
    const resolveMedia = vi.fn<MediaResolver>(() => clip.promise)
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia })

    await vi.waitFor(() => expect(resolveMedia).toHaveBeenCalledOnce())
    const [ref, { signal }] = resolveMedia.mock.calls[0]!
    expect(ref).toBe(ticket.mediaRef)
    binding.dispose()
    binding.dispose()
    if (outcome === 'fulfills') clip.resolve('/stale.webm')
    else clip.reject(new Error('stale resolver'))
    await Promise.resolve()
    fire(video, 'ended')

    expect(signal.aborted).toBe(true)
    expect(video.getAttribute('src')).toBeNull()
    expect(play).not.toHaveBeenCalled()
    expect(pause).toHaveBeenCalledOnce()
    expect(events.onStatus.mock.calls).toEqual([['resolving']])
    expect(events.onTime).not.toHaveBeenCalled()
    expect(events.onEnded).not.toHaveBeenCalled()
    expect(binding.choose('left')).toBe(false)
  })

  it('ignores media events that arrive before the resolved source is attached', async () => {
    const { video, play } = createVideo()
    const clip = deferred<string>()
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: () => clip.promise })

    for (const type of ['loadedmetadata', 'timeupdate', 'seeking', 'seeked', 'playing', 'error', 'ended']) {
      fire(video, type)
    }
    expect(events.onStatus.mock.calls).toEqual([['resolving']])
    expect(events.onTime).not.toHaveBeenCalled()
    expect(events.onEnded).not.toHaveBeenCalled()
    await binding.play()
    expect(play).not.toHaveBeenCalled()
    expect(binding.choose('left')).toBe(false)

    clip.resolve('/clip.webm')
    await Promise.resolve()
    expect(video.getAttribute('src')).toBe('/clip.webm')
    binding.dispose()
  })

  it('allows time updates and choices while autoplay is pending', async () => {
    const { video, play } = createVideo()
    const started = deferred<void>()
    play.mockReturnValue(started.promise)
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })

    await Promise.resolve()
    fire(video, 'loadedmetadata')
    expect(video.getAttribute('src')).toBe('/clip.webm')
    expect(play).toHaveBeenCalledOnce()
    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['ready']])
    expect(events.onTime).toHaveBeenCalledOnce()
    expect(events.onTime).toHaveBeenCalledWith(ticket, 0)
    expect(events.onEnded).not.toHaveBeenCalled()
    expect(binding.choose('left')).toBe(true)

    video.currentTime = 0.5
    fire(video, 'ended')
    expect(events.onEnded).toHaveBeenCalledOnce()
    expect(events.onTime).toHaveBeenCalledOnce()

    started.resolve(undefined)
    await Promise.resolve()
    fire(video, 'playing')
    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['ready'], ['ended']])
    binding.dispose()
  })

  it('forwards an in-video action with the current visit time', async () => {
    const { video } = createVideo()
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })

    expect(binding.triggerAction('pick-key')).toEqual({ accepted: false, reason: 'stale-media' })
    await Promise.resolve()
    fire(video, 'loadedmetadata')
    video.currentTime = 1.25
    expect(binding.dispatch({ type: 'trigger', actionId: 'pick-key' })).toEqual({ accepted: true })
    expect(events.onAction).toHaveBeenCalledWith('pick-key', ticket, 1250)
    events.onChoose.mockReturnValueOnce({ accepted: false, reason: 'window-closed' })
    expect(binding.dispatch({ type: 'choose', edgeId: 'left' })).toEqual({ accepted: false, reason: 'window-closed' })
    expect(events.onChoose).toHaveBeenCalledWith('left', ticket, 1250)
    binding.dispose()
    expect(binding.triggerAction('pick-key')).toEqual({ accepted: false, reason: 'stale-media' })
  })

  it('keeps playing status when metadata arrives after playback starts', async () => {
    const { video } = createVideo()
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })
    await vi.waitFor(() => expect(events.onStatus).toHaveBeenLastCalledWith('playing'))

    expect(binding.choose('left')).toBe(false)
    fire(video, 'loadedmetadata')

    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['playing']])
    expect(binding.choose('left')).toBe(true)
    binding.dispose()
  })

  it('keeps a blocked visit blocked through metadata and a pending manual play', async () => {
    const { video, play } = createVideo()
    const manual = deferred<void>()
    play.mockRejectedValueOnce(new DOMException('Gesture required', 'NotAllowedError'))
    play.mockReturnValueOnce(manual.promise)
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })
    await vi.waitFor(() => expect(events.onStatus).toHaveBeenLastCalledWith('blocked'))

    fire(video, 'loadedmetadata')
    const manualPlay = binding.play()
    expect(play).toHaveBeenCalledTimes(2)
    expect(events.onStatus).toHaveBeenLastCalledWith('blocked')
    expect(binding.choose('left')).toBe(false)

    manual.resolve(undefined)
    await manualPlay
    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['blocked'], ['playing']])
    expect(binding.choose('left')).toBe(true)
    binding.dispose()
  })

  it.each(['fulfillment', 'rejection'] as const)('ignores an older play %s after a newer attempt settles', async (outcome) => {
    const { video, play } = createVideo()
    const autoplay = deferred<void>()
    play.mockReturnValueOnce(autoplay.promise)
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })
    await vi.waitFor(() => expect(play).toHaveBeenCalledOnce())
    fire(video, 'loadedmetadata')

    const blocked = new DOMException('Gesture required', 'NotAllowedError')
    if (outcome === 'fulfillment') {
      play.mockRejectedValueOnce(blocked)
      await binding.play()
      autoplay.resolve(undefined)
    } else {
      await binding.play()
      autoplay.reject(blocked)
    }
    await Promise.resolve()

    expect(events.onStatus.mock.calls).toEqual([
      ['resolving'], ['ready'], [outcome === 'fulfillment' ? 'blocked' : 'playing'],
    ])
    binding.dispose()
  })

  it('accepts native playback and ignores the pending autoplay rejection', async () => {
    const { video, play } = createVideo()
    const autoplay = deferred<void>()
    play.mockReturnValueOnce(autoplay.promise)
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })
    await Promise.resolve()
    fire(video, 'loadedmetadata')
    fire(video, 'playing')
    autoplay.reject(new DOMException('Gesture required', 'NotAllowedError'))
    await Promise.resolve()

    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['ready'], ['playing']])
    expect(binding.choose('left')).toBe(true)
    binding.dispose()
  })

  it('reports a new playback error after an earlier play completed', async () => {
    const { video, play } = createVideo()
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })
    await vi.waitFor(() => expect(events.onStatus).toHaveBeenLastCalledWith('playing'))

    fire(video, 'pause')
    play.mockRejectedValueOnce(new Error('Cannot resume'))
    await binding.play()
    expect(events.onStatus).toHaveBeenLastCalledWith('failed')
    expect(events.onEnded).not.toHaveBeenCalled()
    binding.dispose()
  })

  it('resolves the same ticket again on a fresh element after resolver rejection', async () => {
    const first = createVideo()
    const retry = createVideo()
    const resolveMedia = vi.fn<MediaResolver>(resolveClip).mockRejectedValueOnce(new Error('offline'))
    const events = callbacks()
    const failed = bindVideoVisit(first.video, { ...events, ticket, resolveMedia })
    await vi.waitFor(() => expect(events.onStatus).toHaveBeenLastCalledWith('failed'))
    expect(first.video.getAttribute('src')).toBeNull()
    expect(failed.choose('left')).toBe(false)
    failed.dispose()

    const rebound = bindVideoVisit(retry.video, { ...events, ticket, resolveMedia, autoplay: false })
    await Promise.resolve()
    fire(first.video, 'loadedmetadata')
    fire(first.video, 'error')
    fire(first.video, 'ended')
    expect(events.onStatus).toHaveBeenLastCalledWith('resolving')
    fire(retry.video, 'loadedmetadata')

    expect(resolveMedia.mock.calls.map(([ref]) => ref)).toEqual([ticket.mediaRef, ticket.mediaRef])
    expect(retry.video.getAttribute('src')).toBe('/clip.webm')
    expect(retry.play).not.toHaveBeenCalled()
    expect(events.onStatus).toHaveBeenLastCalledWith('ready')
    expect(events.onEnded).not.toHaveBeenCalled()
    expect(rebound.choose('left')).toBe(true)
    expect(events.onChoose).toHaveBeenCalledWith('left', ticket, 0)
    rebound.dispose()
  })

  it('retains a locked choice on retry and commits it once when the replacement ends', async () => {
    const player = createFilmPlayer({
      schemaVersion: 1,
      entry: ticket.ref,
      variables: [{ id: 'keys', name: 'Keys', type: 'integer', initial: 0 }],
      flows: [{
        id: ticket.ref.flowId, name: 'Lobby', variables: [],
        nodes: [
          { id: ticket.ref.nodeId, name: 'Intro', media: { kind: 'video', ref: ticket.mediaRef }, choiceWindow: { openAtMs: 0 } },
          { id: 'locker', name: 'Locker', ending: 'Opened' },
          { id: 'exit', name: 'Exit', ending: 'Left' },
        ],
        edges: [
          {
            id: 'take', from: ticket.ref, to: { ...ticket.ref, nodeId: 'locker' },
            kind: 'choice', label: 'Take', order: 0,
            effects: [{ variableId: 'keys', operation: 'add', value: 1 }],
          },
          { id: 'leave', from: ticket.ref, to: { ...ticket.ref, nodeId: 'exit' }, kind: 'continue', label: 'Leave', order: 1 },
        ],
      }],
    })
    const first = createVideo().video
    const retry = createVideo().video
    const onEnded = vi.fn(player.completeMedia)
    const options: VideoVisitOptions = {
      ticket: { ...player.view().pendingMedia!, mediaRef: ticket.mediaRef },
      resolveMedia: resolveClip,
      autoplay: false,
      onTime: player.updateMediaTime,
      onChoose: player.chooseMedia,
      onEnded,
      onStatus: vi.fn(),
    }
    const failed = bindVideoVisit(first, options)
    await Promise.resolve()
    fire(first, 'loadedmetadata')
    expect(failed.choose('take')).toBe(true)
    fire(first, 'error')
    failed.dispose()
    fire(first, 'ended')
    expect(player.view()).toMatchObject({ current: ticket.ref, pendingChoice: { id: 'take' }, globalValues: { keys: 0 } })

    const rebound = bindVideoVisit(retry, options)
    await Promise.resolve()
    fire(retry, 'loadedmetadata')
    expect(rebound.choose('take')).toBe(false)
    fire(retry, 'ended')
    fire(retry, 'ended')
    expect(onEnded).toHaveBeenCalledOnce()
    expect(player.view()).toMatchObject({ ending: 'Opened', globalValues: { keys: 1 } })
    rebound.dispose()
  })

  it('reports playback time events and chooses using the live element time', async () => {
    const { video } = createVideo()
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip, autoplay: false })
    await Promise.resolve()

    for (const [type, time] of [
      ['loadedmetadata', 0.125], ['timeupdate', 0.5], ['seeking', 1], ['seeked', 1.25],
    ] as const) {
      video.currentTime = time
      fire(video, type)
    }
    video.currentTime = 1.75
    events.onChoose.mockReturnValueOnce(false)
    expect(binding.choose('left')).toBe(false)
    expect(events.onChoose).toHaveBeenCalledWith('left', ticket, 1750)
    expect(events.onTime.mock.calls).toEqual([[ticket, 125], [ticket, 500], [ticket, 1000], [ticket, 1250]])
    binding.dispose()
  })

  it('completes once on ended and keeps the final frame available', async () => {
    const { video } = createVideo()
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip, autoplay: false })
    await Promise.resolve()
    fire(video, 'loadedmetadata')
    fire(video, 'loadstart')
    fire(video, 'waiting')
    fire(video, 'pause')
    expect(events.onEnded).not.toHaveBeenCalled()

    vi.spyOn(video, 'ended', 'get').mockReturnValue(true)
    expect(binding.choose('left')).toBe(false)
    expect(events.onChoose).not.toHaveBeenCalled()
    events.onEnded.mockImplementation(() => {
      expect(binding.choose('left')).toBe(false)
      fire(video, 'ended')
    })
    fire(video, 'ended')
    fire(video, 'ended')
    fire(video, 'playing')
    fire(video, 'error')

    expect(events.onEnded).toHaveBeenCalledExactlyOnceWith(ticket)
    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['ready'], ['ended']])
    expect(video.getAttribute('src')).toBe('/clip.webm')
    binding.dispose()
  })

  it('ignores in-flight play rejection and media events after disposal', async () => {
    const { video, play } = createVideo()
    const autoplay = deferred<void>()
    play.mockReturnValueOnce(autoplay.promise)
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })
    await Promise.resolve()
    fire(video, 'loadedmetadata')
    binding.dispose()
    autoplay.reject(new Error('stale play'))
    await Promise.resolve()
    for (const type of ['loadedmetadata', 'timeupdate', 'seeking', 'seeked', 'playing', 'error', 'ended']) {
      fire(video, type)
    }

    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['ready']])
    expect(events.onTime).toHaveBeenCalledOnce()
    expect(events.onEnded).not.toHaveBeenCalled()
    expect(binding.choose('left')).toBe(false)
    await binding.play()
    expect(play).toHaveBeenCalledOnce()
  })

  it('fails on a blank resolved URL without starting playback', async () => {
    const { video, play } = createVideo()
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: () => '  ' })
    await Promise.resolve()

    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['failed']])
    expect(video.getAttribute('src')).toBeNull()
    expect(play).not.toHaveBeenCalled()
    binding.dispose()
  })

  it('fails when the resolver throws synchronously', () => {
    const { video, play } = createVideo()
    const events = callbacks()
    expect(() => bindVideoVisit(video, {
      ...events,
      ticket,
      resolveMedia: () => { throw new Error('bad resolver') },
    })).not.toThrow()

    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['failed']])
    expect(video.getAttribute('src')).toBeNull()
    expect(play).not.toHaveBeenCalled()
  })

  it('recognizes NotAllowedError across realms', async () => {
    const { video, play } = createVideo()
    play.mockRejectedValueOnce({ name: 'NotAllowedError' })
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })
    await vi.waitFor(() => expect(events.onStatus).toHaveBeenLastCalledWith('blocked'))
    binding.dispose()
  })

  it.each(['play rejection', 'media error'] as const)('fails on %s without completing the visit', async (outcome) => {
    const { video, play } = createVideo()
    const started = deferred<void>()
    play.mockReturnValueOnce(started.promise)
    const events = callbacks()
    const binding = bindVideoVisit(video, { ...events, ticket, resolveMedia: resolveClip })
    await Promise.resolve()
    fire(video, 'loadedmetadata')

    if (outcome === 'play rejection') started.reject(new Error('unsupported media'))
    else {
      fire(video, 'error')
      started.resolve(undefined)
    }
    await Promise.resolve()
    fire(video, 'ended')
    expect(events.onStatus.mock.calls).toEqual([['resolving'], ['ready'], ['failed']])
    expect(events.onEnded).not.toHaveBeenCalled()
    expect(binding.choose('left')).toBe(false)
    binding.dispose()
  })
})
