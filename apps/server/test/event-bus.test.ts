import { describe, expect, test } from 'vitest'
import { createEventBus } from '../src/realtime/event-bus.js'
import type { EntitiesChangedEvent } from '../src/realtime/event-bus.js'

const event = (workspaceId: string): EntitiesChangedEvent => ({
  type: 'entities.changed',
  workspaceId,
  kinds: ['characters'],
  sourceUserId: 'user_local',
})

describe('EventBus', () => {
  test('publish delivers the event to subscribers of the same workspace', () => {
    const bus = createEventBus()
    const received: EntitiesChangedEvent[] = []
    bus.subscribe('ws_1', (e) => received.push(e))
    bus.publish(event('ws_1'))
    expect(received).toEqual([event('ws_1')])
  })

  test('events are isolated per workspace', () => {
    const bus = createEventBus()
    const received: EntitiesChangedEvent[] = []
    bus.subscribe('ws_1', (e) => received.push(e))
    bus.publish(event('ws_2'))
    expect(received).toEqual([])
  })

  test('unsubscribe stops delivery and publishing with no subscribers is a no-op', () => {
    const bus = createEventBus()
    const received: EntitiesChangedEvent[] = []
    const off = bus.subscribe('ws_1', (e) => received.push(e))
    off()
    bus.publish(event('ws_1'))
    expect(received).toEqual([])
  })

  test('a throwing listener does not break other subscribers', () => {
    const bus = createEventBus()
    const received: EntitiesChangedEvent[] = []
    bus.subscribe('ws_1', () => {
      throw new Error('boom')
    })
    bus.subscribe('ws_1', (e) => received.push(e))
    bus.publish(event('ws_1'))
    expect(received).toHaveLength(1)
  })

  test('a listener unsubscribing itself mid-publish does not skip the rest', () => {
    const bus = createEventBus()
    const received: string[] = []
    const off = bus.subscribe('ws_1', () => {
      received.push('first')
      off()
    })
    bus.subscribe('ws_1', () => received.push('second'))
    bus.publish(event('ws_1'))
    expect(received).toEqual(['first', 'second'])
  })
})
