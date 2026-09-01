import { useEffect } from 'react'
import type { CSSProperties } from 'react'
import { EditorContent } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { parseScript } from '@dreamloom/script-core'
import type {
  BlockId,
  EntityDictionary,
  EpisodeId,
  ParserSuggestion,
  ScriptFormat,
  WorkspaceSession,
} from '@dreamloom/script-core'
import { formatClassName } from '../editor/format.js'
import { useScriptComponents } from '../component-registry.js'
import { useScriptEditor } from '../hooks/useScriptEditor.js'
import { useWriteLease } from '../hooks/useWriteLease.js'
import type { WriteLease } from '../types.js'
import { FormatPanel } from './FormatPanel.js'
import { ScriptOutline } from './ScriptOutline.js'

/**
 * Injectable block text style. Each entry maps to a `--dl-*` CSS variable set
 * on the editor root (the stylesheet consumes them with default-look
 * fallbacks), so partial overrides work and any ancestor can also set the
 * variables directly. Values are plain CSS strings (`'18px'`, `'1.6'`,
 * `'#222'`).
 */
export type ScriptEditorTextStyle = {
  fontFamily?: string | undefined
  fontSize?: string | undefined
  lineHeight?: string | undefined
  /** Base text color of the script content. */
  textColor?: string | undefined
  /** Secondary text: block markers, CONT'D, outline meta. */
  mutedColor?: string | undefined
  /** Empty-block and empty-segment hint text. */
  placeholderColor?: string | undefined
}

const TEXT_STYLE_VARS: Record<keyof ScriptEditorTextStyle, string> = {
  fontFamily: '--dl-font-family',
  fontSize: '--dl-font-size',
  lineHeight: '--dl-line-height',
  textColor: '--dl-text-color',
  mutedColor: '--dl-muted-color',
  placeholderColor: '--dl-placeholder-color',
}

function textStyleToCssVars(style: ScriptEditorTextStyle | undefined): CSSProperties {
  const vars: Record<string, string> = {}
  if (style) {
    for (const [key, variable] of Object.entries(TEXT_STYLE_VARS)) {
      const value = style[key as keyof ScriptEditorTextStyle]
      if (value !== undefined) vars[variable] = value
    }
  }
  return vars as CSSProperties
}

export type ScriptEditorProps = {
  session: WorkspaceSession
  episodeId: EpisodeId
  format: ScriptFormat
  lease?: WriteLease | null
  onSuggestionsChange?: (items: readonly ParserSuggestion[]) => void
  /** Imperative access to the underlying Tiptap editor. */
  editorRef?: { current: Editor | null }
  /**
   * External entity store for character/location/prop rows. When omitted the
   * editor stays fully editable; entity pickers simply read an empty
   * dictionary (no dictionary row would be reachable by the caller).
   */
  entityDictionary?: EntityDictionary
  /** Block text style injection (fonts, sizes, colors) — see ScriptEditorTextStyle. */
  editorStyle?: ScriptEditorTextStyle
  /** Paged preview: page seams + paper sheet styling. Default: continuous. */
  paged?: boolean
  /**
   * UI customization (character hover card, structured-editor pickers, drag
   * ghost) is intentionally NOT a prop: register it once app-wide via
   * `registerScriptComponents` — see component-registry.ts.
   */
}

/**
 * The public editor component. Only ever reads/writes through the
 * `WorkspaceSession`; it never exposes Loro containers to the UI.
 */
export function ScriptEditor(props: ScriptEditorProps) {
  const {
    session,
    episodeId,
    format,
    lease,
    onSuggestionsChange,
    editorRef,
    entityDictionary,
    editorStyle,
    paged = false,
  } = props
  const editable = useWriteLease(lease)
  // Registered paper style (background color/image/pattern) applies to the
  // sheet wrapper around the text column.
  const paper = useScriptComponents().paper
  const { editor, projection } = useScriptEditor({
    session,
    episodeId,
    format,
    editable,
    entityDictionary,
  })

  // The projection reads entity rows through the dictionary; the editor stays
  // fully editable against an empty in-memory dictionary when none is wired.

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

  // Paged preview: keep the pagination extension's enabled flag in step with
  // the React paged prop (page seams render as widget decorations).
  useEffect(() => {
    editor?.commands.setPaginationEnabled(paged)
  }, [editor, paged])

  // Free-text parsing: on every content change, parse the current block and
  // report non-authoritative suggestions. Acceptance is an explicit command.
  useEffect(() => {
    if (!editor) return
    const handler = (event: { editor: Editor; transaction: Transaction }) => {
      if (!event.transaction.docChanged) return
      const block = getChangedBlock(event.editor, event.transaction)
      if (!block) return
      const suggestions = parseScript({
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
    <div
      className={`dl-script-editor ${formatClassName(format)}${paged ? ' dl-script-paged' : ''}`}
      style={textStyleToCssVars(editorStyle)}
      data-testid="dl-script-editor"
    >
      <ScriptOutline session={session} projection={projection} editor={editor} format={format} />
      <div className="dl-editor-pane">
        <div
          className={paper?.className ? `dl-paper ${paper.className}` : 'dl-paper'}
          style={paper?.style}
          data-testid="dl-paper"
        >
          <EditorContent editor={editor} />
        </div>
        <FormatPanel editor={editor} />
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
