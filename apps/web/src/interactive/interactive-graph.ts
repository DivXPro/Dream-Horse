import type { InteractiveFlow, InteractiveResultRef, SceneId, ScriptNode } from '@dreamloom/script-core'
import type { useInteractiveLabels } from './interactive-labels.js'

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
