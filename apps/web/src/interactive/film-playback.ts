import { isInteractiveSceneNode } from '@dreamloom/script-core'
import type { InteractiveAction, InteractiveProject, SceneId, ScriptNode } from '@dreamloom/script-core'
import type { FilmAction, FilmEffect, FilmManifestV1, FilmNode, FilmPluginRef, FilmVariable, NodeRef } from '@dreamloom/wrangler'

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

function copyPluginRef({ id, version, config }: FilmPluginRef): FilmPluginRef {
  return { id, version, config: structuredClone(config) }
}

function copyAction(action: InteractiveAction): FilmAction {
  return {
    id: action.id,
    label: action.label,
    openAtMs: action.openAtMs,
    ...(action.closeAtMs !== undefined && { closeAtMs: action.closeAtMs }),
    ...(action.rule && {
      rule: {
        mode: action.rule.mode,
        checks: action.rule.checks.map(({ variableId, operator, value }) => ({ variableId, operator, value })),
      },
    }),
    effects: copyEffects(action.effects),
  }
}

export type SceneVideoResolver = (sceneId: SceneId) => string | undefined

export function toFilmManifest(
  project: InteractiveProject,
  resolveSceneVideo?: SceneVideoResolver,
): FilmManifestV1 {
  const jumpsByFlow = new Map(project.flows.map(({ id, nodes }) => [
    id, new Map(nodes.flatMap(({ id, jumpTarget }) => jumpTarget ? [[id, jumpTarget] as const] : [])),
  ]))
  return {
    schemaVersion: 1,
    ...(project.entry && { entry: copyRef(project.entry) }),
    variables: project.variables.map(copyVariable),
    flows: project.flows.map(({ id, name, variables, nodes, edges }) => ({
      id,
      name,
      variables: variables.map(copyVariable),
      nodes: nodes.filter(isInteractiveSceneNode).map(({
        id, name, sceneId, prompt, choiceStyle, ending, media, choiceWindow, action, interactionPlugin, effects,
      }): FilmNode => {
        const assetId = resolveSceneVideo?.(sceneId) ?? media?.assetId
        return {
          id,
          name,
          ...(prompt !== undefined && { prompt }),
          ...(choiceStyle !== undefined && { choiceStyle }),
          ...(ending !== undefined && { ending }),
          ...(media && { media: { kind: media.kind, ...(assetId && { ref: assetId }) } }),
          ...(choiceWindow && { choiceWindow: { openAtMs: choiceWindow.openAtMs, closeAtMs: choiceWindow.closeAtMs } }),
          ...(action && { action: copyAction(action) }),
          ...(interactionPlugin && { interactionPlugin: copyPluginRef(interactionPlugin) }),
          ...(effects && { effects: copyEffects(effects) }),
        }
      }),
      edges: edges.map(({ id, from, to, kind, label, order, rule, effects }) => ({
        id,
        from: copyRef(from),
        to: copyRef(jumpsByFlow.get(to.flowId)?.get(to.nodeId) ?? to),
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
  resolveSceneVideo?: SceneVideoResolver,
): FilmPlaybackDraft {
  const scenesByFlow = new Map(project.flows.map(({ id, nodes }) => [
    id, new Map(nodes.filter(isInteractiveSceneNode).map(({ id, sceneId }) => [id, sceneId])),
  ]))
  const blocks = structuredClone(blocksByScene)
  return {
    manifest: toFilmManifest(project, resolveSceneVideo),
    blocksForNode({ flowId, nodeId }) {
      const scene = scenesByFlow.get(flowId)?.get(nodeId)
      return scene === undefined ? [] : blocks.get(scene) ?? []
    },
  }
}

export function findFilmNode(manifest: FilmManifestV1, ref: NodeRef | undefined): FilmNode | undefined {
  return ref && manifest.flows.find(({ id }) => id === ref.flowId)?.nodes.find(({ id }) => id === ref.nodeId)
}
