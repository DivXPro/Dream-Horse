import { useCallback, useSyncExternalStore } from 'react'
import type { SharedWorkbench } from '@dreamerbird/workbench'

export type AgentCollaborationActivity = {
  editing: boolean
  targets: readonly string[]
  locked: readonly string[]
}

type ActivityEntry = {
  scene: string
  targets: readonly string[]
  locked: readonly string[]
}

type ActivityMessage =
  | { type: 'state'; source: string; scene: string; token: string; targets: readonly string[]; locked: readonly string[]; ended?: true }
  | { type: 'query'; source: string }
  | { type: 'bye'; source: string }

export type AgentCollaborationActivityBus = {
  snapshot(scene?: string): AgentCollaborationActivity
  subscribe(listener: () => void): () => void
  begin(scene: string, token: string, targets: readonly string[]): void
  setLocked(scene: string, token: string, locked: readonly string[]): void
  end(token: string): void
  dispose(): void
}

export const AGENT_COLLABORATION_ACTIVITY_CHANNEL = 'dreamloom.agent-collaboration-activity'

const EMPTY: AgentCollaborationActivity = { editing: false, targets: [], locked: [] }

function uniqueIds(values: readonly string[]) {
  return [...new Set(values.filter(value => value.length > 0))]
}

function sourceId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch {
  }
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
}

function aggregate(entries: Iterable<ActivityEntry>): AgentCollaborationActivity {
  const targets = new Set<string>()
  const locked = new Set<string>()
  let editing = false
  for (const entry of entries) {
    editing = true
    for (const uid of entry.targets) targets.add(uid)
    for (const uid of entry.locked) locked.add(uid)
  }
  if (!editing) return EMPTY
  return { editing: true, targets: [...targets], locked: [...locked] }
}

export function mergeAgentCollaborationActivity(
  ...activities: readonly (AgentCollaborationActivity | undefined)[]
): AgentCollaborationActivity {
  const targets = new Set<string>()
  const locked = new Set<string>()
  let editing = false
  for (const activity of activities) {
    if (!activity?.editing) continue
    editing = true
    for (const uid of activity.targets) if (uid) targets.add(uid)
    for (const uid of activity.locked) if (uid) locked.add(uid)
  }
  if (!editing) return EMPTY
  return { editing: true, targets: [...targets], locked: [...locked] }
}

export function readAgentCollaborationActivity(
  view?: Pick<ReturnType<SharedWorkbench['view']>, 'status'>,
): AgentCollaborationActivity {
  const status = view?.status
  if (!status) return EMPTY
  const agents = new Set(status.peers.filter((peer) => peer.type === 'agent').map((peer) => peer.session))
  if (!agents.size) return EMPTY
  const locked = new Set<string>()
  for (const lease of status.leases) {
    if (!agents.has(lease.session)) continue
    for (const uid of lease.targets) if (uid) locked.add(uid)
  }
  const targets = [...locked]
  return { editing: true, targets, locked: [...locked] }
}

