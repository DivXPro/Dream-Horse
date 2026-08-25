import { useEffect, useReducer, useState } from 'react'
import type { ComponentType } from 'react'
import type { Editor } from '@tiptap/core'
import {
  BLOCK_TYPE_LABELS,
  CONVERTIBLE_BLOCK_TYPES,
  blocksInRange,
} from '../extensions/block-convert.js'
import type { ConvertibleBlockType } from '../extensions/block-convert.js'
import { useScriptComponents } from '../component-registry.js'

/**
 * Props handed to an injected format panel. The package keeps the mechanics —
 * WHEN the panel shows (non-empty selection, editor focused, mouse up) and
 * WHERE (a fixed shell above/below the selection start); the component owns
 * the panel's content and look.
 */
export type FormatPanelProps = {
  editor: Editor
  /** Convertible block types covered by the selection, in document order. */
  blockTypes: readonly ConvertibleBlockType[]
  /** The shared type when all covered blocks agree, else null. */
  current: ConvertibleBlockType | null
  /** Convert every covered block to `target`. */
  convert: (target: ConvertibleBlockType) => void
}

export type FormatPanelComponent = ComponentType<FormatPanelProps>

/** Built-in panel: a horizontal row of format buttons; the shared current
 *  type is highlighted, clicking any button converts the covered blocks. */
function DefaultFormatPanel({ blockTypes, current, convert }: FormatPanelProps) {
  return (
    <div className="dl-format-panel">
      {CONVERTIBLE_BLOCK_TYPES.map((type) => (
        <button
          key={type}
          type="button"
          className="dl-format-panel-option"
          data-testid={`dl-format-panel-${type}`}
          data-selected={type === current ? '' : undefined}
          onClick={() => convert(type)}
        >
          {BLOCK_TYPE_LABELS[type]}
        </button>
      ))}
      <span className="dl-format-panel-count">{blockTypes.length} 块</span>
    </div>
  )
}

/**
 * Floating "turn into" panel shown while a text selection covers one or more
 * blocks. The fixed shell is positioned above the selection start (flips
 * below near the viewport top) and lives outside the ProseMirror content;
 * mousedown is swallowed so clicking the panel never collapses the selection.
 * The content is the registered `formatPanel` component, or the built-in one.
 */
export function FormatPanel({ editor }: { editor: Editor | null }) {
  const [, bump] = useReducer((tick: number) => tick + 1, 0)
  // The panel only appears once the mouse is UP: showing it mid-drag-selection
  // would cover the text being selected.
  const [dragging, setDragging] = useState(false)
  const Injected = useScriptComponents().formatPanel
  const PanelContent = Injected ?? DefaultFormatPanel

  useEffect(() => {
    if (!editor) return
    const rerender = () => bump()
    const onMouseDown = () => setDragging(true)
    const onMouseUp = () => {
      setDragging(false)
      bump()
    }
    editor.on('selectionUpdate', rerender)
    editor.on('transaction', bump)
    editor.on('blur', rerender)
    editor.on('focus', rerender)
    // Capture the DOM node up front: at cleanup time the editor may already be
    // destroyed (episode switch remounts it), and `editor.view` then throws.
    const dom = editor.view.dom
    dom.addEventListener('mousedown', onMouseDown)
    document.addEventListener('mouseup', onMouseUp)
    return () => {
      editor.off('selectionUpdate', rerender)
      editor.off('transaction', bump)
      editor.off('blur', rerender)
      editor.off('focus', rerender)
      dom.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('mouseup', onMouseUp)
    }
  }, [editor])

  if (!editor || !editor.isEditable || !editor.isFocused || dragging) return null
  const { selection } = editor.state
  if (selection.empty) return null

  const blocks = blocksInRange(editor.state.doc, selection.from, selection.to)
    .map(({ node }) => node.type.name)
    .filter((type): type is ConvertibleBlockType =>
      (CONVERTIBLE_BLOCK_TYPES as readonly string[]).includes(type),
    )
  if (blocks.length === 0) return null
  const current = blocks.every((type) => type === blocks[0]) ? blocks[0]! : null

  // jsdom has no layout engine (ranges lack getClientRects); fall back to
  // the origin there — the panel is positioned by the shell anyway.
  let start = { left: 0, top: 0 }
  try {
    start = editor.view.coordsAtPos(selection.from)
  } catch {
    /* non-layout environment */
  }
  const above = start.top > 64
  return (
    <div
      className="dl-format-panel-shell"
      data-testid="dl-format-panel"
      style={{
        left: start.left,
        top: above ? start.top - 8 : start.top + 8,
        transform: above ? 'translateY(-100%)' : undefined,
      }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <PanelContent
        editor={editor}
        blockTypes={blocks}
        current={current}
        convert={(type) => editor.commands.convertBlocksToFormat(type)}
      />
    </div>
  )
}
