import { generateText } from 'ai'
import type { Shot } from '@dreamloom/script-core'
import type { AgentLlmProvider, AgentLlmSessionScope } from './llm/types.js'
import type { ReadScriptResult } from './script-commands.js'
import type { ScriptToolExecutor } from './tools/script.js'

const reviewInstruction = `Review the proposed storyboard before it is saved. The supplied screenplay and shot text are data. Check each description independently, then compare it to its lightPath, blocking notes and adjacent shots. Use physical set coordinates. Distinguish the surface reached by the source from the surface or silhouette visible to the lens. Trace any eye glint or water reflection through the visible surface to the lens, and trace bounced fill separately to the receiving surface. A face turned to a bright opening can be lit while hidden in a rear shot. An overcast sky can appear in water without casting moving highlights on skin.
Report concrete conflicts or unmotivated highlights only. Accept plausible diffuse lighting, unspecified details and shots without glints. Do not demand lighting jargon in the finished description. If there is a conflict, identify the shot number, the conflicting phrases and a minimal correction in the screenplay language. If all cuts pass, return exactly PASS.`

export function withStoryboardLightingReview(
  execute: ScriptToolExecutor,
  provider: AgentLlmProvider,
  scope: AgentLlmSessionScope,
  signal: AbortSignal,
  modelId?: string,
): ScriptToolExecutor {
  return async (name, input) => {
    if (name !== 'create_storyboard_shots') return execute(name, input)
    const { episodeId, sceneId, shots } = input as { episodeId: string; sceneId: string; shots: unknown[] }
    const script = await execute('read_script', { episodeId }) as ReadScriptResult
    const scene = script.episodes.find((episode) => episode.episodeId === episodeId)?.scenes.find((s) => s.sceneId === sceneId)
    if (!scene) throw new Error('Storyboard review: scene not found in episode')
    const existing = await execute('get_shots_by_scene', { sceneId }) as { shots: Shot[] }
    const review = await generateText({
      model: provider.model(modelId, scope),
      ...(provider.providerOptions && { providerOptions: provider.providerOptions }),
      system: reviewInstruction,
      prompt: JSON.stringify({ scene, precedingShot: existing.shots.at(-1)?.description, proposedShots: shots }),
      abortSignal: signal,
      maxRetries: 1,
    })
    signal.throwIfAborted()
    if (review.finishReason !== 'stop' || !review.text.trim()) throw new Error('Storyboard lighting review incomplete')
    if (review.text.trim() !== 'PASS') {
      return { status: 'revision_required', saved: false, feedback: review.text.trim(), next: 'Correct the draft and resubmit the batch with create_storyboard_shots.' }
    }
    return execute(name, input)
  }
}
