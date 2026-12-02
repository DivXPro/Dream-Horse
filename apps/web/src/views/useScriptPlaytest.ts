import { useEffect, useState } from 'react'
import { compileScreenplay, playScreenplay } from '@dreamloom/script-core'
import type {
  BlockId,
  DramaSession,
  EpisodeId,
  ScreenplayChoice,
  ScreenplayCompilation,
  ScreenplayPlayback,
  ScreenplaySelection,
} from '@dreamloom/script-core'

type PlaytestState = {
  session: DramaSession
  compilation: ScreenplayCompilation
  playback: ScreenplayPlayback | null
  selections: readonly ScreenplaySelection[]
  pending: boolean
  currentSources: ReadonlyMap<EpisodeId, ReadonlyMap<BlockId, boolean>> | null
}

const REPLAY_DELAY_MS = 500

export function useScriptPlaytest(session: DramaSession, started: boolean) {
  const [state, setState] = useState<PlaytestState | null>(null)

  useEffect(() => {
    if (!started) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let publishedSnapshot = ''
    const readEpisodes = () => session.getEpisodeIds().map((episodeId) => ({
      episodeId,
      blocks: session.getEpisodeBlocks(episodeId),
    }))
    const refresh = () => {
      timer = undefined
      const episodes = readEpisodes()
      publishedSnapshot = JSON.stringify(episodes)
      const compilation = compileScreenplay(episodes)
      const hasUnreliableSource = !compilation.ok || compilation.issues.some(({ code }) => code === 'duplicateBlockId')
      const currentSources = hasUnreliableSource
        ? new Map(episodes.map(({ episodeId, blocks }) => {
          const unique = new Map<BlockId, boolean>()
          for (const { blockId } of blocks) unique.set(blockId, !unique.has(blockId))
          return [episodeId, unique] as const
        }))
        : null
      setState((previous) => {
        const current = previous?.session === session ? previous : null
        const selections = current?.selections ?? []
        return {
          session,
          compilation,
          selections,
          pending: false,
          currentSources,
          playback: compilation.ok
            ? playScreenplay(compilation.program, selections)
            : current?.playback ?? null,
        }
      })
    }
    const unsubscribe = session.subscribe(() => {
      if (timer === undefined) {
        if (JSON.stringify(readEpisodes()) === publishedSnapshot) return
        setState((current) => current?.session === session ? { ...current, pending: true } : current)
      }
      clearTimeout(timer)
      timer = setTimeout(refresh, REPLAY_DELAY_MS)
    })
    refresh()
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [session, started])

  function advance(
    select: (playback: ScreenplayPlayback, selections: readonly ScreenplaySelection[]) => readonly ScreenplaySelection[],
  ) {
    setState((current) => {
      if (current?.session !== session || current.pending || !current.compilation.ok || !current.playback) return current
      const selections = select(current.playback, current.selections)
      if (selections === current.selections) return current
      return {
        ...current,
        selections,
        playback: playScreenplay(current.compilation.program, selections),
      }
    })
  }

  return {
    state: state?.session === session ? state : null,
    choose(choice: ScreenplayChoice) {
      advance(({ consumed, stop }, selections) => {
        if (stop.kind !== 'choice' || !stop.choices.includes(choice)) return selections
        return [...selections.slice(0, consumed), {
          groupId: stop.source.blockId,
          choiceId: choice.source.blockId,
          visit: stop.visit,
        }]
      })
    },
    back() {
      advance(({ consumed }, selections) => consumed > 0 ? selections.slice(0, consumed - 1) : selections)
    },
    restart() {
      advance(() => [])
    },
  }
}
