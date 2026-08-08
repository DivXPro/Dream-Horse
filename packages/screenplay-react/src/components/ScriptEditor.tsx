import { useEffect, useMemo } from 'react'
import { EditorContent } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { createMemoryEntityDictionary, parseScreenplay } from '@dreamloom/screenplay-core'
import type {
  BlockId,
  EntityDictionary,
  EpisodeId,
  ParserSuggestion,
  ScreenplayFormat,
  WorkspaceSession,
} from '@dreamloom/screenplay-core'
import { formatClassName } from '../editor/format.js'
import { useScriptEditor } from '../hooks/useScriptEditor.js'
import { useWriteLease } from '../hooks/useWriteLease.js'
import type { WriteLease } from '../types.js'
import { ScriptOutline } from './ScriptOutline.js'
import { ScriptToolbar } from './ScriptToolbar.js'

export type ScriptEditorProps = {
  session: WorkspaceSession
  episodeId: EpisodeId
  format: ScreenplayFormat
  lease?: WriteLease | null
  onSuggestionsChange?: (items: readonly ParserSuggestion[]) => void
  /** Imperative access to the underlying Tiptap editor. */
  editorRef?: { current: Editor | null }
  /**
   * External entity store for character/location/prop rows. When omitted the
   * editor stays fully editable but the entity-creating toolbar buttons are
   * disabled (no dictionary row would be reachable by the caller).
   */
  dictionary?: EntityDictionary
}

/**
 * The public editor component. Only ever reads/writes through the
 * `WorkspaceSession`; it never exposes Loro containers to the UI.
 */
export function ScriptEditor(props: ScriptEditorProps) {
  const { session, episodeId, format, lease, onSuggestionsChange, editorRef, dictionary } = props
  const editable = useWriteLease(lease)
  const editor = useScriptEditor({ session, episodeId, format, editable })

  // The projection reads entity rows through the dictionary. When no external
  // dictionary is wired the editor stays fully editable against an empty
  // in-memory dictionary; the entity-creating toolbar buttons stay disabled
  // because they still receive the raw (undefined) `dictionary` prop.
  const dict = useMemo(() => dictionary ?? createMemoryEntityDictionary(), [dictionary])

  // The format is a presentation preference: keep the session's
  // `preferredFormat` (read by the NodeViews and outline) in step with the
  // React format prop.
  useEffect(() => {
    if (session.getPreferredFormat() !== format) {
      session.setPreferredFormat(format)
    }
  }, [session, format])

  useEffect(() => {
    if (editorRef) editorRef.current = editor
  }, [editorRef, editor])

  // Free-text parsing: on every content change, parse the current block and
  // report non-authoritative suggestions. Acceptance is an explicit command.
  useEffect(() => {
    if (!editor) return
    const handler = (event: { editor: Editor; transaction: Transaction }) => {
      if (!event.transaction.docChanged) return
      const block = getChangedBlock(event.editor, event.transaction)
      if (!block) return
      const suggestions = parseScreenplay({
        workspaceId: session.workspaceId,
        blockId: block.blockId,
        sourceVersion: session.getBlockVersion(block.blockId),
        text: block.text,
      })
      onSuggestionsChange?.(suggestions)
    }
    editor.on('transaction', handler)
    return () => {
      editor.off('transaction', handler)
    }
  }, [editor, session, onSuggestionsChange])

  return (
    <div className={`dl-script-editor ${formatClassName(format)}`} data-testid="dl-script-editor">
      <ScriptOutline session={session} dictionary={dict} episodeId={episodeId} editor={editor} format={format} />
      <div className="dl-editor-pane">
        <ScriptToolbar session={session} dictionary={dictionary} editor={editor} />
        <EditorContent editor={editor} />
      </div>
    </div>
  )
}

function getChangedBlock(
  editor: Editor,
  transaction: Transaction,
): { blockId: BlockId; text: string } | undefined {
  // Resolve the block where the transaction actually changed something. The
  // caret/selection is unreliable in jsdom, and commands may leave the old
  // selection untouched, so the first step's `from` position is authoritative.
  const firstStep = transaction.steps[0] as { from?: number } | undefined
  const from = firstStep?.from ?? transaction.selection.$from.pos
  const $pos = editor.state.doc.resolve(from)
  for (let depth = $pos.depth; depth >= 0; depth -= 1) {
    const node = $pos.node(depth)
    if (!node.isTextblock) continue
    const blockId = node.attrs.blockId as BlockId | undefined
    if (!blockId) return undefined
    return { blockId, text: node.textContent }
  }
  return undefined
}
