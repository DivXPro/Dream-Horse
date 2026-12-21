import { isInteractiveSceneNode } from '@dreamloom/script-core'
import type {
  InteractiveAction, InteractiveChallenge, InteractiveFollowUp, InteractiveProject, SceneId, ScriptNode,
} from '@dreamloom/script-core'
import type {
  FilmAction, FilmChallenge, FilmEffect, FilmFlow, FilmFollowUp, FilmManifest, FilmManifestV1, FilmManifestV2,
  FilmNode, FilmPluginRef, FilmRule, FilmVariable, NodeRef,
} from '@dreamloom/wrangler'
import { interactiveVideoAssetRef } from './interactive-video-source.js'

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

function copyRule({ mode, checks }: FilmRule): FilmRule {
  return { mode, checks: checks.map(({ variableId, operator, value }) => ({ variableId, operator, value })) }
}

function copyPluginRef({ id, version, config, slotBindings, pathBindings }: FilmPluginRef): FilmPluginRef {
  return {
    id, version, config: structuredClone(config),
    ...(slotBindings !== undefined && { slotBindings: { ...slotBindings } }),
    ...(pathBindings !== undefined && { pathBindings: structuredClone(pathBindings) }),
  }
}

function copyFollowUp({ introAudioRef, prompt, timeoutMs, defaultOptionId, options }: InteractiveFollowUp): FilmFollowUp {
  return {
    ...(introAudioRef !== undefined && { introAudioRef }),
    ...(prompt !== undefined && { prompt }),
    ...(timeoutMs !== undefined && { timeoutMs }),
    ...(defaultOptionId !== undefined && { defaultOptionId }),
    options: options.map(({ id, label, audioRef, effects, resultEdgeId }) => ({
      id, label,
      ...(audioRef !== undefined && { audioRef }),
      ...(effects && { effects: copyEffects(effects) }),
      ...(resultEdgeId !== undefined && { resultEdgeId }),
    })),
  }
}

function copyAction(action: InteractiveAction): FilmAction {
  return {
    id: action.id,
    label: action.label,
    openAtMs: action.openAtMs,
    ...(action.closeAtMs !== undefined && { closeAtMs: action.closeAtMs }),
    ...(action.rule && { rule: copyRule(action.rule) }),
    effects: copyEffects(action.effects),
  }
}

function copyChallenge(challenge: InteractiveChallenge): FilmChallenge {
  const { id, label, openAtMs, closeAtMs, timeoutMs } = challenge
  const timing = {
    id, label, openAtMs,
    ...(closeAtMs !== undefined && { closeAtMs }),
    ...(timeoutMs !== undefined && { timeoutMs }),
  }
  if (challenge.kind === 'draw') {
    const { outcomes, pity, allowIncomplete, incompleteResultEdgeId, fixedOutcomeId } = challenge
    return {
      ...timing,
      kind: 'draw',
      outcomes: outcomes.map(({ id, label, weight, imageRef, effects, resultEdgeId }) => ({
        id, label, weight,
        ...(imageRef !== undefined && { imageRef }),
        ...(effects && { effects: copyEffects(effects) }),
        ...(resultEdgeId !== undefined && { resultEdgeId }),
      })),
      ...(pity && { pity: { ...pity } }),
      ...(allowIncomplete !== undefined && { allowIncomplete }),
      ...(incompleteResultEdgeId !== undefined && { incompleteResultEdgeId }),
      ...(fixedOutcomeId !== undefined && { fixedOutcomeId }),
    }
  }
  const {
    digits, maxAttempts, answerHash, successEffects, failureEffects, lockedEffects, successResultEdgeId, lockedResultEdgeId,
  } = challenge
  return {
    ...timing,
    kind: 'unlock',
    digits, maxAttempts, answerHash,
    successEffects: copyEffects(successEffects),
    ...(failureEffects && { failureEffects: copyEffects(failureEffects) }),
    ...(lockedEffects && { lockedEffects: copyEffects(lockedEffects) }),
    ...(successResultEdgeId !== undefined && { successResultEdgeId }),
    ...(lockedResultEdgeId !== undefined && { lockedResultEdgeId }),
  }
}

function challengeRequiresV2(challenge: FilmChallenge | undefined): boolean {
  if (!challenge) return false
  if (challenge.kind === 'draw') return challenge.allowIncomplete !== undefined
    || challenge.incompleteResultEdgeId !== undefined || challenge.fixedOutcomeId !== undefined
    || challenge.outcomes.some(({ resultEdgeId, imageRef }) => resultEdgeId !== undefined || imageRef !== undefined)
  return challenge.successResultEdgeId !== undefined || challenge.lockedResultEdgeId !== undefined
    || challenge.lockedEffects !== undefined
}

