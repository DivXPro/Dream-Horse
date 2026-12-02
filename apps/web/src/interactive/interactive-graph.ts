import type { SceneId, ScriptNode } from '@dreamloom/script-core'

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
