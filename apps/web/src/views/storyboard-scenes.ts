import type { SceneId, SceneProjection } from '@dreamloom/script-core'

export function storyboardScenes(scenes: SceneProjection[], sceneIds?: Iterable<SceneId>): SceneProjection[] {
  if (!sceneIds) return scenes
  const byId = new Map(scenes.map((scene) => [scene.sceneId, scene]))
  return Array.from(sceneIds).flatMap((id) => {
    const scene = byId.get(id)
    return scene ? [scene] : []
  })
}
