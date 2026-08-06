import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ScriptEditor } from '@dreamloom/screenplay-react'
import type { ScreenplayFormat } from '@dreamloom/screenplay-core'
import {
  InMemoryUpdateBus,
  LeaseManager,
  attachPersistence,
  createRecoveryDraft,
  createWorkspaceSession,
  openWorkspaceStore,
  restoreWorkspace,
} from '@dreamloom/screenplay-core'
import type {
  PersistenceHandle,
  ParserSuggestion,
  WorkspaceSession,
  WorkspaceStore,
  WriteLease,
} from '@dreamloom/screenplay-core'
import '@dreamloom/screenplay-react/styles.css'
import { DebugPanel } from './debug-panel.js'
import { createBlankSnapshot, createFixtureSession, createNamedFixtureSession } from './fixtures.js'

// ─── Persisted workspace hook ────────────────────────────────────────────────

function usePersistedWorkspace(
  dbName: string,
  workspaceId: string,
  seed: () => WorkspaceSession,
) {
  const [session, setSession] = useState<WorkspaceSession | null>(null)
  const [store, setStore] = useState<WorkspaceStore | null>(null)
  const [pending, setPending] = useState(0)
  const [bootKey, setBootKey] = useState(0)

  useEffect(() => {
    let disposed = false
    let persistence: PersistenceHandle | null = null
    let unsubscribe: (() => void) | null = null
    void (async () => {
      const store = await openWorkspaceStore(dbName)
      const snapshot = await store.readSnapshot(workspaceId)
      const session = snapshot ? await restoreWorkspace(store, workspaceId) : seed()
      if (disposed) return
      if (!snapshot) {
        await attachPersistence(session, store).flush()
      }
      persistence = attachPersistence(session, store)
      unsubscribe = session.subscribe(() => {
        void persistence!.flush().then(async () => {
          setPending(await store.updateCount(workspaceId))
        })
      })
      setStore(store)
      setSession(session)
    })()
    return () => {
      disposed = true
      unsubscribe?.()
      persistence?.dispose()
    }
  }, [dbName, workspaceId, seed, bootKey])

  const reset = useCallback(async () => {
    if (store) await store.deleteDatabase()
    setStore(null)
    setSession(null)
    setPending(0)
    setBootKey((value) => value + 1)
  }, [store])

  return { session, store, pending, reset }
}

// ─── Scenarios ───────────────────────────────────────────────────────────────

function BlankScenario() {
  const [session] = useState(() => createWorkspaceSession(createBlankSnapshot()))
  const [format, setFormat] = useState<ScreenplayFormat>('hollywood')
  return (
    <section data-testid="scenario">
      <h1>空白剧本</h1>
      <button type="button" onClick={() => setFormat((f) => (f === 'hollywood' ? 'asian' : 'hollywood'))}>
        {format === 'hollywood' ? '切换为亚洲格式' : '切换为好莱坞格式'}
      </button>
      <ScriptEditor session={session} episodeId="episode_001" format={format} />
    </section>
  )
}

function FeatureFilmScenario() {
  const [session] = useState(createFixtureSession)
  const [format, setFormat] = useState<ScreenplayFormat>('hollywood')
  return (
    <section data-testid="scenario">
      <h1>示例长片</h1>
      <button type="button" onClick={() => setFormat((f) => (f === 'hollywood' ? 'asian' : 'hollywood'))}>
        {format === 'hollywood' ? '切换为亚洲格式' : '切换为好莱坞格式'}
      </button>
      <div className="dl-playground-grid">
        <ScriptEditor session={session} episodeId="episode_001" format={format} />
        {import.meta.env.DEV && <DebugPanel session={session} episodeId="episode_001" />}
      </div>
    </section>
  )
}

function OfflineReloadScenario() {
  const seed = useCallback(() => createNamedFixtureSession('workspace_offline'), [])
  const { session, pending, reset } = usePersistedWorkspace(
    'offline-reload-db',
    'workspace_offline',
    seed,
  )
  if (!session) return <div>加载中…</div>
  return (
    <section data-testid="scenario">
      <h1>离线重载</h1>
      <div className="dl-playground-grid">
        <ScriptEditor session={session} episodeId="episode_001" format="hollywood" />
        {import.meta.env.DEV && (
          <DebugPanel session={session} episodeId="episode_001" pending={pending} onReset={reset} />
        )}
      </div>
    </section>
  )
}

function ProjectionScenario() {
  const [session] = useState(createFixtureSession)
  return (
    <section data-testid="scenario">
      <h1>投影验证</h1>
      <div className="dl-playground-grid">
        <ScriptEditor session={session} episodeId="episode_001" format="hollywood" />
        {import.meta.env.DEV && <DebugPanel session={session} episodeId="episode_001" />}
      </div>
    </section>
  )
}

function ParserSuggestionsScenario() {
  const [session] = useState(createFixtureSession)
  const [suggestions, setSuggestions] = useState<readonly ParserSuggestion[]>([])
  return (
    <section data-testid="scenario">
      <h1>解析建议</h1>
      <ScriptEditor
        session={session}
        episodeId="episode_001"
        format="hollywood"
        onSuggestionsChange={setSuggestions}
      />
      <ul data-testid="suggestion-list">
        {suggestions.map((suggestion) => (
          <li key={suggestion.suggestionId} data-testid="suggestion-item">
            {suggestion.kind}: {JSON.stringify(suggestion.payload)}
          </li>
        ))}
      </ul>
    </section>
  )
}

