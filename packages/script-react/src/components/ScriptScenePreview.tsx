import { createMemoryEntityDictionary } from '@dreamloom/script-core'
import type { SceneId } from '@dreamloom/script-core'
import type { ScriptEditorProps } from './ScriptEditor.js'
import { renderEpisodeText } from '../editor/format.js'
import { useEntityDictionary } from '../hooks/useEntityDictionary.js'
import { useScriptFormatConfig } from '../hooks/useScriptFormatConfig.js'

const EMPTY_DICTIONARY = createMemoryEntityDictionary()

export type ScriptScenePreviewProps = Pick<
  ScriptEditorProps, 'session' | 'episodeId' | 'format' | 'entityDictionary'
> & { sceneId: SceneId }

/** Live screenplay text for a scene card or a preview trigger. */
export function ScriptScenePreview({
  session,
  episodeId,
  sceneId,
  format,
  entityDictionary,
}: ScriptScenePreviewProps) {
  const config = useScriptFormatConfig(session)
  const dictionary = useEntityDictionary(entityDictionary ?? EMPTY_DICTIONARY)
  const blocks = session.getEpisodeBlocks(episodeId)
  const start = blocks.findIndex((block) => block.type === 'sceneHeading' && block.sceneId === sceneId)
  if (start < 0) return null
  const end = blocks.findIndex((block, index) => index > start && block.type === 'sceneHeading')
  const text = renderEpisodeText(
    { episodeId, title: '', blocks: blocks.slice(start, end < 0 ? undefined : end) },
    format,
    { ...config, showSceneNumbers: false },
    dictionary,
  )
  return <span className="dl-script-scene-preview">{text}</span>
}
