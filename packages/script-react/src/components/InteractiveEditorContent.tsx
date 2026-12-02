import { useCallback, useContext, useEffect, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react'
import type { Editor } from '@tiptap/core'
import { Popover } from '@base-ui/react/popover'
import { EditorContent, useEditorState } from '@tiptap/react'
import { NodeSelection } from '@tiptap/pm/state'
import { isInteractiveBlock } from '@dreamloom/script-core'
import type { BlockId } from '@dreamloom/script-core'
import { InteractiveNavigationContext } from '../editor/interactive-navigation.js'
import { choiceGroupAt, interactiveLine } from '../extensions/interactive-commands.js'
import type { InteractiveWritingCommand } from '../extensions/interactive-commands.js'
import { interactiveStructure } from '../extensions/interactive-structure.js'
import { getScriptLanguage, tEditor, useScriptLanguage } from '../i18n/index.js'
import { InteractivePanel } from './InteractivePanel.js'
import type { InteractionPanel } from './InteractivePanel.js'

const writingCommands = [
  { kind: 'choiceGroup', zh: '选择', en: 'choice' },
  { kind: 'choiceOption', zh: '选项', en: 'option', needsGroup: true },
  { kind: 'choiceJoin', zh: '汇合', en: 'join', needsGroup: true },
  { kind: 'jump', zh: '跳转', en: 'jump' },
  { kind: 'interactiveEnd', zh: '结局', en: 'end' },
] as const

function availableCommands(line: ReturnType<typeof interactiveLine>) {
  return line ? writingCommands.filter(({ kind, zh, en, ...command }) =>
    (!('needsGroup' in command) || line.groupId) &&
    [zh, en, tEditor(`interaction.${kind}`).toLowerCase()].some((word) => word.startsWith(line.query)),
  ) : []
}

export function InteractiveEditorContent({ editor, interactive, editable, paperClassName, paperStyle }: {
  editor: Editor
  interactive: boolean
  editable: boolean
  paperClassName?: string | undefined
  paperStyle?: CSSProperties | undefined
}) {
  const navigation = useContext(InteractiveNavigationContext)
  useScriptLanguage()
  const [focused, setFocused] = useState(false)
  const [highlight, setHighlight] = useState<{ line: string; index: number } | null>(null)
  const [dismissed, setDismissed] = useState('')
  const [panel, setPanel] = useState<InteractionPanel | null>(null)
  const line = useEditorState({
    editor,
    selector: ({ editor: current }) => interactive && editable ? interactiveLine(current.state) : null,
  })
  const lineKey = line ? `${line.from}/${line.query}` : ''
  useEffect(() => {
    setDismissed((previous) => previous === lineKey ? previous : '')
  }, [lineKey])
  const matches = lineKey === dismissed ? [] : availableCommands(line)
  const activeIndex = highlight?.line === lineKey ? Math.min(highlight.index, Math.max(0, matches.length - 1)) : 0
  const slashAnchor = focused && matches.length && line && !panel ? editor.view.nodeDOM(line.from) : null
  const closePanel = useCallback((focusEditor = true) => {
    setPanel(null)
    if (focusEditor && !editor.isDestroyed) editor.view.focus()
  }, [editor])

  const openActions = (node: { type: { name: string }; attrs: Record<string, unknown> } | undefined, optionId?: BlockId) => {
    const type = node?.type.name
    const blockId = type === 'choiceJoin' && node?.attrs.groupId
      ? node.attrs.groupId as BlockId
      : type && (isInteractiveBlock(type) || (interactive && editable && type === 'sceneHeading'))
        ? node?.attrs.blockId as BlockId | undefined
        : optionId
    if (!blockId && !navigation?.back) return false
    setPanel({ kind: 'actions', blockId: blockId ?? null })
    return true
  }

  const write = (kind: InteractiveWritingCommand) => {
    if (!editor.commands.writeInteractiveLine(kind)) return
    setDismissed('')
    setHighlight(null)
    editor.view.focus()
    const { selection } = editor.state
    if (kind === 'jump' && selection instanceof NodeSelection && selection.node.type.name === 'jump') {
      setPanel({ kind: 'target', blockId: selection.node.attrs.blockId as BlockId })
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!editor.view.dom.contains(event.target as Node)) return
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || editor.view.composing) return
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      const { doc, selection } = editor.state
      const index = selection.$from.index(0)
      const row = interactiveStructure(doc).rows[index]
      const option = choiceGroupAt(doc, index)?.options.find((item) => item.start <= index && index < item.end)
      if (openActions(row?.node, option?.blockId)) {
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }
    if (!matches.length || panel || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'Enter') {
      write(matches[activeIndex]!.kind)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1
      setHighlight({ line: lineKey, index: (activeIndex + step + matches.length) % matches.length })
    } else if (event.key === 'Escape') {
      setDismissed(lineKey)
      setHighlight(null)
    } else {
      setDismissed('')
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element) || !editor.view.dom.contains(event.target)) return
    const row = (event.target as Element).closest<HTMLElement>('.dl-interaction-row[data-block-id]')
    if (!row?.dataset.blockId) return
    const { rows, byId } = interactiveStructure(editor.state.doc)
    if (openActions(rows[byId.get(row.dataset.blockId as BlockId) ?? -1]?.node)) event.preventDefault()
  }

  return (
    <>
      <div
        className={paperClassName ? `dl-paper ${paperClassName}` : 'dl-paper'}
        style={paperStyle}
        data-testid="dl-paper"
        onKeyDownCapture={onKeyDown}
        onContextMenu={onContextMenu}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      >
        <EditorContent editor={editor} />
      </div>
      {slashAnchor instanceof Element && (
        <Popover.Root open>
          <Popover.Portal>
            <Popover.Positioner anchor={slashAnchor} align="start" sideOffset={4} className="dl-interaction-positioner">
              <Popover.Popup
                role="listbox"
                aria-label={tEditor('interaction.commands')}
                initialFocus={false}
                finalFocus={false}
                className="dl-interaction-popup"
              >
                {matches.map(({ kind, zh, en }, index) => (
                  <button
                    type="button"
                    role="option"
                    key={kind}
                    tabIndex={-1}
                    aria-selected={index === activeIndex}
                    className="dl-interaction-menu-item dl-interaction-command"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => write(kind)}
                  >
                    <span>{tEditor(`interaction.${kind}`)}</span>
                    <kbd>/{getScriptLanguage() === 'zh-CN' ? zh : en}</kbd>
                  </button>
                ))}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
      {panel && <InteractivePanel editor={editor} panel={panel} setPanel={setPanel} close={closePanel} editable={editable} />}
    </>
  )
}