function SyncSimulatorScenario() {
  const sessionA = useMemo(createFixtureSession, [])
  const sessionB = useMemo(createFixtureSession, [])
  const bus = useMemo(() => new InMemoryUpdateBus(), [])
  useEffect(() => {
    bus.attach(sessionA)
    bus.attach(sessionB)
    return () => {
      bus.detach(sessionA)
      bus.detach(sessionB)
    }
  }, [bus, sessionA, sessionB])

  return (
    <section data-testid="scenario">
      <h1>同步模拟</h1>
      <div className="dl-toolbar">
        <button type="button" onClick={() => bus.flush({ order: 'reverse', duplicate: true })}>
          Deliver reverse
        </button>
        <button type="button" onClick={() => bus.flush({ order: 'forward', duplicate: true })}>
          Deliver duplicates
        </button>
      </div>
      <div className="panes">
        <div className="pane" data-testid="pane-a">
          <h2>Pane A</h2>
          <ScriptEditor session={sessionA} episodeId="episode_001" format="hollywood" />
          {import.meta.env.DEV && <DebugPanel session={sessionA} episodeId="episode_001" />}
        </div>
        <div className="pane" data-testid="pane-b">
          <h2>Pane B</h2>
          <ScriptEditor session={sessionB} episodeId="episode_001" format="hollywood" />
          {import.meta.env.DEV && <DebugPanel session={sessionB} episodeId="episode_001" />}
        </div>
      </div>
    </section>
  )
}

function LockSimulatorScenario() {
  const sessionA = useMemo(createFixtureSession, [])
  const sessionB = useMemo(createFixtureSession, [])
  // Real wall-clock time keeps the LeaseManager consistent with the editors'
  // `useWriteLease` (which uses `Date.now()`).
  const leases = useRef(new LeaseManager())
  const [state, setState] = useState<{ a: WriteLease | null; b: WriteLease | null }>({
    a: null,
    b: null,
  })
  const [draft, setDraft] = useState<WorkspaceSession | null>(null)

  const acquireFor = (holder: 'user_a' | 'user_b') => {
    const result = leases.current.acquire({ kind: 'scene', id: 'scene_001' }, holder, 30_000)
    if (result.ok) {
      setState(
        holder === 'user_a'
          ? { a: result.lease, b: null }
          : { a: null, b: result.lease },
      )
    }
  }
  const expire = () => {
    // Simulate lease expiry by releasing both users' leases.
    leases.current.release({ kind: 'scene', id: 'scene_001' }, 'user_a')
    leases.current.release({ kind: 'scene', id: 'scene_001' }, 'user_b')
    setState({ a: null, b: null })
  }
  const showDraft = () => {
    setDraft(createRecoveryDraft(sessionA, 'recovery-draft'))
  }

  const userBLease = state.a ? null : (state.b ?? undefined)

  return (
    <section data-testid="scenario">
      <h1>锁模拟</h1>
      <div className="dl-toolbar">
        <button type="button" onClick={() => acquireFor('user_a')}>
          Acquire scene lease
        </button>
        <button type="button" onClick={() => acquireFor('user_b')}>
          Acquire scene lease (B)
        </button>
        <button type="button" onClick={expire}>
          Expire lease
        </button>
        <button type="button" onClick={showDraft}>
          Show recovery draft
        </button>
      </div>
      <div className="panes">
        <div className="pane" data-testid="user-a-editor">
          <h2>User A</h2>
          <ScriptEditor
            session={sessionA}
            episodeId="episode_001"
            format="hollywood"
            lease={state.a ?? undefined}
          />
          {import.meta.env.DEV && <DebugPanel session={sessionA} episodeId="episode_001" lease={state.a} />}
        </div>
        <div className="pane" data-testid="user-b-editor">
          <h2>User B</h2>
          <ScriptEditor
            session={sessionB}
            episodeId="episode_001"
            format="hollywood"
            lease={userBLease}
          />
          {import.meta.env.DEV && <DebugPanel session={sessionB} episodeId="episode_001" lease={state.b} />}
        </div>
      </div>
      {draft && (
        <div data-testid="recovery-draft">
          恢复草稿: <code>{draft.workspaceId}</code>
        </div>
      )}
    </section>
  )
}

export function ScenarioApp({ scenario }: { scenario: string }) {
  switch (scenario) {
    case 'blank':
      return <BlankScenario />
    case 'feature-film':
      return <FeatureFilmScenario />
    case 'offline-reload':
      return <OfflineReloadScenario />
    case 'projection':
      return <ProjectionScenario />
    case 'parser-suggestions':
      return <ParserSuggestionsScenario />
    case 'sync-simulator':
      return <SyncSimulatorScenario />
    case 'lock-simulator':
      return <LockSimulatorScenario />
    default:
      return <BlankScenario />
  }
}
