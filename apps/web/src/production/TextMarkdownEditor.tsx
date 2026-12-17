import { useLayoutEffect, useRef, useState, type Ref } from 'react'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import Paragraph from '@tiptap/extension-paragraph'
import { TableKit } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import { MarkdownManager } from '@tiptap/markdown'
import { Fragment, Slice } from '@tiptap/pm/model'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { getI18n, useTranslation } from '@/i18n'

const extensions = [
  StarterKit.configure({ link: { openOnClick: false }, paragraph: false, trailingNode: false, underline: false }),
  Paragraph.extend({
    parseMarkdown(token, helpers) {
      const tokens = token.tokens ?? []
      if (tokens.length === 1 && tokens[0]?.type === 'image') {
        return helpers.createNode('paragraph', undefined, helpers.parseInline(tokens))
      }
      return Paragraph.config.parseMarkdown?.(token, helpers) ?? []
    },
  }),
  Image.configure({ inline: true }),
  TaskList,
  TaskItem.configure({
    nested: true,
    a11y: { checkboxLabel: (node) => node.textContent.trim() || getI18n().t('production.nodes.markdownTask') },
  }),
  TableKit,
]
const markdown = new MarkdownManager({ extensions })

function markdownDocument(value: string) {
  const doc = markdown.parse(value)
  return doc.content?.length ? doc : { type: 'doc', content: [{ type: 'paragraph' }] }
}

export function TextMarkdownEditor({ value, onChange, onBlur, className, ref }: {
  value: string
  onChange(value: string): void
  onBlur?: () => void
  className: string
  ref?: Ref<HTMLDivElement>
}) {
  const { t } = useTranslation()
  const editorValue = useRef(value)
  const [initialContent] = useState(() => markdownDocument(value))
  const editor = useEditor({
    extensions: [
      ...extensions,
      Placeholder.configure({ placeholder: t('production.nodes.textPlaceholder') }),
    ],
    content: initialContent,
    editorProps: {
      attributes: {
        class: 'text-node-markdown',
        role: 'textbox',
        'aria-label': t('production.nodes.textContent'),
        'aria-multiline': 'true',
      },
      clipboardTextParser: (text, context, plain, view) => {
        const { schema } = view.state
        if (plain) {
          const marks = context.marks()
          const paragraphs = text.split(/(?:\r\n?|\n)+/).map((line) =>
            schema.nodes.paragraph!.create(null, line ? schema.text(line, marks) : null),
          )
          return Slice.maxOpen(Fragment.fromArray(paragraphs))
        }
        const doc = schema.nodeFromJSON(markdownDocument(text))
        return Slice.maxOpen(doc.content)
      },
    },
    onUpdate: ({ editor }) => {
      const next = markdown.serialize(editor.getJSON())
      if (editorValue.current === next) return
      editorValue.current = next
      onChange(next)
    },
    onBlur: () => onBlur?.(),
  })

  useLayoutEffect(() => {
    if (!editor || editorValue.current === value) return
    editorValue.current = value
    editor.chain()
      .setMeta('addToHistory', false)
      .setContent(markdownDocument(value), { emitUpdate: false })
      .run()
  }, [editor, value])

  return <div ref={ref} className={className}><EditorContent editor={editor} className="flex min-h-full flex-col" /></div>
}
