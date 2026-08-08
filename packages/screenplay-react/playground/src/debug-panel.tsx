import { useEffect, useState } from 'react'
import { useEntityDictionary } from '@dreamloom/screenplay-react'
import { createMemoryEntityDictionary } from '@dreamloom/screenplay-core'
import type {
  EntityDictionary,
  EpisodeId,
  EpisodeProjection,
  WorkspaceSession,
  WriteLease,
} from '@dreamloom/screenplay-core'

export type DebugPanelProps = {
  session: WorkspaceSession
  episodeId: EpisodeId
  pending?: number
  lease?: WriteLease | null
  onReset?: () => void
  dictionary?: EntityDictionary
}

// Shared fallback so the hook is always called unconditionally even when no
// dictionary is wired up; the stats block below is gated on the prop.
const NOOP_DICTIONARY: EntityDictionary = createMemoryEntityDictionary()

/**
 * Playground-only diagnostics. Kept behind `import.meta.env.DEV` by the
 * scenario runner; production `apps/web` never imports this panel.
 */
export function DebugPanel(props: DebugPanelProps) {
  const { session, episodeId, pending, lease, onReset, dictionary } = props
  const [tick, setTick] = useState(0)
  useEffect(() => session.subscribe(() => setTick((value) => value + 1)), [session])
  const liveDictionary = useEntityDictionary(dictionary ?? NOOP_DICTIONARY)

  const projection: EpisodeProjection | null =
    dictionary && session.getEpisodeIds().includes(episodeId)
      ? session.getEpisodeProjection(liveDictionary, episodeId)
      : null

  return (
    <aside className="debug-panel" data-testid="debug-panel">
      <h3>调试信息</h3>
      <div>workspace: {session.workspaceId}</div>
      <div>
        frontier: <code data-testid="workspace-frontier">{JSON.stringify(session.getFrontier())}</code>
      </div>
      {dictionary && (
        <div>
          实体字典: {liveDictionary.getCharacters().length} 角色 /{' '}
          {liveDictionary.getLocations().length} 地点 / {liveDictionary.getProps().length} 道具
        </div>
      )}
      <div>
        未持久化更新数: <code data-testid="pending-update-count">{pending ?? 0}</code>
      </div>
      <div>
        projection: <code data-testid="projection-json">{projection ? JSON.stringify(projection) : '{}'}</code>
      </div>
      <div>
        lease: <code data-testid="lease-json">{lease ? JSON.stringify(lease) : 'null'}</code>
      </div>
      {onReset && (
        <button type="button" data-testid="reset-workspace" onClick={onReset}>
          重置数据
        </button>
      )}
    </aside>
  )
}
