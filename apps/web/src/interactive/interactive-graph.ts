import { isInteractiveSceneNode } from '@dreamloom/script-core'
import type { InteractiveFlow, InteractiveNode, InteractiveResultRef, InteractiveTemplate, SceneId, ScriptNode } from '@dreamloom/script-core'
import type { useInteractiveLabels } from './interactive-labels.js'

export function nodeInteractionTemplate(node: InteractiveNode, hasFollowUp: boolean): InteractiveTemplate | undefined {
  if (!node.media || node.ending !== undefined) return undefined
  return node.interactionTemplate ?? node.challenge?.kind ?? (node.choiceWindow
    ? (node.interactionPlugin?.pathBindings ? 'path-choice' : hasFollowUp ? 'choice-with-follow-up' : 'choice')
    : node.action ? 'action' : undefined)
}

export function canvasInteractionsByNode(flow: InteractiveFlow): Map<string, InteractiveTemplate[]> {
  const choices = new Map<string, boolean>()
  for (const { from, kind, followUp } of flow.edges) {
    if (kind !== 'choice' || from.flowId !== flow.id) continue
    choices.set(from.nodeId, followUp !== undefined || choices.get(from.nodeId) === true)
  }

  const interactions = new Map<string, InteractiveTemplate[]>()
  for (const node of flow.nodes) {
    if (!isInteractiveSceneNode(node) || node.ending !== undefined) continue

    const followUp = choices.get(node.id)
    const template = nodeInteractionTemplate(node, followUp === true)
    if (template === 'unlock' || template === 'draw') {
      interactions.set(node.id, [template])
      continue
    }

    const badges: InteractiveTemplate[] = []
    if (template === 'path-choice' || template === 'choice-with-follow-up') badges.push(template)
    // New video nodes have a default choice template before they have any options.
    else if (followUp !== undefined || (template === 'choice' && node.interactionPlugin)) badges.push('choice')
    if (template === 'action' || (node.media && node.action)) badges.push('action')
    if (badges.length) interactions.set(node.id, badges)
  }
  return interactions
}

export function interactiveResultRoutes(flow: InteractiveFlow, labels: ReturnType<typeof useInteractiveLabels>) {
  const routes = new Map<string, { sourceId: string; label: string; result: InteractiveResultRef }>()
  for (const node of flow.nodes) {
    const challenge = node.challenge
    if (challenge?.kind === 'unlock') {
      if (challenge.successResultEdgeId) routes.set(challenge.successResultEdgeId, {
        sourceId: node.id, label: labels.unlockSuccess, result: { kind: 'unlock-success' },
      })
      if (challenge.lockedResultEdgeId) routes.set(challenge.lockedResultEdgeId, {
        sourceId: node.id, label: labels.unlockLocked, result: { kind: 'unlock-locked' },
      })
    } else if (challenge?.kind === 'draw') {
      if (challenge.allowIncomplete && challenge.incompleteResultEdgeId) routes.set(challenge.incompleteResultEdgeId, {
        sourceId: node.id, label: labels.drawIncomplete, result: { kind: 'draw-incomplete' },
      })
      for (const outcome of challenge.outcomes) {
        if (outcome.resultEdgeId) routes.set(outcome.resultEdgeId, {
          sourceId: node.id, label: outcome.label, result: { kind: 'draw', outcomeId: outcome.id },
        })
      }
    }
  }
  for (const edge of flow.edges) {
    for (const option of edge.followUp?.options ?? []) {
      if (option.resultEdgeId) routes.set(option.resultEdgeId, {
        sourceId: edge.from.nodeId, label: option.label, result: { kind: 'response', edgeId: edge.id, optionId: option.id },
      })
    }
  }
  return routes
}

/** Project the document once so every graph node reads its own fixed scene slice. */
export function sceneBlocksById(blocks: ScriptNode[]): Map<SceneId, ScriptNode[]> {
  const scenes = new Map<SceneId, ScriptNode[]>()
  let current: ScriptNode[] | undefined

  for (const block of blocks) {
    if (block.type === 'sceneHeading') {
      current = [block]
      scenes.set(block.sceneId, current)
      continue
    }
    current?.push(block)
  }

  return scenes
}
