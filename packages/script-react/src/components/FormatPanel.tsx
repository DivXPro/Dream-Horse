import { useEffect, useState } from 'react'
import type { ComponentType } from 'react'
import type { Editor } from '@tiptap/core'
import { CONVERTIBLE_BLOCK_TYPES, blockTypeLabel } from '../extensions/block-convert.js'
import type { ConvertibleBlockType } from '../extensions/block-convert.js'
import {
  BLOCK_FORMAT_MENU_EVENT,
  BLOCK_FORMAT_MENU_STATE_EVENT,
} from '../extensions/block-drag-handle.js'
import { useScriptComponents } from '../component-registry.js'
import { useScriptLanguage } from '../i18n/index.js'

export type FormatPanelAnchor = {
  left: number
  top: number
  width: number
  height: number
}

export type FormatPanelProps = {
  editor: Editor
  blockId: string | null
  blockText: string
  blockTypes: readonly ConvertibleBlockType[]
  availableBlockTypes?: readonly ConvertibleBlockType[]
  current: ConvertibleBlockType | null
  convert: (target: ConvertibleBlockType) => void
  remove: () => void
  open: boolean
  anchor: FormatPanelAnchor
  onOpenChange: (open: boolean) => void
}

export type FormatPanelComponent = ComponentType<FormatPanelProps>

type MenuState = {
  blockId: string | null
  pos: number
  anchor: FormatPanelAnchor
}

type FormatMenuEventDetail = MenuState & {
  blockId: string | null
}

function resolveBlockPos(editor: Editor, blockId: string | null, fallback: number): number | null {
  if (!blockId) return editor.state.doc.nodeAt(fallback) ? fallback : null
  let found: number | null = null
  editor.state.doc.descendants((candidate, pos) => {
    if (found !== null) return false
    if (candidate.attrs.blockId === blockId) {
      found = pos
      return false
    }
    return true
  })
  return found
}

const SCENE_BODY_TYPES = CONVERTIBLE_BLOCK_TYPES.filter((type) => type !== 'sceneHeading')

function DefaultFormatPanel({ open, anchor, current, convert, availableBlockTypes }: FormatPanelProps) {
  useScriptLanguage()
  if (!open) return null
  return (
    <div
      className="dl-format-panel dl-format-menu"
      data-testid="dl-format-panel"
      role="menu"
      style={{
        position: 'fixed',
        left: anchor.left,
        top: anchor.top + anchor.height + 4,
        flexDirection: 'column',
        alignItems: 'stretch',
      }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {(availableBlockTypes ?? CONVERTIBLE_BLOCK_TYPES).map((type) => (
        <button
          key={type}
          type="button"
          role="menuitemradio"
          aria-checked={type === current}
          className="dl-format-panel-option"
          data-testid={`dl-format-panel-${type}`}
          data-selected={type === current ? '' : undefined}
          onClick={() => convert(type)}
        >
          {blockTypeLabel(type)}
        </button>
      ))}
    </div>
  )
}

export function FormatPanel({ editor, scoped = false }: { editor: Editor | null; scoped?: boolean }) {
  const [menu, setMenu] = useState<MenuState | null>(null)
  const Injected = useScriptComponents().formatPanel
  const PanelContent = Injected ?? DefaultFormatPanel

  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const onFormatMenu = (event: Event) => {
      const detail = (event as CustomEvent<FormatMenuEventDetail>).detail
      const node = detail && editor.state.doc.nodeAt(detail.pos)
      if (!node || (scoped && node.type.name === 'sceneHeading')) return
      setMenu({ blockId: detail.blockId, pos: detail.pos, anchor: detail.anchor })
      dom.dispatchEvent(
        new CustomEvent(BLOCK_FORMAT_MENU_STATE_EVENT, {
          detail: { open: true, pos: detail.pos },
        }),
      )
    }
    dom.addEventListener(BLOCK_FORMAT_MENU_EVENT, onFormatMenu)
    return () => {
      dom.removeEventListener(BLOCK_FORMAT_MENU_EVENT, onFormatMenu)
    }
  }, [editor, scoped])

  if (!editor || !editor.isEditable || !menu) return null
  const pos = resolveBlockPos(editor, menu.blockId, menu.pos)
  const node = pos === null ? null : editor.state.doc.nodeAt(pos)
  if (!node || !(CONVERTIBLE_BLOCK_TYPES as readonly string[]).includes(node.type.name)) {
    return null
  }
  const current = node.type.name as ConvertibleBlockType
  const closeMenu = () => {
    editor.view.dom.dispatchEvent(
      new CustomEvent(BLOCK_FORMAT_MENU_STATE_EVENT, {
        detail: { open: false, pos: menu.pos },
      }),
    )
    setMenu(null)
    editor.view.focus()
  }

  return (
    <PanelContent
      editor={editor}
      blockId={menu.blockId}
      blockText={node.textContent}
      blockTypes={[current]}
      availableBlockTypes={scoped ? SCENE_BODY_TYPES : CONVERTIBLE_BLOCK_TYPES}
      current={current}
      remove={() => {
        const currentPos = resolveBlockPos(editor, menu.blockId, menu.pos)
        const currentNode = currentPos === null ? null : editor.state.doc.nodeAt(currentPos)
        if (currentPos === null || !currentNode) {
          closeMenu()
          return
        }
        closeMenu()
        editor.commands.deleteRange({
          from: currentPos,
          to: currentPos + currentNode.nodeSize,
        })
      }}
      open
      anchor={menu.anchor}
      onOpenChange={(open) => {
        if (!open) closeMenu()
      }}
      convert={(type) => {
        const currentPos = resolveBlockPos(editor, menu.blockId, menu.pos)
        if (currentPos === null) {
          closeMenu()
          return
        }
        editor.commands.setTextSelection(currentPos + 1)
        editor.commands.convertBlocksToFormat(type)
        closeMenu()
      }}
    />
  )
}
