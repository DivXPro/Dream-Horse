import type { IProject } from '@dreamerbird/core'

// The host locks interactive editing during takeover. Only the modeling API
// receives this lease. Keep the guard tied to a single dispatch, even on abort.
const commands = new WeakMap<IProject, { signal: AbortSignal }>()

export const stageModeling = {
  enabled: true,
  agentEditLease(project: IProject) {
    const current = commands.get(project)
    return current && !current.signal.aborted ? current : undefined
  },
}

export async function withModelingAccess<T>(project: IProject, signal: AbortSignal, run: () => Promise<T>) {
  const lease = { signal }
  commands.set(project, lease)
  try {
    return await run()
  } finally {
    if (commands.get(project) === lease) commands.delete(project)
  }
}
