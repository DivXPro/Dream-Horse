import { useEffect, useRef, useState } from 'react'
import { computePosition, flip, offset, shift } from '@floating-ui/dom'
import {
  CaretDown,
  Check,
  ListBullets,
  ListNumbers,
  Minus,
  Quotes,
  TextB,
  TextH,
  TextItalic,
} from '@phosphor-icons/react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import Paragraph from '@tiptap/extension-paragraph'
import Text from '@tiptap/extension-text'
import Heading from '@tiptap/extension-heading'
import HardBreak from '@tiptap/extension-hard-break'
import Blockquote from '@tiptap/extension-blockquote'
import HorizontalRule from '@tiptap/extension-horizontal-rule'
import Bold from '@tiptap/extension-bold'
import Italic from '@tiptap/extension-italic'
import { BulletList, ListItem, OrderedList } from '@tiptap/extension-list'
import { Placeholder, UndoRedo } from '@tiptap/extensions'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTranslation } from '../i18n/index.js'
import { markdownToOutlineDoc, outlineDocToMarkdown } from './outline-markdown.js'

const EXTENSIONS = [
  Document,
  Text,
  Paragraph,
  Heading.configure({ levels: [1, 2, 3] }),
  HardBreak,
  Blockquote,
  HorizontalRule,
  ListItem,
  BulletList,
  OrderedList,
  Bold,
  Italic,
  UndoRedo,
]

