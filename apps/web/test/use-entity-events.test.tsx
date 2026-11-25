import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { createMemoryEntityStore } from '@dreamloom/script-core'
import type { EntityRefreshKind, EntityStore } from '@dreamloom/script-core'
import { useEntityEvents } from '../src/realtime/useEntityEvents.js'

// jsdom 无 EventSource;这里给一个可控桩:测试持有实例,手动喂 onmessage。
class StubEventSource {
  static instances: StubEventSource[] = []
  onmessage: ((message: MessageEvent<string>) => void) | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  constructor(readonly url: string) {
    StubEventSource.instances.push(this)
  }
  close(): void {
    this.closed = true
  }
}

function emit(source: StubEventSource, payload: unknown): void {
  source.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent<string>)
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function Probe({ store, eventsUrl }: { store: EntityStore; eventsUrl: string }) {
  useEntityEvents(store, eventsUrl)
  return null
}

test("entities.changed 携带 kinds:['props'] 时,300ms 防抖后 refresh(['props'])", async () => {
  StubEventSource.instances = []
  vi.stubGlobal('EventSource', StubEventSource)
  const refresh = vi.fn(async () => {})
  const store: EntityStore = { ...createMemoryEntityStore(), refresh }
  const { unmount } = render(<Probe store={store} eventsUrl="/api/events" />)
  const source = StubEventSource.instances[0]!
  expect(source.url).toBe('/api/events')

  await act(async () => {
    // 连发两条(模拟 Agent 一轮对话的多次写入),kinds 取并集、合并成一次 refresh。
    emit(source, { type: 'entities.changed', kinds: ['props'] })
    emit(source, { type: 'entities.changed', kinds: ['props', 'unknownKind'] })
    // 越过 REFRESH_DEBOUNCE_MS 防抖窗口。
    await vi.advanceTimersByTimeAsync(300)
  })

  expect(refresh).toHaveBeenCalledTimes(1)
  expect(refresh).toHaveBeenCalledWith(['props'])

  unmount()
  expect(source.closed).toBe(true)
})

test('SSE 首次连接和断线重连后都全量刷新实体，补回错过的事件', async () => {
  StubEventSource.instances = []
  vi.stubGlobal('EventSource', StubEventSource)
  const allKinds = new Set<EntityRefreshKind>([
    'characters', 'sets', 'props', 'characterRelations', 'setRelations', 'worldbuildingSettings',
  ])
  const refreshed: Set<EntityRefreshKind>[] = []
  const refresh: EntityStore['refresh'] = async (kinds) => {
    refreshed.push(new Set(kinds ?? allKinds))
  }
  const store: EntityStore = { ...createMemoryEntityStore(), refresh }
  const { unmount } = render(<Probe store={store} eventsUrl="/api/events" />)
  const source = StubEventSource.instances[0]!

  await act(async () => {
    source.onopen?.()
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(refreshed).toEqual([allKinds])

  await act(async () => {
    source.onerror?.()
    source.onopen?.()
    await vi.advanceTimersByTimeAsync(300)
  })
  expect(refreshed).toEqual([allKinds, allKinds])

  unmount()
})
