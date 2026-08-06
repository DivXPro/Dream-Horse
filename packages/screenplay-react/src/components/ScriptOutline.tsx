import type { Editor } from '@tiptap/core'
import type { EpisodeId, SceneId, ScreenplayFormat, WorkspaceSession } from '@dreamloom/screenplay-core'
import { renderSceneHeading } from '../editor/format.js'
import { useScriptProjection } from '../hooks/useScriptProjection.js'

/**
 * Renders scene headings from `getEpisodeProjection`; clicking a heading
 * scrolls the editor to the corresponding `sceneId` node.
 */
export function ScriptOutline({
  session,
  episodeId,
  editor,
  format,
}: {
  session: WorkspaceSession
  episodeId: EpisodeId
  editor: Editor
  format: ScreenplayFormat
}) {
  const projection = useScriptProjection(session, episodeId)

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
              {
                blockId: scene.headingBlockId,
                sceneId: scene.sceneId,
                intExt: scene.intExt,
                locationId: scene.locationId,
                timeOfDay: scene.timeOfDay,
              },
              format,
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}
