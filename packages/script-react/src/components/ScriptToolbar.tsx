import { useState } from 'react'
import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import { createLocationAndAssignToScene } from '@dreamloom/script-core'
import type { EntityDictionary, SceneId, WorkspaceSession } from '@dreamloom/script-core'
import { findCurrentScene } from '../extensions/script-commands.js'

/**
 * Semantic UI commands. Every button invokes a domain command or a semantic
 * editor command; no raw HTML/PM mutation happens here.
 */
export function ScriptToolbar({
  session,
  dictionary,
  editor,
}: {
  session: WorkspaceSession
  /** External entity store. When absent the entity-creating buttons are disabled. */
  dictionary?: EntityDictionary | undefined
  editor: Editor
}) {
  const [showLocationForm, setShowLocationForm] = useState(false)
  const [locationName, setLocationName] = useState('')

  const currentSceneId = useEditorState({
    editor,
    selector: ({ editor }) => findCurrentScene(editor)?.sceneId ?? null,
  })

  const handleCreateLocation = () => {
    if (!dictionary || !currentSceneId || !locationName.trim()) return
    createLocationAndAssignToScene(session, dictionary, {
      sceneId: currentSceneId as SceneId,
      name: locationName,
    })
    setLocationName('')
    setShowLocationForm(false)
  }

  return (
    <div className="dl-toolbar" data-testid="dl-toolbar">
      <button
        type="button"
        disabled={!dictionary}
        onClick={() => setShowLocationForm((value) => !value)}
      >
        新建地点
      </button>
      {showLocationForm && (
        <span className="dl-location-form">
          <label htmlFor="dl-location-name">地点名称</label>
          <input
            id="dl-location-name"
            aria-label="地点名称"
            value={locationName}
            onChange={(event) => setLocationName(event.target.value)}
          />
          <button type="button" onClick={handleCreateLocation}>
            创建并关联
          </button>
        </span>
      )}
      <button type="button" onClick={() => editor.commands.insertAction()}>
        插入动作
      </button>
      <button type="button" onClick={() => editor.commands.insertCharacterCue()}>
        插入台词
      </button>
      <button type="button" onClick={() => editor.commands.insertDialogue()}>
        插入对白
      </button>
      <button type="button" onClick={() => editor.commands.insertTransition()}>
        插入转场
      </button>
      <button type="button" onClick={() => editor.commands.insertSubtitle()}>
        插入字幕
      </button>
    </div>
  )
}
