import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import type {
  DramaPrimaryLanguage,
  EpisodeProjection,
  SceneId,
  SceneProjection,
  ScriptFormat,
  DramaSession,
} from '@dreamloom/script-core'
import { deriveSceneNumber, parseHeadingFields } from '../editor/format.js'
import type { SceneRef } from '../editor/format.js'
import { intExtLabel, timeOfDayLabel } from '../extensions/heading-editor/constants.js'
import { tEditor, useScriptLanguage } from '../i18n/index.js'
import { locateScene } from '../editor/locate-scene.js'
import { findCurrentScene } from '../extensions/script-commands.js'
import { useScriptFormatConfig } from '../hooks/useScriptFormatConfig.js'
import { HoverScrollText } from './HoverScrollText.js'
import { HookSidebar } from './HookSidebar.js'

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
}: {
  session: DramaSession
  projection: EpisodeProjection
  editor: Editor | null
  /** 保留给调用方对称传参;大纲是导航列表,固定亚洲格式渲染,不随它切换。 */
  format: ScriptFormat
  selectedSceneId?: SceneId | null
  onSelectScene?: (sceneId: SceneId) => void
}) {
  const config = useScriptFormatConfig(session)
  if (selectedSceneId !== undefined || !editor) {
    return (
      <OutlineSceneList
        projection={projection}
        config={config}
        primaryLanguage={session.primaryLanguage}
        currentSceneId={selectedSceneId ?? null}
        {...(onSelectScene ? { onSelect: onSelectScene } : {})}
      />
    )
  }
  return (
    <CaretOutline
      editor={editor}
      projection={projection}
      config={config}
      primaryLanguage={session.primaryLanguage}
    />
  )
}

/** Editor-backed outline: current item follows the caret, clicks locate. */
function CaretOutline({
  editor,
  projection,
  config,
  primaryLanguage,
}: {
  editor: Editor
  projection: EpisodeProjection
  config: ReturnType<typeof useScriptFormatConfig>
  primaryLanguage: DramaPrimaryLanguage | undefined
}) {
  const currentSceneId = useEditorState({
    editor,
    selector: ({ editor }) => findCurrentScene(editor)?.sceneId ?? null,
  })
  return (
    <OutlineSceneList
      projection={projection}
      config={config}
      primaryLanguage={primaryLanguage}
      currentSceneId={currentSceneId}
      onSelect={(sceneId) => locateScene(editor, sceneId)}
    />
  )
}

function OutlineSceneList({
  projection,
  config,
  primaryLanguage,
  currentSceneId,
  onSelect,
}: {
  projection: EpisodeProjection
  config: ReturnType<typeof useScriptFormatConfig>
  primaryLanguage: DramaPrimaryLanguage | undefined
  currentSceneId: SceneId | null
  onSelect?: (sceneId: SceneId) => void
}) {
  useScriptLanguage()
  let previous: SceneRef | null = null
  const numbers = new Map<string, number | null>()
  projection.scenes.forEach((scene, index) => {
    const ref: SceneRef = { intExt: scene.intExt, setId: scene.setId }
    numbers.set(scene.sceneId, deriveSceneNumber(previous, ref, index, config))
    previous = ref
  })

  return (
    <HookSidebar activeIndex={projection.scenes.findIndex((scene) => scene.sceneId === currentSceneId)}>
      <ul className="dl-outline" data-testid="dl-outline">
        {projection.scenes.map((scene) => {
          const current = scene.sceneId === currentSceneId
          const number = numbers.get(scene.sceneId) ?? null
          return (
            <li key={scene.sceneId}>
              <div className="dl-outline-row">
                <button
                  type="button"
                  className={`dl-outline-main${current ? ' dl-outline-current' : ''}`}
                  data-hook-sidebar-item=""
                  aria-current={current ? 'true' : undefined}
                  onClick={onSelect ? () => onSelect(scene.sceneId) : undefined}
                >
                  <HoverScrollText>
                    {number !== null && (
                      <>
                        <span className="dl-outline-num">{number}.</span>{' '}
                      </>
                    )}
                    <OutlineHeading scene={scene} omittedText={config.omittedText} primaryLanguage={primaryLanguage} />
                  </HoverScrollText>
                  {scene.choiceGroupCount ? (
                    <span className="dl-outline-choice-count">
                      {tEditor('interaction.choiceCount')(scene.choiceGroupCount)}
                    </span>
                  ) : null}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </HookSidebar>
  )
}

/**
 * 大纲行的场标题:固定亚洲格式「布景 日夜 内/外」,不随编辑器格式切换
 * (format prop 保留给编辑器正文,大纲是导航列表,统一版式更易扫读);
 * 日夜与场内外用 .dl-outline-meta 浅色呈现。解析不出字段时回退原文。
 */
function OutlineHeading({
  scene,
  omittedText,
  primaryLanguage,
}: {
  scene: SceneProjection
  omittedText: string
  primaryLanguage: DramaPrimaryLanguage | undefined
}) {
  if (scene.omitted) return <>{omittedText}</>
  const fields = parseHeadingFields(scene.headingText)
  if (!fields) return <>{scene.headingText}</>
  return (
    <>
      {fields.set}{' '}
      <span className="dl-outline-meta">
        {timeOfDayLabel(fields.timeOfDay, primaryLanguage)} {intExtLabel(scene.intExt, primaryLanguage)}
      </span>
    </>
  )
}