export function createAgentCollaborationActivityBus(
  channelName = AGENT_COLLABORATION_ACTIVITY_CHANNEL,
): AgentCollaborationActivityBus {
  const source = sourceId()
  const local = new Map<string, ActivityEntry>()
  const remote = new Map<string, Map<string, ActivityEntry>>()
  const listeners = new Set<() => void>()
  const cached = new Map<string, AgentCollaborationActivity>()
  let channel: BroadcastChannel | undefined
  let disposed = false

  function notify() {
    cached.clear()
    for (const listener of [...listeners]) listener()
  }

  function post(message: ActivityMessage) {
    try {
      channel?.postMessage(message)
    } catch {
    }
  }

  function broadcastState(token: string, entry: ActivityEntry | undefined, scene: string) {
    if (entry) {
      post({ type: 'state', source, scene, token, targets: entry.targets, locked: entry.locked })
    } else {
      post({ type: 'state', source, scene, token, targets: [], locked: [], ended: true })
    }
  }

  function clearLocal() {
    const entries = [...local.entries()]
    local.clear()
    if (entries.length) {
      post({ type: 'bye', source })
      notify()
    }
  }

  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(channelName)
      channel.addEventListener('message', (event: MessageEvent<ActivityMessage>) => {
        const message = event.data
        if (!message || typeof message !== 'object' || message.source === source) return
        if (message.type === 'bye') {
          if (remote.delete(message.source)) notify()
          return
        }
        if (message.type === 'query') {
          for (const [token, entry] of local) broadcastState(token, entry, entry.scene)
          return
        }
        if (message.type !== 'state' || typeof message.token !== 'string' || typeof message.scene !== 'string') return
        let entries = remote.get(message.source)
        if (message.ended) {
          if (!entries?.delete(message.token)) return
          if (!entries.size) remote.delete(message.source)
          notify()
          return
        }
        if (!entries) {
          entries = new Map()
          remote.set(message.source, entries)
        }
        entries.set(message.token, {
          scene: message.scene,
          targets: uniqueIds(Array.isArray(message.targets) ? message.targets : []),
          locked: uniqueIds(Array.isArray(message.locked) ? message.locked : []),
        })
        notify()
      })
      channel.postMessage({ type: 'query', source } satisfies ActivityMessage)
    } catch {
      channel = undefined
    }
  }

  const onPageClose = () => { clearLocal() }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageClose)
    window.addEventListener('beforeunload', onPageClose)
  }

  function findLocal(token: string) {
    return local.get(token)
  }

  return {
    snapshot(scene) {
      if (!scene) return EMPTY
      const hit = cached.get(scene)
      if (hit) return hit
      const entries: ActivityEntry[] = []
      for (const entry of local.values()) if (entry.scene === scene) entries.push(entry)
      for (const entriesByToken of remote.values()) {
        for (const entry of entriesByToken.values()) if (entry.scene === scene) entries.push(entry)
      }
      const next = aggregate(entries)
      cached.set(scene, next)
      return next
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    begin(scene, token, targets) {
      if (disposed) return
      const next = { scene, targets: uniqueIds(targets), locked: [] }
      local.set(token, next)
      broadcastState(token, next, scene)
      notify()
    },
    setLocked(scene, token, locked) {
      if (disposed) return
      const entry = findLocal(token)
      if (!entry || entry.scene !== scene) return
      const next = uniqueIds(locked)
      if (next.length === entry.locked.length && next.every((uid, index) => uid === entry.locked[index])) return
      const updated = { ...entry, locked: next }
      local.set(token, updated)
      broadcastState(token, updated, scene)
      notify()
    },
    end(token) {
      if (disposed) return
      const entry = local.get(token)
      if (!entry) return
      local.delete(token)
      broadcastState(token, undefined, entry.scene)
      notify()
    },
    dispose() {
      if (disposed) return
      clearLocal()
      disposed = true
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', onPageClose)
        window.removeEventListener('beforeunload', onPageClose)
      }
      try { channel?.close() } catch {
      }
      channel = undefined
      listeners.clear()
      cached.clear()
    },
  }
}

let defaultBus: AgentCollaborationActivityBus | undefined

export function getAgentCollaborationActivityBus() {
  return defaultBus ??= createAgentCollaborationActivityBus()
}

export function resetAgentCollaborationActivityBus() {
  defaultBus?.dispose()
  defaultBus = undefined
}

export function beginAgentCollaborationActivity(scene: string, token: string, targets: readonly string[]) {
  getAgentCollaborationActivityBus().begin(scene, token, targets)
}

export function setAgentCollaborationLease(scene: string, token: string, locked: readonly string[]) {
  getAgentCollaborationActivityBus().setLocked(scene, token, locked)
}

export function endAgentCollaborationActivity(token: string) {
  getAgentCollaborationActivityBus().end(token)
}

export function currentAgentCollaborationActivity(scene?: string) {
  return getAgentCollaborationActivityBus().snapshot(scene)
}

export function useAgentCollaborationActivity(scene?: string) {
  const bus = getAgentCollaborationActivityBus()
  const subscribe = useCallback((listener: () => void) => bus.subscribe(listener), [bus])
  const getSnapshot = useCallback(() => bus.snapshot(scene), [bus, scene])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function useSharedAgentCollaborationActivity(connection?: SharedWorkbench) {
  const subscribeConnection = useCallback(
    (listener: () => void) => connection?.subscribe(listener) ?? (() => {}),
    [connection],
  )
  const getConnectionView = useCallback(() => connection?.view(), [connection])
  const view = useSyncExternalStore(subscribeConnection, getConnectionView, getConnectionView)
  const local = useAgentCollaborationActivity(view?.snapshot?.scene)
  return mergeAgentCollaborationActivity(local, readAgentCollaborationActivity(view))
}
