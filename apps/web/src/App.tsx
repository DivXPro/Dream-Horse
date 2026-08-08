import { useCallback, useEffect, useRef, useState } from 'react'
import { ScriptEditor } from '@dreamloom/screenplay-react'
import type { ScreenplayFormat, WorkspaceSession } from '@dreamloom/screenplay-core'
import {
  attachPersistence,
  createMemoryEntityDictionary,
  createWorkspaceSession,
  openWorkspaceStore,
  restoreWorkspace,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/screenplay-core'
import type { PersistenceHandle, PersistenceStatus, WorkspaceStore } from '@dreamloom/screenplay-core'

const WEB_DB = 'dreamloom-web'
const WEB_WORKSPACE_ID = 'workspace_dreamloom'

export type AppProps = {
  /** Test/demo hook to observe the booted workspace session. */
  onSessionReady?: (session: WorkspaceSession) => void
}

/**
 * The first product page: opens the feature-film workspace, persists it
 * locally in IndexedDB, and composes the screenplay editor. Only uses the
 * public exports of the two packages.
 */
export function App(props: AppProps) {
  const [session, setSession] = useState<WorkspaceSession | null>(null)
  // App-managed (not persisted) in-memory entity dictionary backing entity refs;
  // migrating pre-refactor IndexedDB entity data into it is a follow-up (the
  // refactor's schema change strips the old `entities` field on restore).
  const [dictionary] = useState(() => createMemoryEntityDictionary(seedFeatureFilmEntities()))
  const [format, setFormat] = useState<ScreenplayFormat>('hollywood')
  const [persistenceStatus, setPersistenceStatus] = useState<PersistenceStatus>({ state: 'idle' })
  const [bootKey, setBootKey] = useState(0)
  const storeRef = useRef<WorkspaceStore | null>(null)

  useEffect(() => {
    let disposed = false
    let persistence: PersistenceHandle | null = null
    let unsubscribe: (() => void) | null = null
    void (async () => {
      const store = await openWorkspaceStore(WEB_DB)
      storeRef.current = store
      const snapshot = await store.readSnapshot(WEB_WORKSPACE_ID)
      const session = snapshot
        ? await restoreWorkspace(store, WEB_WORKSPACE_ID)
        : createWorkspaceSession({ ...seedFeatureFilm(), workspaceId: WEB_WORKSPACE_ID })
      if (disposed) return
      if (!snapshot) {
        await attachPersistence(session, store).flush()
      }
      persistence = attachPersistence(session, store)
      setPersistenceStatus(persistence.getStatus())
      unsubscribe = session.subscribe(() => {
        void persistence!.flush().then(() => {
          setPersistenceStatus(persistence!.getStatus())
        })
      })
      setSession(session)
      props.onSessionReady?.(session)
    })()
    return () => {
      disposed = true
      unsubscribe?.()
      persistence?.dispose()
    }
  }, [bootKey])

  const resetWorkspace = useCallback(async () => {
    await storeRef.current?.deleteDatabase()
    setSession(null)
    setBootKey((value) => value + 1)
  }, [])

  return (
    <div className="app">
      <header className="app-header">
        <h1>DreamLoom</h1>
        <div className="app-controls">
          <button type="button" onClick={() => setFormat('hollywood')}>
            好莱坞格式
          </button>
          <button type="button" onClick={() => setFormat('asian')}>
            亚洲格式
          </button>
          <span data-testid="persistence-status">persistence: {persistenceStatus.state}</span>
          <button type="button" onClick={resetWorkspace}>
            Reset local workspace
          </button>
        </div>
      </header>
      <main className="app-main">
        {session ? (
          <ScriptEditor
            session={session}
            episodeId="episode_001"
            format={format}
            entityDictionary={dictionary}
          />
        ) : (
          <div>加载中…</div>
        )}
      </main>
    </div>
  )
}
