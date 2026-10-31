import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import type {
  EpisodeProjection,
  SceneId,
  SceneProjection,
  ScriptFormat,
  WorkspaceSession,
} from '@dreamloom/script-core'
import { deriveSceneNumber, parseHeadingFields, shortIntExt } from '../editor/format.js'
import type { SceneRef } from '../editor/format.js'
import { locateScene } from '../editor/locate-scene.js'
import { findCurrentScene } from '../extensions/script-commands.js'
import { useScriptFormatConfig } from '../hooks/useScriptFormatConfig.js'
import { HoverScrollText } from './HoverScrollText.js'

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
  selectedSceneId,
  onSelectScene,
  onDeleteScene,
}: {
  session: WorkspaceSession
  projection: EpisodeProjection
  editor: Editor | null
  /** 保留给调用方对称传参;大纲是导航列表,固定亚洲格式渲染,不随它切换。 */
  format: ScriptFormat
  selectedSceneId?: SceneId | null
  onSelectScene?: (sceneId: SceneId) => void
  onDeleteScene?: (sceneId: SceneId) => void
}) {
  const config = useScriptFormatConfig(session)
  if (selectedSceneId !== undefined || !editor) {
    return (
      <OutlineSceneList
        projection={projection}
        config={config}
        currentSceneId={selectedSceneId ?? null}
        {...(onSelectScene ? { onSelect: onSelectScene } : {})}
        {...(onDeleteScene ? { onDelete: onDeleteScene } : {})}
      />
    )
  }
  return (
    <CaretOutline
      editor={editor}
      projection={projection}
      config={config}
      {...(onDeleteScene ? { onDelete: onDeleteScene } : {})}
    />
  )
}

/** Editor-backed outline: current item follows the caret, clicks locate. */
function CaretOutline({
  editor,
  projection,
  config,
  onDelete,
}: {
  editor: Editor
  projection: EpisodeProjection
  config: ReturnType<typeof useScriptFormatConfig>
  onDelete?: (sceneId: SceneId) => void
}) {
  const currentSceneId = useEditorState({
    editor,
    selector: ({ editor }) => findCurrentScene(editor)?.sceneId ?? null,
  })
  return (
    <OutlineSceneList
      projection={projection}
      config={config}
      currentSceneId={currentSceneId}
      onSelect={(sceneId) => locateScene(editor, sceneId)}
      {...(onDelete ? { onDelete } : {})}
    />
  )
}

function OutlineSceneList({
  projection,
  config,
  currentSceneId,
  onSelect,
  onDelete,
}: {
  projection: EpisodeProjection
  config: ReturnType<typeof useScriptFormatConfig>
  currentSceneId: SceneId | null
  onSelect?: (sceneId: SceneId) => void
  onDelete?: (sceneId: SceneId) => void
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
        const number = numbers.get(scene.sceneId) ?? null
        const label = sceneLabel(scene, config.omittedText)
        return (
          <li key={scene.sceneId}>
            <div className="dl-outline-row">
              <button
                type="button"
                className={`dl-outline-main${current ? ' dl-outline-current' : ''}`}
                aria-current={current ? 'true' : undefined}
                onClick={onSelect ? () => onSelect(scene.sceneId) : undefined}
              >
                <HoverScrollText>
                  {number !== null && (
                    <>
                      <span className="dl-outline-num">{number}.</span>{' '}
                    </>
                  )}
                  <OutlineHeading scene={scene} omittedText={config.omittedText} />
                </HoverScrollText>
              </button>
              {onDelete && (
                <button
                  type="button"
                  className="dl-outline-delete"
                  aria-label={`删除场次「${label}」`}
                  title="删除场次(有分镜时会先确认)"
                  disabled={projection.scenes.length <= 1}
                  onClick={() => onDelete(scene.sceneId)}
                >
                  删除
                </button>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** Human label used by the delete affordance (Asian outline order). */
function sceneLabel(scene: SceneProjection, omittedText: string): string {
  if (scene.status === 'omitted') return scene.headingText.trim() || omittedText
  const fields = parseHeadingFields(scene.headingText)
  if (!fields) return scene.headingText.trim() || omittedText
  return `${fields.location} ${fields.timeOfDay} ${shortIntExt(scene.intExt)}`
}

/**
 * 大纲行的场标题:固定亚洲格式「地点 日夜 内/外」,不随编辑器格式切换
 * (format prop 保留给编辑器正文,大纲是导航列表,统一版式更易扫读);
 * 日夜与场内外用 .dl-outline-meta 浅色呈现。解析不出字段时回退原文。
 */
function OutlineHeading({
  scene,
  omittedText,
}: {
  scene: SceneProjection
  omittedText: string
}) {
  if (scene.status === 'omitted') return <>{omittedText}</>
  const fields = parseHeadingFields(scene.headingText)
  if (!fields) return <>{scene.headingText}</>
  return (
    <>
      {fields.location}{' '}
      <span className="dl-outline-meta">
        {fields.timeOfDay} {shortIntExt(scene.intExt)}
      </span>
    </>
  )
}
