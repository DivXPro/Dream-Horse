import type { InteractiveEdge, InteractivePathBinding } from '@dreamloom/script-core'
import type { InteractionChoiceSlot, InteractionPathDefinition } from '@dreamloom/wrangler-player'

export type InteractionChoice = Pick<InteractiveEdge, 'id' | 'label' | 'followUp'>

export type BindingIssue = 'missing' | 'unavailable' | 'duplicate' | 'requiresFollowUp' | 'forbidsFollowUp'
  | 'undeclared' | 'internalEdge' | 'noResponses' | 'unexpectedResponses'
export type PathBindings = Readonly<Record<string, InteractivePathBinding>>
export type InteractionPathRow = {
  path: string
  label: string
  leaf: boolean
  depth: number
  group: boolean
  dynamic: boolean
  responseId?: string
  parentPath?: string
}

export function listInteractionPaths(
  paths: readonly InteractionPathDefinition[],
  { bindings, depth = 0 }: { bindings?: PathBindings | undefined; depth?: number } = {},
): InteractionPathRow[] {
  return paths.flatMap(({ path, label, kind, children }) => {
    const group = kind === 'group' || children !== undefined
    const dynamic = kind === 'group' && children === undefined
    const row = { path, label, leaf: !group, depth, group, dynamic }
    if (children !== undefined) {
      return [row, ...listInteractionPaths(children, { bindings, depth: depth + 1 })]
    }
    if (!dynamic) return [row]
    const responses = bindings?.[path]?.responses ?? []
    return [row, ...responses.map((response) => ({
      path: `${path}/${response.id}`,
      label: response.label,
      leaf: true,
      depth: depth + 1,
      group: false,
      dynamic: false,
      responseId: response.id,
      parentPath: path,
    }))]
  })
}

function childResponses(path: string, bindings: PathBindings | undefined) {
  const prefix = `${path}/`
  return Object.entries(bindings ?? {}).flatMap(([key, binding]) => {
    if (!key.startsWith(prefix)) return []
    const id = key.slice(prefix.length)
    if (!id || id.includes('/') || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return []
    return [{ id, label: binding.label ?? id }]
  })
}

export function normalizeInteractionPathBindings(
  paths: readonly InteractionPathDefinition[], bindings: PathBindings | undefined, preserveUnknown = false,
): Record<string, InteractivePathBinding> | undefined {
  const normalized: Record<string, InteractivePathBinding> = preserveUnknown ? { ...bindings } : {}
  for (const row of listInteractionPaths(paths)) {
    const previous = bindings?.[row.path]
    const { edgeId, responses, ...rest } = previous ?? {}
    if (row.dynamic) {
      const nextResponses = (responses ?? childResponses(row.path, bindings))
        .map(({ id, label }) => ({ id, label }))
      normalized[row.path] = { ...rest, label: row.label, responses: nextResponses }
      for (const response of nextResponses) {
        const childPath = `${row.path}/${response.id}`
        const { edgeId: childEdgeId, responses: _nested, ...child } = bindings?.[childPath] ?? {}
        normalized[childPath] = {
          ...child, label: response.label,
          ...(childEdgeId !== undefined && { edgeId: childEdgeId }),
        }
      }
    } else if (row.group) {
      normalized[row.path] = { ...rest, label: row.label }
    } else {
      normalized[row.path] = { ...rest, label: row.label, ...(edgeId !== undefined && { edgeId }) }
    }
  }
  return Object.keys(normalized).length ? normalized : undefined
}

export function validateInteractionPathBindings(
  paths: readonly InteractionPathDefinition[], bindings: PathBindings | undefined, choices: readonly InteractionChoice[],
): ReadonlyMap<string, BindingIssue> {
  const rows = listInteractionPaths(paths, { bindings })
  const declared = new Set(rows.map(({ path }) => path))
  const leaves = rows.filter(({ leaf }) => leaf).map(({ path, label }) => ({
    id: path, label, followUp: 'forbidden' as const,
  }))
  const edges = Object.fromEntries(leaves.flatMap(({ id }) => {
    const edge = bindings && Object.hasOwn(bindings, id) ? bindings[id]?.edgeId : undefined
    return edge === undefined ? [] : [[id, edge]]
  }))
  const issues = new Map(validateInteractionBindings(leaves, edges, choices))
  for (const { group, dynamic, leaf, path } of rows) {
    const binding = bindings && Object.hasOwn(bindings, path) ? bindings[path] : undefined
    if (group && !binding) issues.set(path, 'missing')
    if (group && binding?.edgeId !== undefined) issues.set(path, 'internalEdge')
    if (dynamic && !binding?.responses?.length) issues.set(path, 'noResponses')
    if (leaf && binding?.responses !== undefined) issues.set(path, 'unexpectedResponses')
  }
  for (const path of Object.keys(bindings ?? {})) {
    if (!declared.has(path)) issues.set(path, 'undeclared')
  }
  return issues
}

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
