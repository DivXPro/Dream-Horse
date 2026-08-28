import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import type {
  EpisodeProjection,
  SceneId,
  ScriptFormat,
  WorkspaceSession,
} from '@dreamloom/script-core'
import { deriveSceneNumber, renderSceneHeading } from '../editor/format.js'
import type { SceneRef } from '../editor/format.js'
import { locateScene } from '../editor/locate-scene.js'
import { findCurrentScene } from '../extensions/script-commands.js'
import { useScriptFormatConfig } from '../hooks/useScriptFormatConfig.js'

/**
 * Renders scene headings from the episode projection. In the script editor the
 * item under the caret is marked as current and clicking a heading pins the
 * scene to the top of the editor's scroll container (see locate-scene.ts).
 * Callers outside the editor (the storyboard views) pass `selectedSceneId` /
 * `onSelectScene` to override both: the selection then mirrors the canvas's
 * open scene and clicking navigates instead of scrolling. The projection is
 * derived by `useScriptEditor` so the outline shares the editor's dictionary.
 */
export function ScriptOutline({
  session,
  projection,
  editor,
  format,
  selectedSceneId,
  onSelectScene,
}: {
  session: WorkspaceSession
  projection: EpisodeProjection
  editor: Editor | null
  format: ScriptFormat
  selectedSceneId?: SceneId | null
  onSelectScene?: (sceneId: SceneId) => void
}) {
  const config = useScriptFormatConfig(session)
  if (selectedSceneId !== undefined || !editor) {
    return (
      <OutlineSceneList
        projection={projection}
        format={format}
        config={config}
        currentSceneId={selectedSceneId ?? null}
        {...(onSelectScene ? { onSelect: onSelectScene } : {})}
      />
    )
  }
  return <CaretOutline editor={editor} projection={projection} format={format} config={config} />
}

/** Editor-backed outline: current item follows the caret, clicks locate. */
function CaretOutline({
  editor,
  projection,
  format,
  config,
}: {
  editor: Editor
  projection: EpisodeProjection
  format: ScriptFormat
  config: ReturnType<typeof useScriptFormatConfig>
}) {
  const currentSceneId = useEditorState({
    editor,
    selector: ({ editor }) => findCurrentScene(editor)?.sceneId ?? null,
  })
  return (
    <OutlineSceneList
      projection={projection}
      format={format}
      config={config}
      currentSceneId={currentSceneId}
      onSelect={(sceneId) => locateScene(editor, sceneId)}
    />
  )
}

function OutlineSceneList({
  projection,
  format,
  config,
  currentSceneId,
  onSelect,
}: {
  projection: EpisodeProjection
  format: ScriptFormat
  config: ReturnType<typeof useScriptFormatConfig>
  currentSceneId: SceneId | null
  onSelect?: (sceneId: SceneId) => void
}) {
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
              onClick={onSelect ? () => onSelect(scene.sceneId) : undefined}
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
