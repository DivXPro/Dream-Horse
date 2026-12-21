import { useEffect, useImperativeHandle, useRef } from 'react'
import type { CSSProperties, Ref } from 'react'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { EditorContent } from '@tiptap/react'
import { parseScript } from '@dreamloom/script-core'
import type {
  BlockId,
  EntityDictionary,
  EpisodeId,
  ParserSuggestion,
  SceneId,
  ScriptBlockLocation,
  ScriptFormat,
  DramaSession,
} from '@dreamloom/script-core'
import { formatClassName } from '../editor/format.js'
import { CHANGE_DIFF_KEY } from '../extensions/change-diff.js'
import type { ChangeDiffMode } from '../extensions/change-diff.js'
import type { BlockChangeSet } from '../extensions/text-diff.js'
import { useScriptComponents } from '../component-registry.js'
import { useScriptEditor } from '../hooks/useScriptEditor.js'
import { useWriteLease } from '../hooks/useWriteLease.js'
import type { WriteLease } from '../types.js'
import { FormatPanel } from './FormatPanel.js'
import { InteractiveNavigationContext, useInteractiveNavigation } from '../editor/interactive-navigation.js'
import { InteractiveEditorContent } from './InteractiveEditorContent.js'
import { SelectionActionBarHost } from './SelectionActionBar.js'
import type { SelectionActionHandler } from './SelectionActionBar.js'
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
  session: DramaSession
  episodeId: EpisodeId
  /** Edit this scene in the shared episode. The outline and legacy interaction menus are omitted. */
  sceneId?: SceneId | undefined
  format: ScriptFormat
  interactive?: boolean
  lease?: WriteLease | null
  onSuggestionsChange?: (items: readonly ParserSuggestion[]) => void
  /** Imperative access to the underlying Tiptap editor. */
  editorRef?: { current: Editor | null }
  showSelectionActions?: boolean
  onSelectionAction?: SelectionActionHandler
  onNavigateEpisode?: (episodeId: EpisodeId) => void
  locateBlockRef?: Ref<(source: ScriptBlockLocation) => void>
  onViewGroupInPlaytest?: (source: ScriptBlockLocation) => void
  /**
   * External entity store for character/set/prop rows. When omitted the
   * editor stays fully editable; entity pickers simply read an empty
   * dictionary (no dictionary row would be reachable by the caller).
   */
  entityDictionary?: EntityDictionary
  /** Block text style injection (fonts, sizes, colors) — see ScriptEditorTextStyle. */
  editorStyle?: ScriptEditorTextStyle
  /** Paged preview: page seams + paper sheet styling. Default: continuous. */
  paged?: boolean
  /**
   * Agent-change review mode. While set, the blocks named in `changes` carry
   * the change-diff decorations and the editor is read-only even when the
   * lease allows writing. A dismissible diff (the default) drops its
   * decorations on the first press inside the text (or Esc) and calls
   * `onExit` once — the caller decides whether to keep `diff` set, and a
   * dismissed value stays undecorated until it changes. `dismissible: false`
   * is for read-only history previews that must keep the comparison visible.
   * Pass a stable object (memoize it): a new identity is a new review session.
   */
  diff?:
    | {
        changes: BlockChangeSet[]
        onExit: () => void
        /**
         * Review mode exits on the next press or Esc. History pre-filters the
         * document, so its diff stays visible while the user scrolls/selects.
         */
        dismissible?: boolean
        /**
         * `applied` (default) decorates a document already holding
         * `afterText`. `proposal` keeps the document on `beforeText`, strikes
         * through removals and inserts the proposed text as widgets, so the
         * caller can ask for approval before writing anything.
         */
        mode?: ChangeDiffMode
      }
    | undefined
  /**
   * UI customization (character hover card, structured-editor pickers, drag
   * ghost) is intentionally NOT a prop: register it once app-wide via
   * `registerScriptComponents` — see component-registry.ts.
   */
}

/**
 * The public editor component. Only ever reads/writes through the
 * `DramaSession`; it never exposes Loro containers to the UI.
 */
