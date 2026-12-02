import { useSyncExternalStore } from 'react'
import type { NodeRef } from '@dreamloom/script-core'

export type AgentPanelVisibility = 'unopened' | 'open' | 'minimized'

type AgentDock = {
  element: HTMLElement
  nodeRef: NodeRef
  visibility: AgentPanelVisibility
  onOpenChange: (open: boolean) => void
}

let current: AgentDock | null = null
const listeners = new Set<() => void>()

function publish(dock: AgentDock | null) {
  current = dock
  for (const listener of listeners) listener()
}

export function registerAgentDock(dock: AgentDock): () => void {
  publish(dock)
  return () => {
    if (current === dock) publish(null)
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): AgentDock | null {
  return current
}

export function useAgentDock(): AgentDock | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}
