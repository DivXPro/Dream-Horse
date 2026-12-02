import { createContext, useCallback, useEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { EpisodeId, ScriptBlockLocation } from '@dreamloom/script-core'
import { locateBlock } from './locate-scene.js'

export const InteractiveNavigationContext = createContext<{
  episodeId: EpisodeId
  editable: boolean
  canNavigateAcrossEpisodes: boolean
  follow: (destination: ScriptBlockLocation, source: ScriptBlockLocation) => void
  back?: (() => void) | undefined
  viewInPlaytest?: ((source: ScriptBlockLocation) => void) | undefined
} | null>(null)

export function useInteractiveNavigation(
  editor: Editor,
  episodeId: EpisodeId,
  onNavigateEpisode: ((episodeId: EpisodeId) => void) | undefined,
) {
  const [destination, setDestination] = useState<ScriptBlockLocation | null>(null)
  const [returnTo, setReturnTo] = useState<ScriptBlockLocation | null>(null)

  useEffect(() => {
    if (!destination || destination.episodeId !== episodeId) return
    let frame: number
    const scheduleLocate = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (locateBlock(editor, destination.blockId)) {
          setDestination((current) => current === destination ? null : current)
        }
      })
    }
    scheduleLocate()
    editor.on('update', scheduleLocate)
    return () => {
      cancelAnimationFrame(frame)
      editor.off('update', scheduleLocate)
    }
  }, [destination, editor, episodeId])

  const locate = useCallback((location: ScriptBlockLocation) => {
    if (location.episodeId !== episodeId && !onNavigateEpisode) return
    if (location.episodeId === episodeId && locateBlock(editor, location.blockId)) {
      setDestination(null)
      return
    }
    setDestination(location)
    if (location.episodeId !== episodeId) onNavigateEpisode?.(location.episodeId)
  }, [editor, episodeId, onNavigateEpisode])

  return {
    locate,
    follow: (location: ScriptBlockLocation, source: ScriptBlockLocation) => {
      setReturnTo(source)
      locate(location)
    },
    back: returnTo ? () => {
      setReturnTo(null)
      locate(returnTo)
    } : undefined,
  }
}
