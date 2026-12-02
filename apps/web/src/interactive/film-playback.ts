import type { InteractiveProject, SceneId, ScriptNode } from '@dreamloom/script-core'
import type { FilmEffect, FilmManifestV1, FilmNode, FilmVariable, NodeRef } from '@dreamloom/wrangler'

function copyRef({ flowId, nodeId }: NodeRef): NodeRef {
  return { flowId, nodeId }
}

function copyVariable(variable: FilmVariable): FilmVariable {
  const { id, name } = variable
  return variable.type === 'boolean'
    ? { id, name, type: 'boolean', initial: variable.initial }
    : { id, name, type: 'integer', initial: variable.initial }
}

function copyEffects(effects: FilmEffect[]): FilmEffect[] {
  return effects.map(({ variableId, operation, value }) => ({ variableId, operation, value }))
}

export function toFilmManifest(project: InteractiveProject): FilmManifestV1 {
  return {
    schemaVersion: 1,
    ...(project.entry && { entry: copyRef(project.entry) }),
    variables: project.variables.map(copyVariable),
    flows: project.flows.map(({ id, name, variables, nodes, edges }) => ({
      id,
      name,
      variables: variables.map(copyVariable),
      nodes: nodes.map(({ id, name, prompt, choiceStyle, ending, media, choiceWindow, effects }): FilmNode => ({
        id,
        name,
        ...(prompt !== undefined && { prompt }),
        ...(choiceStyle !== undefined && { choiceStyle }),
        ...(ending !== undefined && { ending }),
        ...(media && { media: { kind: media.kind, ...(media.assetId && { ref: media.assetId }) } }),
        ...(choiceWindow && { choiceWindow: { openAtMs: choiceWindow.openAtMs, closeAtMs: choiceWindow.closeAtMs } }),
        ...(effects && { effects: copyEffects(effects) }),
      })),
      edges: edges.map(({ id, from, to, kind, label, order, rule, effects }) => ({
        id,
        from: copyRef(from),
        to: copyRef(to),
        kind,
        label,
        order,
        ...(rule && {
          rule: {
            mode: rule.mode,
            checks: rule.checks.map(({ variableId, operator, value }) => ({ variableId, operator, value })),
          },
        }),
        ...(effects && { effects: copyEffects(effects) }),
      })),
    })),
  }
}

export type FilmPlaybackDraft = {
  manifest: FilmManifestV1
  blocksForNode(ref: NodeRef): readonly ScriptNode[]
}

export function captureFilmPlayback(
  project: InteractiveProject,
  blocksByScene: ReadonlyMap<SceneId, readonly ScriptNode[]>,
): FilmPlaybackDraft {
  const scenesByFlow = new Map(project.flows.map(({ id, nodes }) => [
    id, new Map(nodes.map(({ id, sceneId }) => [id, sceneId])),
  ]))
  const blocks = structuredClone(blocksByScene)
  return {
    manifest: toFilmManifest(project),
    blocksForNode({ flowId, nodeId }) {
      const scene = scenesByFlow.get(flowId)?.get(nodeId)
      return scene === undefined ? [] : blocks.get(scene) ?? []
    },
  }
}

export function findFilmNode(manifest: FilmManifestV1, ref: NodeRef | undefined): FilmNode | undefined {
  return ref && manifest.flows.find(({ id }) => id === ref.flowId)?.nodes.find(({ id }) => id === ref.nodeId)
}
