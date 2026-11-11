import { useEffect, useState } from 'react'
import type { ComponentType } from 'react'
import type { Editor } from '@tiptap/core'
import { CONVERTIBLE_BLOCK_TYPES, blockTypeLabel } from '../extensions/block-convert.js'
import type { ConvertibleBlockType } from '../extensions/block-convert.js'
import { BLOCK_FORMAT_MENU_EVENT } from '../extensions/block-drag-handle.js'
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
  blockTypes: readonly ConvertibleBlockType[]
  current: ConvertibleBlockType | null
  convert: (target: ConvertibleBlockType) => void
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

function DefaultFormatPanel({ open, anchor, current, convert }: FormatPanelProps) {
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
      {CONVERTIBLE_BLOCK_TYPES.map((type) => (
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

export function FormatPanel({ editor }: { editor: Editor | null }) {
  const [menu, setMenu] = useState<MenuState | null>(null)
  const Injected = useScriptComponents().formatPanel
  const PanelContent = Injected ?? DefaultFormatPanel

  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const onFormatMenu = (event: Event) => {
      const detail = (event as CustomEvent<FormatMenuEventDetail>).detail
      if (!detail || !editor.state.doc.nodeAt(detail.pos)) return
      setMenu({ blockId: detail.blockId, pos: detail.pos, anchor: detail.anchor })
    }
    dom.addEventListener(BLOCK_FORMAT_MENU_EVENT, onFormatMenu)
    return () => {
      dom.removeEventListener(BLOCK_FORMAT_MENU_EVENT, onFormatMenu)
    }
  }, [editor])

  if (!editor || !editor.isEditable || !menu) return null
  const node = editor.state.doc.nodeAt(menu.pos)
  if (!node || !(CONVERTIBLE_BLOCK_TYPES as readonly string[]).includes(node.type.name)) {
    return null
  }
  const current = node.type.name as ConvertibleBlockType
  const closeMenu = () => {
    setMenu(null)
    editor.view.dom.focus({ preventScroll: true })
  }

  return (
    <PanelContent
      editor={editor}
      blockTypes={[current]}
      current={current}
      open
      anchor={menu.anchor}
      onOpenChange={(open) => {
        if (!open) closeMenu()
      }}
      convert={(type) => {
        let pos = menu.pos
        if (menu.blockId) {
          let found: number | undefined
          editor.state.doc.descendants((candidate, candidatePos) => {
            if (found !== undefined) return false
            if (candidate.attrs.blockId === menu.blockId) {
              found = candidatePos
              return false
            }
            return true
          })
          if (found === undefined) {
            closeMenu()
            return
          }
          pos = found
        }
        editor.commands.setTextSelection(pos + 1)
        editor.commands.convertBlocksToFormat(type)
        closeMenu()
      }}
    />
  )
}
