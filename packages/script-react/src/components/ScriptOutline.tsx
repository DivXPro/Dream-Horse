import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import type {
  EpisodeProjection,
  ScriptFormat,
  WorkspaceSession,
} from '@dreamloom/script-core'
import { deriveSceneNumber, renderSceneHeading } from '../editor/format.js'
import type { SceneRef } from '../editor/format.js'
import { locateScene } from '../editor/locate-scene.js'
import { findCurrentScene } from '../extensions/script-commands.js'
import { useScriptFormatConfig } from '../hooks/useScriptFormatConfig.js'

/**
 * Renders scene headings from the episode projection; clicking a heading
 * pins the scene to the top of the editor's scroll container and flashes it
 * (see locate-scene.ts). The item under the caret is marked as current. The
 * projection is derived by `useScriptEditor` so the outline shares the
 * editor's dictionary.
 */
export function ScriptOutline({
  session,
  projection,
  editor,
  format,
}: {
  session: WorkspaceSession
  projection: EpisodeProjection
  editor: Editor
  format: ScriptFormat
}) {
  const config = useScriptFormatConfig(session)
  const currentSceneId = useEditorState({
    editor,
    selector: ({ editor }) => findCurrentScene(editor)?.sceneId ?? null,
  })
  let previous: SceneRef | null = null
  const numbers = new Map<string, number | null>()
  projection.scenes.forEach((scene, index) => {
    const ref: SceneRef = { intExt: scene.intExt, locationId: scene.locationId }
    numbers.set(scene.sceneId, deriveSceneNumber(previous, ref, index, config))
    previous = ref
  })

  return (
    <ul className="dl-outline" data-testid="dl-outline">
      {projection.scenes.map((scene) => {
        const current = scene.sceneId === currentSceneId
        return (
          <li key={scene.sceneId}>
            <button
              type="button"
              className={current ? 'dl-outline-current' : undefined}
              aria-current={current ? 'true' : undefined}
              onClick={() => locateScene(editor, scene.sceneId)}
            >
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
        )
      })}
    </ul>
  )
}