export function ScriptEditor(props: ScriptEditorProps) {
  const {
    session,
    episodeId,
    sceneId,
    format,
    interactive = false,
    lease,
    onSuggestionsChange,
    editorRef,
    showSelectionActions = true,
    onSelectionAction,
    onNavigateEpisode,
    locateBlockRef,
    onViewGroupInPlaytest,
    entityDictionary,
    editorStyle,
    paged = false,
    diff,
  } = props
  // Diff mode wins over the lease: the agent's changes are reviewed read-only
  // first, so a writable scene still renders as non-editable until the user
  // exits diff mode.
  const leaseEditable = useWriteLease(lease)
  const editable = leaseEditable && diff === undefined
  const scoped = sceneId !== undefined
  // Registered paper style (background color/image/pattern) applies to the
  // sheet wrapper around the text column.
  const paper = useScriptComponents().paper
  const { editor, projection } = useScriptEditor({
    session,
    episodeId,
    sceneId,
    format,
    editable,
    interactive,
    entityDictionary,
  })
  const interaction = useInteractiveNavigation(editor, episodeId, scoped ? undefined : onNavigateEpisode)
  useImperativeHandle(locateBlockRef, () => interaction.locate, [interaction.locate])
  // The diff value the user already dismissed. Latching on the object means the
  // exit fires at most once per `diff` value and a dismissed diff cannot come
  // back: neither a further press nor a document rebuild may re-decorate while
  // the caller still holds the same `diff`.
  const exitedDiff = useRef<ScriptEditorProps['diff']>(undefined)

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
    if (!editor || editor.isDestroyed) return
    editor.commands.setPaginationEnabled(paged)
  }, [editor, paged])

  // Change-diff decorations follow the React diff prop. The episode document is
  // rebuilt from the session on the tick after the editor is created, replacing
  // every node; the rebuild maps the decoration set through a full-document
  // replace, which drops the ranges just built (and the transaction may not
  // change the doc's content, so no `update` event follows). Re-apply against
  // the new document the first time the decoration set is seen empty again.
  useEffect(() => {
    // Switching sessions (history versions) rebuilds the editor. On that
    // commit Tiptap's own effect destroys the old instance before this effect
    // runs, so `editor` is a destroyed husk whose command manager is already
    // null. Skip it and wait for the replacement instance's render.
    if (!editor || editor.isDestroyed) return
    const changes = diff?.changes
    if (!changes) {
      exitedDiff.current = undefined
      editor.commands.clearChangeDiff()
      return
    }
    if (exitedDiff.current === diff) {
      editor.commands.clearChangeDiff()
      return
    }
    const apply = () => {
      if (editor.isDestroyed) return
      editor.commands.setChangeDiff(changes, diff.mode ? { mode: diff.mode } : undefined)
    }
    // Doc identity is the "a rebuild happened" signal: a transaction that does
    // not change the document keeps the same node object, so this only re-runs
    // once per replaced document.
    let appliedDoc = editor.state.doc
    const handleTransaction = () => {
      if (editor.isDestroyed) return
      const doc = editor.state.doc
      if (doc === appliedDoc) return
      appliedDoc = doc
      if (exitedDiff.current === diff) return
      if (CHANGE_DIFF_KEY.getState(editor.state)?.find().length) return
      apply()
    }
    apply()
    editor.on('transaction', handleTransaction)
    return () => {
      editor.off('transaction', handleTransaction)
    }
  }, [editor, diff])

  // Press-to-exit: the capture-phase mousedown drops the decorations before
  // ProseMirror handles the press, but never calls preventDefault. The press
  // itself lands on `contenteditable="false"` content, so the caret arrives on
  // the next interaction rather than on this one.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !diff || diff.dismissible === false) return
    const { onExit } = diff
    const exit = () => {
      if (exitedDiff.current === diff) return
      exitedDiff.current = diff
      editor.commands.clearChangeDiff()
      onExit()
    }
    // The editor DOM is `contenteditable="false"` in diff mode and has no
    // tabindex, so it never receives `keydown`; Esc has to be observed on the
    // document (same pattern as the character-mention card).
    const handleMouseDown = () => exit()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      exit()
    }
    const dom = editor.view.dom
    dom.addEventListener('mousedown', handleMouseDown, true)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      dom.removeEventListener('mousedown', handleMouseDown, true)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [editor, diff])

  // Free-text parsing: on every content change, parse the current block and
  // report non-authoritative suggestions. Acceptance is an explicit command.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const handler = (event: { editor: Editor; transaction: Transaction }) => {
      if (!onSuggestionsChange || !event.transaction.docChanged) return
      const block = getChangedBlock(event.editor, event.transaction)
      if (!block) return
      const suggestions = parseScript({
        dramaId: session.dramaId,
        blockId: block.blockId,
        sourceVersion: session.getBlockVersion(block.blockId),
        text: block.text,
      })
      onSuggestionsChange(scoped ? suggestions.filter((item) => item.kind !== 'createSceneHeading') : suggestions)
    }
    editor.on('transaction', handler)
    return () => {
      editor.off('transaction', handler)
    }
  }, [editor, session, scoped, onSuggestionsChange])

  return (
    <div
      className={`dl-script-editor ${formatClassName(format)}${scoped ? ' dl-script-single-scene' : ''}${paged ? ' dl-script-paged' : ''}`}
      style={textStyleToCssVars(editorStyle)}
      data-testid="dl-script-editor"
    >
      {!scoped && <ScriptOutline session={session} projection={projection} editor={editor} format={format} />}
      <div className="dl-editor-pane">
        {scoped ? (
          <div
            className={paper?.className ? `dl-paper ${paper.className}` : 'dl-paper'}
            style={paper?.style}
            data-testid="dl-paper"
          >
            <EditorContent editor={editor} />
          </div>
        ) : (
          <InteractiveNavigationContext.Provider value={{
            episodeId,
            editable,
            canNavigateAcrossEpisodes: Boolean(onNavigateEpisode),
            follow: interaction.follow,
            back: interaction.back,
            viewInPlaytest: onViewGroupInPlaytest,
          }}>
            <InteractiveEditorContent
              editor={editor}
              interactive={interactive}
              editable={editable}
              paperClassName={paper?.className}
              paperStyle={paper?.style}
            />
          </InteractiveNavigationContext.Provider>
        )}
        <FormatPanel editor={editor} scoped={scoped} />
        {showSelectionActions && <SelectionActionBarHost editor={editor} onSelectionAction={onSelectionAction} />}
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
