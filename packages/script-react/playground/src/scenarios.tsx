import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import { StarterKit } from '@tiptap/starter-kit'
import type { Editor } from '@tiptap/core'
import { Dialog } from '@base-ui/react/dialog'
import { renderEpisodeText, ScriptEditor, ScriptScenePreview, useScriptFormatConfig } from '@dreamloom/script-react'
import type { ScriptFormat } from '@dreamloom/script-core'
import {
  DEFAULT_FORMAT_CONFIG,
  InMemoryUpdateBus,
  LeaseManager,
  attachPersistence,
  createSetAndAssignToScene,
  createRecoveryDraft,
  createDramaSession,
  openDramaStore,
  restoreDrama,
  setSceneOmitted,
} from '@dreamloom/script-core'
import type {
  EntityDictionary,
  PersistenceHandle,
  ParserSuggestion,
  SceneId,
  ScriptFormatConfig,
  DramaSession,
  DramaStore,
  WriteLease,
} from '@dreamloom/script-core'
import '@dreamloom/script-react/styles.css'
import { DebugPanel } from './debug-panel.js'
import {
  createBlankDictionary,
  createBlankSnapshot,
  createFixtureDictionary,
  createFixtureSession,
  createNamedFixtureSession,
} from './fixtures.js'

// ─── e2e test hooks ──────────────────────────────────────────────────────────
// With the editor toolbar removed, e2e specs drive the same domain commands
// through these window handles (same precedent as OfflineReloadScenario's
// `window.__session`).

declare global {
  interface Window {
    __dlGetEditor?: () => Editor | null
    __dlCreateSet?: (name: string, pane?: 'a' | 'b') => void
  }
}

// ─── Persisted drama hook ────────────────────────────────────────────────

