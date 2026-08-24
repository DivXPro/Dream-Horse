import { useMemo, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { ScriptEditor, ScriptOutline, useScriptProjection } from '@dreamloom/script-react'
import { exportWorkspaceSnapshot, setPreferredFormat } from '@dreamloom/script-core'
import type { ScriptFormat } from '@dreamloom/script-core'
import { useAppRuntime } from '../runtime.js'
import { ScriptInfoPanel } from '../components/ScriptInfoPanel.js'

const EPISODE_ID = 'episode_001'

const SUB_NAV = [
  { label: '剧本', active: true },
  { label: '大纲', active: false },
  { label: '分镜', active: false },
  { label: '场次', active: false },
] as const

/**
 * The writing view: a scene-outline sidebar, the embedded script editor, and
 * the right info panel (format switch, stats, export). Prop-less by contract —
 * everything comes from AppRuntimeContext.
 */
export function ScriptView() {
  const { session, entityStore } = useAppRuntime()
  const [format, setFormat] = useState<ScriptFormat>(() => session.getPreferredFormat())
  const [editor, setEditor] = useState<Editor | null>(null)
  // ScriptEditor assigns editorRef.current inside an effect; a state-backed ref
  // turns that assignment into a re-render so the sidebar outline mounts once
  // the editor instance exists.
  const editorRef = useMemo(
    () => ({
      get current() {
        return editor
      },
      set current(value: Editor | null) {
        setEditor(value)
      },
    }),
    [editor],
  )
  const projection = useScriptProjection(session, entityStore, EPISODE_ID)
  // 字数: plain text-length sum over the episode blocks. Piggybacks on the
  // projection memo so it recomputes whenever the session changes.
  const charCount = useMemo(() => {
    const episode = exportWorkspaceSnapshot(session).episodes[EPISODE_ID]
    if (!episode) return 0
    return episode.blocks.reduce((sum, block) => sum + block.text.length, 0)
  }, [session, projection])

  const changeFormat = (next: ScriptFormat) => {
    setPreferredFormat(session, next)
    setFormat(next)
  }

  return (
    <div className="dl-script-view flex h-full" data-testid="script-view">
      <aside className="flex w-64 shrink-0 flex-col border-r border-border">
        <div className="border-b border-border px-4 py-3">
          <h1 className="text-sm font-semibold">DreamLoom</h1>
        </div>
        <nav className="flex flex-col gap-0.5 border-b border-border px-2 py-2">
          {SUB_NAV.map((item) =>
            item.active ? (
              <span
                key={item.label}
                aria-current="page"
                className="rounded-md bg-accent px-2 py-1.5 text-sm font-medium text-accent-foreground"
              >
                {item.label}
              </span>
            ) : (
              <button
                key={item.label}
                type="button"
                disabled
                className="rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground opacity-50"
              >
                {item.label}
              </button>
            ),
          )}
        </nav>
        <div className="min-h-0 flex-1 overflow-auto px-2 py-2" data-testid="script-outline-sidebar">
          {editor && (
            <ScriptOutline
              session={session}
              projection={projection}
              editor={editor}
              format={format}
            />
          )}
        </div>
      </aside>
      <section className="min-w-0 flex-1 overflow-auto p-4">
        <ScriptEditor
          session={session}
          episodeId={EPISODE_ID}
          format={format}
          entityDictionary={entityStore}
          editorRef={editorRef}
        />
      </section>
      <ScriptInfoPanel
        format={format}
        onFormatChange={changeFormat}
        projection={projection}
        charCount={charCount}
      />
    </div>
  )
}
