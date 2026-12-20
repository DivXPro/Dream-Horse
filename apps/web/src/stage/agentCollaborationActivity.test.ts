import { afterEach, expect, test, vi } from 'vitest'
import type { SharedWorkbench } from '@dreamerbird/workbench'
import {
  createAgentCollaborationActivityBus,
  mergeAgentCollaborationActivity,
  readAgentCollaborationActivity,
  resetAgentCollaborationActivityBus,
  type AgentCollaborationActivityBus,
} from './agentCollaborationActivity.js'

const buses: AgentCollaborationActivityBus[] = []

function channelName() {
  return 'dreamloom-agent-activity-test-' + crypto.randomUUID()
}

function createBus(channel = channelName()) {
  const bus = createAgentCollaborationActivityBus(channel)
  buses.push(bus)
  return bus
}

afterEach(() => {
  for (const bus of buses) bus.dispose()
  buses.length = 0
  resetAgentCollaborationActivityBus()
})

test('aggregates concurrent Agent transactions and clears each token independently', () => {
  const bus = createBus()
  const changed = vi.fn()
  const unsubscribe = bus.subscribe(changed)

  expect(bus.snapshot('stage')).toEqual({ editing: false, targets: [], locked: [] })
  bus.begin('stage', 'transaction-a', ['uid-a', 'uid-a', 'uid-b'])
  expect(bus.snapshot('stage')).toEqual({
    editing: true,
    targets: ['uid-a', 'uid-b'],
    locked: [],
  })
  expect(bus.snapshot('other')).toEqual({ editing: false, targets: [], locked: [] })

  bus.begin('stage', 'transaction-b', ['uid-b', 'uid-c'])
  bus.setLocked('stage', 'transaction-a', ['uid-b', 'uid-b'])
  bus.setLocked('stage', 'transaction-b', ['uid-a'])
  const combined = bus.snapshot('stage')
  expect(combined.editing).toBe(true)
  expect(combined.targets).toEqual(['uid-a', 'uid-b', 'uid-c'])
  expect(combined.locked).toEqual(['uid-b', 'uid-a'])

  bus.end('transaction-a')
  expect(bus.snapshot('stage')).toEqual({
    editing: true,
    targets: ['uid-b', 'uid-c'],
    locked: ['uid-a'],
  })
  bus.end('transaction-b')
  expect(bus.snapshot('stage')).toEqual({ editing: false, targets: [], locked: [] })
  expect(changed).toHaveBeenCalled()
  unsubscribe()
})

test('replicates editing, lease locks and completion across editor windows', async () => {
  const channel = channelName()
  const background = createBus(channel)
  const visible = createBus(channel)

  background.begin('stage', 'transaction-a', ['uid-a'])
  await vi.waitFor(() => {
    expect(visible.snapshot('stage')).toEqual({ editing: true, targets: ['uid-a'], locked: [] })
  })

  background.setLocked('stage', 'transaction-a', ['uid-a'])
  await vi.waitFor(() => {
    expect(visible.snapshot('stage')).toEqual({ editing: true, targets: ['uid-a'], locked: ['uid-a'] })
  })

  background.end('transaction-a')
  await vi.waitFor(() => {
    expect(visible.snapshot('stage')).toEqual({ editing: false, targets: [], locked: [] })
  })

  visible.begin('stage', 'transaction-b', ['uid-b'])
  await vi.waitFor(() => {
    expect(background.snapshot('stage')).toEqual({ editing: true, targets: ['uid-b'], locked: [] })
  })
})

test('provides the current Agent activity to an editor opened after the edit begins', async () => {
  const channel = channelName()
  const background = createBus(channel)
  background.begin('stage', 'transaction-a', ['uid-a'])
  background.setLocked('stage', 'transaction-a', ['uid-a'])

  const lateEditor = createBus(channel)
  await vi.waitFor(() => {
    expect(lateEditor.snapshot('stage')).toEqual({
      editing: true,
      targets: ['uid-a'],
      locked: ['uid-a'],
    })
  })
})

test('clears published activity when an editor unloads or is disposed', async () => {
  const channel = channelName()
  const background = createBus(channel)
  const visible = createBus(channel)
  background.begin('stage', 'transaction-a', ['uid-a'])
  visible.begin('stage', 'transaction-b', ['uid-b'])
  await vi.waitFor(() => {
    expect([...visible.snapshot('stage').targets].sort()).toEqual(['uid-a', 'uid-b'])
    expect([...background.snapshot('stage').targets].sort()).toEqual(['uid-a', 'uid-b'])
  })

  background.dispose()
  await vi.waitFor(() => {
    expect(visible.snapshot('stage')).toEqual({ editing: true, targets: ['uid-b'], locked: [] })
  })

  window.dispatchEvent(new Event('pagehide'))
  expect(visible.snapshot('stage')).toEqual({ editing: false, targets: [], locked: [] })
})

test('derives P4 Agent activity from protocol presence and active leases only', () => {
  type View = Pick<ReturnType<SharedWorkbench['view']>, 'status'>
  const peer = (session: string, type: 'human' | 'agent') => ({
    id: session, session, type, selection: [], action: '',
  })
  const lease = (session: string, targets: string[]) => ({
    id: 'lease-' + session, session, targets, fence: 1, expires: Date.now() + 10_000,
    base: 0, reads: [], writes: [], exclusive: false,
  })
  const read = (view: View) => readAgentCollaborationActivity(view)

  expect(read({ status: { peers: [peer('human', 'human')], leases: [lease('human', ['box'])] } as never }))
    .toEqual({ editing: false, targets: [], locked: [] })
  expect(read({ status: { peers: [peer('agent', 'agent')], leases: [] } as never }))
    .toEqual({ editing: true, targets: [], locked: [] })
  expect(read({
    status: {
      peers: [peer('human', 'human'), peer('agent', 'agent')],
      leases: [lease('human', ['human-box']), lease('agent', ['box', 'box'])],
    } as never,
  })).toEqual({ editing: true, targets: ['box'], locked: ['box'] })
})

test('merges local and protocol Agent activity without treating edit targets as locks', () => {
  expect(mergeAgentCollaborationActivity(
    { editing: true, targets: ['box'], locked: [] },
    { editing: true, targets: ['lamp'], locked: ['box'] },
  )).toEqual({ editing: true, targets: ['box', 'lamp'], locked: ['box'] })
  expect(mergeAgentCollaborationActivity(
    { editing: true, targets: ['box'], locked: [] },
    { editing: false, targets: [], locked: [] },
  )).toEqual({ editing: true, targets: ['box'], locked: [] })
})
