import type { Editor } from '@tiptap/core'
import type {
  EntityDictionary,
  EpisodeId,
  SceneId,
  ScreenplayFormat,
  WorkspaceSession,
} from '@dreamloom/screenplay-core'
import { deriveSceneNumber, renderSceneHeading } from '../editor/format.js'
import type { SceneRef } from '../editor/format.js'
import { useScriptFormatConfig } from '../hooks/useScriptFormatConfig.js'
import { useScriptProjection } from '../hooks/useScriptProjection.js'

/**
 * Renders scene headings from `getEpisodeProjection`; clicking a heading
 * scrolls the editor to the corresponding `sceneId` node.
 */
export function ScriptOutline({
  session,
  dictionary,
  episodeId,
  editor,
  format,
}: {
  session: WorkspaceSession
  dictionary: EntityDictionary
  episodeId: EpisodeId
  editor: Editor
  format: ScreenplayFormat
}) {
  const projection = useScriptProjection(session, dictionary, episodeId)
  const config = useScriptFormatConfig(session)
  let previous: SceneRef | null = null
  const numbers = new Map<string, number | null>()
  projection.scenes.forEach((scene, index) => {
    const ref: SceneRef = { intExt: scene.intExt, locationId: scene.locationId }
    numbers.set(scene.sceneId, deriveSceneNumber(previous, ref, index, config))
    previous = ref
  })

  const scrollToScene = (sceneId: SceneId) => {
    let from: number | undefined
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'sceneHeading' && node.attrs.sceneId === sceneId) {
        from = pos
        return false
      }
      return true
    })
    if (from !== undefined) {
      editor.commands.focus(from)
    }
  }

  return (
    <ul className="dl-outline" data-testid="dl-outline">
      {projection.scenes.map((scene) => (
        <li key={scene.sceneId}>
          <button type="button" onClick={() => scrollToScene(scene.sceneId)}>
            {renderSceneHeading(
              scene.headingText,
              {
                blockId: scene.headingBlockId,
                sceneId: scene.sceneId,
                intExt: scene.intExt,
                locationId: scene.locationId,
                timeOfDay: scene.timeOfDay,
                status: scene.status,
              },
              format,
              config,
              numbers.get(scene.sceneId) ?? null,
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}