function supportsFilmManifestV1(flows: FilmManifestV2['flows']): flows is FilmManifestV1['flows'] {
  return flows.every(({ nodes, edges }) =>
    nodes.every(({ challenge, interactionPlugin }) =>
      interactionPlugin?.slotBindings === undefined && !challengeRequiresV2(challenge))
    && edges.every(({ kind, onAcceptEffects, followUp }) =>
      kind !== 'result' && onAcceptEffects === undefined
      && (!followUp || (followUp.timeoutMs !== undefined && followUp.defaultOptionId !== undefined
        && !followUp.options.some(({ resultEdgeId }) => resultEdgeId !== undefined)))))
}

function supportsFilmManifestV2(flows: FilmFlow[]): flows is FilmManifestV2['flows'] {
  return flows.every(({ nodes }) => nodes.every(({ interactionPlugin, interactionTemplate, interactionPlacement }) =>
    interactionPlacement === undefined &&
    interactionPlugin?.pathBindings === undefined && interactionTemplate !== 'path-choice'))
}

export type SceneVideoResolver = (sceneId: SceneId) => string | undefined

export function toFilmManifest(
  project: InteractiveProject,
  resolveSceneVideo?: SceneVideoResolver,
): FilmManifest {
  const jumpsByFlow = new Map(project.flows.map(({ id, nodes }) => [
    id, new Map(nodes.flatMap(({ id, jumpTarget }) => jumpTarget ? [[id, jumpTarget] as const] : [])),
  ]))
  const projectFields = {
    ...(project.entry && { entry: copyRef(project.entry) }),
    variables: project.variables.map(copyVariable),
  }
  const flows: FilmFlow[] = project.flows.map(({ id: flowId, name, variables, nodes, edges }) => {
    const sceneNodes = nodes.filter(isInteractiveSceneNode)
    const screenplayNodes = new Set(sceneNodes.filter(({ media }) => !media).map(({ id }) => id))
    const choiceSources = new Set(edges.filter(({ from, kind }) => from.flowId === flowId && kind === 'choice')
      .map(({ from }) => from.nodeId))
    return {
      id: flowId,
      name,
      variables: variables.map(copyVariable),
      nodes: sceneNodes.map(({
        id, name, sceneId, prompt, choiceStyle, ending, media, choiceWindow, action, challenge,
        interactionTemplate, interactionPlugin, interactionPlacement, effects,
      }): FilmNode => {
        const assetRef = interactiveVideoAssetRef(media, () => resolveSceneVideo?.(sceneId))
        // A standard choice only needs a timed window when there are options to present.
        const inactiveStandardChoice = interactionTemplate === 'choice' && !interactionPlugin && !challenge && !action
          && (ending !== undefined || !choiceWindow || !choiceSources.has(id))
        return {
          id,
          name,
          ...(prompt !== undefined && { prompt }),
          ...(choiceStyle !== undefined && { choiceStyle }),
          ...(ending !== undefined && { ending }),
          ...(interactionPlacement && { interactionPlacement: { ...interactionPlacement } }),
          ...(media && {
            media: { kind: media.kind, ...(assetRef && { ref: assetRef }) },
            ...(choiceWindow && !inactiveStandardChoice && { choiceWindow: { openAtMs: choiceWindow.openAtMs, closeAtMs: choiceWindow.closeAtMs } }),
            ...(action && { action: copyAction(action) }),
            ...(challenge && { challenge: copyChallenge(challenge) }),
            ...(interactionTemplate && !inactiveStandardChoice && { interactionTemplate }),
            ...(interactionPlugin && { interactionPlugin: copyPluginRef(interactionPlugin) }),
          }),
          ...(effects && { effects: copyEffects(effects) }),
        }
      }),
      edges: edges.flatMap(({ id, from, to, kind, label, order, rule, effects, onAcceptEffects, followUp }) => {
        const screenplay = from.flowId === flowId && screenplayNodes.has(from.nodeId)
        if (screenplay && kind === 'result') return []
        return [{
          id,
          from: copyRef(from),
          to: copyRef(jumpsByFlow.get(to.flowId)?.get(to.nodeId) ?? to),
          kind,
          label,
          order,
          ...(rule && { rule: copyRule(rule) }),
          ...(effects && { effects: copyEffects(effects) }),
          ...(onAcceptEffects && { onAcceptEffects: copyEffects(onAcceptEffects) }),
          ...(followUp && !screenplay && { followUp: copyFollowUp(followUp) }),
        }]
      }),
    }
  })
  if (project.aspectRatio) return { schemaVersion: 3, ...projectFields, aspectRatio: project.aspectRatio, flows }
  if (!supportsFilmManifestV2(flows)) return { schemaVersion: 3, ...projectFields, flows }
  return supportsFilmManifestV1(flows)
    ? { schemaVersion: 1, ...projectFields, flows }
    : { schemaVersion: 2, ...projectFields, flows }
}

export type FilmPlaybackDraft = {
  manifest: FilmManifest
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

export function findFilmNode(manifest: FilmManifest, ref: NodeRef | undefined): FilmNode | undefined {
  return ref && manifest.flows.find(({ id }) => id === ref.flowId)?.nodes.find(({ id }) => id === ref.nodeId)
}