export function OutlineMarkdownEditor({
  value,
  onChange,
  onBlur,
  sourceMode,
  onEditorReady,
  documentTitle,
}: {
  value: string
  onChange: (value: string) => void
  onBlur: () => void
  sourceMode: boolean
  onEditorReady?: (editor: Editor) => void
  documentTitle?: string
}) {
  const { t } = useTranslation()
  const [selectionVersion, setSelectionVersion] = useState(0)
  const [formatMenuOpen, setFormatMenuOpen] = useState(false)
  const [, refreshToolbar] = useState(0)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const formatMenuOpenRef = useRef(false)
  formatMenuOpenRef.current = formatMenuOpen
  const sourceValue = useRef(value)
  const onChangeRef = useRef(onChange)
  const onBlurRef = useRef(onBlur)
  onChangeRef.current = onChange
  onBlurRef.current = onBlur
  const editor = useEditor({
    extensions: [
      ...EXTENSIONS,
      Placeholder.configure({ placeholder: t('outline.series.synopsisPlaceholder') }),
    ],
    content: markdownToOutlineDoc(value),
    editorProps: {
      attributes: {
        class: 'outline-markdown-editor',
        role: 'textbox',
        'aria-label': t('outline.series.synopsis'),
        'aria-multiline': 'true',
      },
    },
    onUpdate: ({ editor }) => onChangeRef.current(outlineDocToMarkdown(editor.getJSON())),
    onBlur: ({ event }) => {
      const next = (event as FocusEvent).relatedTarget
      if (next instanceof Node && toolbarRef.current?.contains(next)) return
      onBlurRef.current()
    },
  })

  useEffect(() => {
    if (editor) onEditorReady?.(editor)
  }, [editor, onEditorReady])

  useEffect(() => {
    sourceValue.current = value
  }, [value])

  useEffect(() => {
    if (!editor || sourceMode) return
    const current = outlineDocToMarkdown(editor.getJSON())
    if (current !== sourceValue.current) {
      editor.commands.setContent(markdownToOutlineDoc(sourceValue.current), { emitUpdate: false })
    }
  }, [editor, sourceMode])

  useEffect(() => {
    if (!editor) return
    const update = () => {
      setSelectionVersion((value) => value + 1)
      refreshToolbar((value) => value + 1)
    }
    const close = ({ event }: { event: FocusEvent }) => {
      if (formatMenuOpenRef.current) return
      const next = event.relatedTarget
      if (next instanceof Node && toolbarRef.current?.contains(next)) return
      setSelectionVersion((value) => value + 1)
    }
    editor.on('selectionUpdate', update)
    editor.on('transaction', update)
    editor.on('focus', update)
    editor.on('blur', close)
    const onFocusIn = (event: FocusEvent) => {
      setSelectionVersion((value) => value + 1)
    }
    document.addEventListener('focusin', onFocusIn)
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    return () => {
      editor.off('selectionUpdate', update)
      editor.off('transaction', update)
      editor.off('focus', update)
      editor.off('blur', close)
      document.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
    }
  }, [editor])

  useEffect(() => {
    if (!editor || editor.state.selection.empty || sourceMode || !toolbarRef.current) return
    const updatePosition = () => {
      const { from, to, empty } = editor.state.selection
      if (empty || !toolbarRef.current) return
      const boundary = editor.view.dom.closest<HTMLElement>('[data-testid^="series-outline-"]')?.getBoundingClientRect()
      const start = editor.view.coordsAtPos(from)
      const end = editor.view.coordsAtPos(to)
      void computePosition(
        {
          getBoundingClientRect: () => new DOMRect(start.left, start.top, Math.max(0, end.left - start.left), end.bottom - start.top),
        },
        toolbarRef.current,
        {
          placement: 'top',
          strategy: 'fixed',
          middleware: [
            offset(8),
            flip({ fallbackPlacements: ['bottom'], ...(boundary ? { boundary } : {}) }),
            shift({ padding: 8, ...(boundary ? { boundary } : {}) }),
          ],
        },
      ).then(({ x, y }) => {
        if (!toolbarRef.current) return
        toolbarRef.current.style.left = `${x}px`
        toolbarRef.current.style.top = `${y}px`
        toolbarRef.current.dataset.positioned = 'true'
      })
    }
    updatePosition()
    window.addEventListener('scroll', updatePosition, true)
    window.addEventListener('resize', updatePosition)
    return () => {
      window.removeEventListener('scroll', updatePosition, true)
      window.removeEventListener('resize', updatePosition)
    }
  }, [editor, selectionVersion, sourceMode])

  const activeElement = document.activeElement
  const toolbarFocused = activeElement instanceof Node && toolbarRef.current?.contains(activeElement)
  const showToolbar = !sourceMode && !editor?.state.selection.empty &&
    (editor?.isFocused || toolbarFocused || formatMenuOpen)

  const paragraphTypes = editor ? [
    { level: null as 1 | 2 | 3 | null, label: t('outline.series.toolbar.paragraph'), active: !editor.isActive('heading') },
    { level: 1 as const, label: t('outline.series.toolbar.heading1'), active: editor.isActive('heading', { level: 1 }) },
    { level: 2 as const, label: t('outline.series.toolbar.heading2'), active: editor.isActive('heading', { level: 2 }) },
    { level: 3 as const, label: t('outline.series.toolbar.heading3'), active: editor.isActive('heading', { level: 3 }) },
  ] : []
  const currentParagraphType = paragraphTypes.find((type) => type.active) ?? paragraphTypes[0]
  const setBlockType = (level: 1 | 2 | 3 | null) => {
    if (!editor) return
    const chain = editor.chain().focus()
    if (editor.isActive('blockquote')) chain.lift('blockquote')
    if (level) chain.setHeading({ level }).run()
    else chain.setParagraph().run()
  }
  const toggleQuote = () => {
    if (!editor) return
    const chain = editor.chain().focus()
    if (editor.isActive('blockquote')) chain.lift('blockquote').run()
    else chain.setBlockquote().run()
  }
  const insertDivider = () => {
    if (!editor) return
    editor.chain().focus().setTextSelection(editor.state.selection.to).insertContent({ type: 'horizontalRule' }).run()
  }
  const tools = editor ? [
    { key: 'bold', label: t('outline.series.toolbar.bold'), icon: TextB, active: editor.isActive('bold'), run: () => editor.chain().focus().toggleBold().run() },
    { key: 'italic', label: t('outline.series.toolbar.italic'), icon: TextItalic, active: editor.isActive('italic'), run: () => editor.chain().focus().toggleItalic().run() },
    { key: 'quote', label: t('outline.series.toolbar.quote'), icon: Quotes, active: editor.isActive('blockquote'), run: toggleQuote },
    { key: 'divider', label: t('outline.series.toolbar.divider'), icon: Minus, active: false, run: insertDivider },
    { key: 'bullet', label: t('outline.series.toolbar.bullet'), icon: ListBullets, active: editor.isActive('bulletList'), run: () => editor.chain().focus().toggleBulletList().run() },
    { key: 'ordered', label: t('outline.series.toolbar.ordered'), icon: ListNumbers, active: editor.isActive('orderedList'), run: () => editor.chain().focus().toggleOrderedList().run() },
  ] : []
  return (
    <div className="outline-paper dl-script-editor dl-format-asian" data-testid="outline-paper">
      <div className="dl-paper">
        {documentTitle && (
          <div
            className="outline-document-title"
            contentEditable={false}
            data-testid="outline-document-title"
          >
            {documentTitle}
          </div>
        )}
        {sourceMode ? (
          <textarea
            value={value}
            aria-label={t('outline.series.markdownSource')}
            onChange={(event) => onChange(event.target.value)}
            onBlur={() => onBlur()}
            spellCheck={false}
            className="outline-markdown-source"
          />
        ) : (
          <EditorContent editor={editor} />
        )}
      </div>
      {showToolbar && (
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label={t('outline.series.toolbar.label')}
          data-testid="outline-selection-toolbar"
          className="outline-selection-toolbar"
          onMouseDown={(event) => event.preventDefault()}
        >
          <DropdownMenu
            open={formatMenuOpen}
            modal={false}
            onOpenChange={(open, eventDetails) => {
              formatMenuOpenRef.current = open
              setFormatMenuOpen(open)
              if (open) {
                eventDetails.cancel()
                setSelectionVersion((value) => value + 1)
              }
            }}
          >
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="max-w-24 gap-1 px-2 text-xs"
                  aria-label={t('outline.series.toolbar.paragraphType')}
                >
                  <TextH />
                  <span className="truncate">{currentParagraphType?.label}</span>
                  <CaretDown />
                </Button>
              }
            />
            <DropdownMenuContent className="w-36" data-outline-format-menu>
              {paragraphTypes.map(({ level, label, active }) => (
                <DropdownMenuItem
                  key={level ?? 'paragraph'}
                  onClick={() => {
                    formatMenuOpenRef.current = false
                    setFormatMenuOpen(false)
                    setBlockType(level)
                  }}
                >
                  <span className="flex-1">{label}</span>
                  {active && <Check />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="outline-toolbar-divider" aria-hidden="true" />
          {tools.map(({ key, label, icon: Icon, active, run }) => (
            <Button key={key} type="button" size="icon-sm" variant="ghost" aria-label={label} aria-pressed={active} title={label} onClick={run}>
              <Icon weight={active ? 'bold' : 'regular'} />
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}
