import type { InteractiveEdge } from '@dreamloom/script-core'
import type { InteractionChoiceSlot } from '@dreamloom/wrangler-player'

export type InteractionChoice = Pick<InteractiveEdge, 'id' | 'label' | 'followUp'>

type BindingIssue = 'missing' | 'unavailable' | 'duplicate' | 'requiresFollowUp' | 'forbidsFollowUp' | 'undeclared'

export function bindingEdge(bindings: Readonly<Record<string, string>> | undefined, slot: string) {
  return bindings && Object.hasOwn(bindings, slot) ? bindings[slot] : undefined
}

export function validateInteractionBindings(
  slots: readonly InteractionChoiceSlot[],
  bindings: Readonly<Record<string, string>> | undefined,
  choices: readonly InteractionChoice[],
): ReadonlyMap<string, BindingIssue> {
  const issues = new Map<string, BindingIssue>()
  const declared = new Set(slots.map(({ id }) => id))
  const occupied = new Map<string, string>()
  const edgesById = new Map(choices.map((edge) => [edge.id, edge]))
  for (const { id, followUp } of slots) {
    const edgeId = bindingEdge(bindings, id)
    const edge = edgeId === undefined ? undefined : edgesById.get(edgeId)
    if (edgeId === undefined) issues.set(id, 'missing')
    else if (!edge) issues.set(id, 'unavailable')
    else if (followUp === 'required' && !edge.followUp) issues.set(id, 'requiresFollowUp')
    else if (followUp === 'forbidden' && edge.followUp) issues.set(id, 'forbidsFollowUp')
    if (edgeId === undefined) continue
    const previous = occupied.get(edgeId)
    if (previous === undefined) occupied.set(edgeId, id)
    else {
      if (!issues.has(previous)) issues.set(previous, 'duplicate')
      if (!issues.has(id)) issues.set(id, 'duplicate')
    }
  }
  for (const id of Object.keys(bindings ?? {})) {
    if (!declared.has(id)) issues.set(id, 'undeclared')
  }
  return issues
}
