import { vi } from 'vitest'

export function mockWorkspaceEvents() {
  const connections: MockEventSource[] = []
  class MockEventSource {
    onopen: (() => void) | null = null
    onerror: (() => void) | null = null
    onmessage: ((event: MessageEvent<string>) => void) | null = null

    constructor() {
      connections.push(this)
    }

    close() {}
  }

  vi.stubGlobal('EventSource', MockEventSource)
  return {
    connections,
    open() { connections.at(-1)?.onopen?.() },
    disconnect() { connections.at(-1)?.onerror?.() },
    emit(...kinds: string[]) {
      connections.at(-1)?.onmessage?.(new MessageEvent('message', {
        data: JSON.stringify({ type: 'entities.changed', kinds }),
      }))
    },
  }
}