function usePersistedDrama(
  dbName: string,
  dramaId: string,
  seed: () => DramaSession,
) {
  const [session, setSession] = useState<DramaSession | null>(null)
  const [store, setStore] = useState<DramaStore | null>(null)
  const [pending, setPending] = useState(0)
  const [bootKey, setBootKey] = useState(0)

  useEffect(() => {
    let disposed = false
    let persistence: PersistenceHandle | null = null
    let unsubscribe: (() => void) | null = null
    void (async () => {
      const store = await openDramaStore(dbName)
      const snapshot = await store.readSnapshot(dramaId)
      const session = snapshot ? await restoreDrama(store, dramaId) : seed()
      if (disposed) return
      if (!snapshot) {
        await attachPersistence(session, store).flush()
      }
      persistence = attachPersistence(session, store)
      unsubscribe = session.subscribe(() => {
        void persistence!.flush().then(async () => {
          setPending(await store.updateCount(dramaId))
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
  }, [dbName, dramaId, seed, bootKey])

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
  const [session] = useState(() => createDramaSession(createBlankSnapshot()))
  const [dictionary] = useState(createBlankDictionary)
  const [format, setFormat] = useState<ScriptFormat>('hollywood')
  return (
    <section data-testid="scenario">
      <h1>空白剧本</h1>
      <button type="button" onClick={() => setFormat((f) => (f === 'hollywood' ? 'asian' : 'hollywood'))}>
        {format === 'hollywood' ? '切换为亚洲格式' : '切换为好莱坞格式'}
      </button>
      <ScriptEditor session={session} episodeId="episode_001" format={format} entityDictionary={dictionary} />
    </section>
  )
}

function SceneDialogScenario() {
  const [session] = useState(createFixtureSession)
  const [entityDictionary] = useState(createFixtureDictionary)
  const props = { session, entityDictionary, episodeId: 'episode_001', format: 'hollywood' } as const

  return (
    <section data-testid="scenario">
      <div data-testid="first-scene"><ScriptScenePreview {...props} sceneId="scene_001" /></div>
      <div data-testid="second-scene"><ScriptScenePreview {...props} sceneId="scene_002" /></div>
      <Dialog.Root>
        <Dialog.Trigger>编辑第二场</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Popup style={{
            position: 'fixed',
            inset: '10% 15%',
            zIndex: 50,
            background: 'white',
            padding: 16,
            overflow: 'auto',
          }}>
            <Dialog.Title>第二场</Dialog.Title>
            <ScriptEditor {...props} sceneId="scene_002" />
            <Dialog.Close>完成</Dialog.Close>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  )
}

function FormatConfigPanel({
  session,
  dictionary,
}: {
  session: DramaSession
  dictionary: EntityDictionary
}) {
  const config = useScriptFormatConfig(session)
  const set = (patch: Partial<ScriptFormatConfig>) =>
    session.setFormatConfig({ ...config, ...patch })
  const episode = session.exportSnapshot().episodes.episode_001

  return (
    <div className="format-config-panel">
      <h3>格式配置</h3>
      <label>
        <input type="checkbox" checked={config.showSceneNumbers} onChange={(e) => set({ showSceneNumbers: e.target.checked })} />
        显示场号
      </label>
      <label>
        <input type="checkbox" checked={config.skipIO} onChange={(e) => set({ skipIO: e.target.checked })} />
        跳过 I/O
      </label>
      <label>
        <input type="checkbox" checked={config.minimal} onChange={(e) => set({ minimal: e.target.checked })} />
        极简呈现
      </label>
      <label>
        编号模式
        <select value={config.numberingStyle} onChange={(e) => set({ numberingStyle: e.target.value as 'decimal' | 'asian' })}>
          <option value="decimal">decimal</option>
          <option value="asian">asian</option>
        </select>
      </label>
      <label>
        起始场号
        <input
          type="number"
          value={config.startSceneNumber}
          onChange={(e) => set({ startSceneNumber: Number(e.target.value) })}
        />
      </label>
      <label>
        场号位置
        <select value={config.sceneNumberPosition} onChange={(e) => set({ sceneNumberPosition: e.target.value as 'left' | 'right' })}>
          <option value="left">left</option>
          <option value="right">right</option>
        </select>
      </label>
      <label>
        OMITTED 文案
        <input value={config.omittedText} onChange={(e) => set({ omittedText: e.target.value })} />
      </label>
      <button type="button" onClick={() => setSceneOmitted(session, { sceneId: 'scene_002', omitted: true })}>
        标记本场 OMITTED
      </button>
      {episode && (
        <pre data-testid="export-preview">{renderEpisodeText(episode, 'hollywood', config, dictionary)}</pre>
      )}
    </div>
  )
}

function FeatureFilmScenario() {
  const [session] = useState(createFixtureSession)
  const [dictionary] = useState(createFixtureDictionary)
  const [format, setFormat] = useState<ScriptFormat>('hollywood')
  const editorRef = useRef<Editor | null>(null)
  window.__dlGetEditor = () => editorRef.current
  return (
    <section data-testid="scenario">
      <h1>示例长片</h1>
      <button type="button" onClick={() => setFormat((f) => (f === 'hollywood' ? 'asian' : 'hollywood'))}>
        {format === 'hollywood' ? '切换为亚洲格式' : '切换为好莱坞格式'}
      </button>
      <div className="dl-playground-grid">
        <ScriptEditor session={session} episodeId="episode_001" format={format} entityDictionary={dictionary} editorRef={editorRef} />
        <FormatConfigPanel session={session} dictionary={dictionary} />
        {import.meta.env.DEV && (
          <DebugPanel session={session} episodeId="episode_001" dictionary={dictionary} />
        )}
      </div>
    </section>
  )
}

function OfflineReloadScenario() {
  const seed = useCallback(() => createNamedFixtureSession('drama_offline'), [])
  const { session, pending, reset } = usePersistedDrama(
    'offline-reload-db',
    'drama_offline',
    seed,
  )
  // The dictionary is app-managed, not persisted: entity data lives outside the
  // Loro document, so reloading a persisted session still seeds a fresh one.
  const [dictionary] = useState(createFixtureDictionary)
  if (!session) return <div>加载中…</div>
  ;(window as unknown as { __session?: unknown }).__session = session
  return (
    <section data-testid="scenario">
      <h1>离线重载</h1>
      <div className="dl-playground-grid">
        <ScriptEditor session={session} episodeId="episode_001" format="hollywood" entityDictionary={dictionary} />
        {import.meta.env.DEV && (
          <DebugPanel
            session={session}
            episodeId="episode_001"
            pending={pending}
            onReset={reset}
            dictionary={dictionary}
          />
        )}
      </div>
    </section>
  )
}

function ProjectionScenario() {
  const [session] = useState(createFixtureSession)
  const [dictionary] = useState(createFixtureDictionary)
  // The removed toolbar created the set against the caret's scene; the
  // caret starts in scene_001, so the hook pins the same scene.
  window.__dlCreateSet = (name) =>
    createSetAndAssignToScene(session, dictionary, {
      sceneId: 'scene_001' as SceneId,
      name,
    })
  return (
    <section data-testid="scenario">
      <h1>投影验证</h1>
      <div className="dl-playground-grid">
        <ScriptEditor session={session} episodeId="episode_001" format="hollywood" entityDictionary={dictionary} />
        {import.meta.env.DEV && <DebugPanel session={session} episodeId="episode_001" dictionary={dictionary} />}
      </div>
    </section>
  )
}

function ParserSuggestionsScenario() {
  const [session] = useState(createFixtureSession)
  const [dictionary] = useState(createFixtureDictionary)
  const [suggestions, setSuggestions] = useState<readonly ParserSuggestion[]>([])
  return (
    <section data-testid="scenario">
      <h1>解析建议</h1>
      <ScriptEditor
        session={session}
        episodeId="episode_001"
        format="hollywood"
        entityDictionary={dictionary}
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
  const [dictionary] = useState(createFixtureDictionary)
  const bus = useMemo(() => new InMemoryUpdateBus(), [])
  useEffect(() => {
    bus.attach(sessionA)
    bus.attach(sessionB)
    return () => {
      bus.detach(sessionA)
      bus.detach(sessionB)
    }
  }, [bus, sessionA, sessionB])
  // Per-pane counterpart of the removed toolbar's 新建地点 button.
  window.__dlCreateSet = (name, pane) =>
    createSetAndAssignToScene(pane === 'b' ? sessionB : sessionA, dictionary, {
      sceneId: 'scene_001' as SceneId,
      name,
    })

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
          <ScriptEditor session={sessionA} episodeId="episode_001" format="hollywood" entityDictionary={dictionary} />
          {import.meta.env.DEV && <DebugPanel session={sessionA} episodeId="episode_001" dictionary={dictionary} />}
        </div>
        <div className="pane" data-testid="pane-b">
          <h2>Pane B</h2>
          <ScriptEditor session={sessionB} episodeId="episode_001" format="hollywood" entityDictionary={dictionary} />
          {import.meta.env.DEV && <DebugPanel session={sessionB} episodeId="episode_001" dictionary={dictionary} />}
        </div>
      </div>
    </section>
  )
}

function LockSimulatorScenario() {
  const sessionA = useMemo(createFixtureSession, [])
  const sessionB = useMemo(createFixtureSession, [])
  const [dictionary] = useState(createFixtureDictionary)
  // Real wall-clock time keeps the LeaseManager consistent with the editors'
  // `useWriteLease` (which uses `Date.now()`).
  const leases = useRef(new LeaseManager())
  const [state, setState] = useState<{ a: WriteLease | null; b: WriteLease | null }>({
    a: null,
    b: null,
  })
  const [draft, setDraft] = useState<DramaSession | null>(null)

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
            entityDictionary={dictionary}
            {...(state.a ? { lease: state.a } : {})}
          />
          {import.meta.env.DEV && (
            <DebugPanel session={sessionA} episodeId="episode_001" lease={state.a} dictionary={dictionary} />
          )}
        </div>
        <div className="pane" data-testid="user-b-editor">
          <h2>User B</h2>
          <ScriptEditor
            session={sessionB}
            episodeId="episode_001"
            format="hollywood"
            entityDictionary={dictionary}
            {...(userBLease !== undefined ? { lease: userBLease } : {})}
          />
          {import.meta.env.DEV && (
            <DebugPanel session={sessionB} episodeId="episode_001" lease={state.b} dictionary={dictionary} />
          )}
        </div>
      </div>
      {draft && (
        <div data-testid="recovery-draft">
          恢复草稿: <code>{draft.dramaId}</code>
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
    case 'scene-dialog':
      return <SceneDialogScenario />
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
    case 'plain-tiptap':
      return <PlainTiptapScenario />
    default:
      return <BlankScenario />
  }
}

function PlainTiptapScenario() {
  const editor = useEditor({
    extensions: [StarterKit],
    content: '<p>纯编辑器文本。</p><p>第二段。</p>',
  })
  if (!editor) return null
  return (
    <section data-testid="scenario">
      <h1>纯 Tiptap（无 Loro）</h1>
      <EditorContent editor={editor} />
    </section>
  )
}
