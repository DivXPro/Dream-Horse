import { inferFilmInteractionTemplate, validateFilmRelease } from '@dreamloom/wrangler'
import type { FilmManifest, FilmReleaseIssue } from '@dreamloom/wrangler'
import { validateInteractionConfig, type HttpPluginCatalog } from '@dreamloom/wrangler-player'
import { validateInteractionBindings, validateInteractionPathBindings } from './interaction-bindings.js'

export type InteractionReleaseIssue = {
  code: string
  path: FilmReleaseIssue['path']
  message?: string
}

export async function validateInteractionRelease(
  manifest: FilmManifest,
  catalog: HttpPluginCatalog,
  signal = new AbortController().signal,
): Promise<readonly InteractionReleaseIssue[]> {
  const issues: InteractionReleaseIssue[] = [...validateFilmRelease(manifest)]
  const refs = manifest.flows.flatMap((flow, flowIndex) => flow.nodes.flatMap((node, nodeIndex) => {
    if (!node.interactionPlugin) return []
    return [{
      ref: node.interactionPlugin, node, flow,
      path: ['flows', flowIndex, 'nodes', nodeIndex, 'interactionPlugin'],
    }]
  }))
  if (!refs.length) return issues

  const definitions = await catalog.listComponents(signal)
  const known = new Map(definitions.map((definition) => [`${definition.id}@${definition.version}`, definition]))
  const legacy = new Map<string, Promise<unknown>>()
  for (const { ref, node, flow, path } of refs) {
    const key = `${ref.id}@${ref.version}`
    const definition = known.get(key)
    const slotBindings = 'slotBindings' in ref ? ref.slotBindings : undefined
    const pathBindings = 'pathBindings' in ref ? ref.pathBindings : undefined
    if (!definition) {
      const existing = legacy.get(key) ?? catalog.resolve(ref, signal)
      legacy.set(key, existing)
      if (!await existing || slotBindings || pathBindings) issues.push({ code: 'componentUnavailable', path, message: key })
      continue
    }
    const template = inferFilmInteractionTemplate(node, flow)
    if (template === undefined || !definition.authoring.templates.includes(template)) {
      issues.push({ code: 'unsupportedTemplate', path, message: key })
    }
    const choices = flow.edges.filter(({ kind, from }) => kind === 'choice'
      && from.flowId === flow.id && from.nodeId === node.id)
    for (const [slot, code] of validateInteractionBindings(definition.authoring.choiceSlots, slotBindings, choices)) {
      issues.push({ code, path: [...path, 'slotBindings', slot] })
    }
    for (const [key, code] of validateInteractionPathBindings(definition.authoring.interactionPaths ?? [], pathBindings, choices)) {
      issues.push({ code, path: [...path, 'pathBindings', key] })
    }
    for (const issue of validateInteractionConfig(definition, ref.config)) {
      const field = issue.path.split('/').slice(1).map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
      issues.push({ code: 'invalidInteractionConfig', path: [...path, 'config', ...field], message: issue.message })
    }
  }
  return issues
}
