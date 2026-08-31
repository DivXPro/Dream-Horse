import { useEffect } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import { Node as TiptapNode } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import { Placeholder } from '@tiptap/extensions'
import { CharacterMention, CharacterMentionSuggestion } from '@dreamloom/script-react'
import type { EntityDictionary, InlineMention } from '@dreamloom/script-core'

// @tiptap/core does not export Document/Paragraph/Text and the extension-*
// packages are not dependencies of this app, so the minimal host schema for a
// shot description (one prose paragraph + inline mention atoms) is defined
// inline — the same pattern as the script-react mention tests.
const PlainDocument = TiptapNode.create({ name: 'doc', topNode: true, content: 'block+' })
const PlainParagraph = TiptapNode.create({
  name: 'paragraph',
  group: 'block',
  content: 'inline*',
  parseHTML: () => [{ tag: 'p' }],
  renderHTML: () => ['p', 0],
})
const PlainText = TiptapNode.create({ name: 'text', group: 'inline' })

export type ShotDescriptionEditorProps = {
  description: string
  mentions: InlineMention[]
  dictionary: EntityDictionary
  onCommit(text: string, mentions: InlineMention[]): void
}

function buildContent(description: string, mentions: InlineMention[]): JSONContent {
  const sorted = [...mentions].sort((a, b) => a.index - b.index)
  const content: JSONContent[] = []
  let cursor = 0
  for (const mention of sorted) {
    if (mention.index > cursor) {
      content.push({ type: 'text', text: description.slice(cursor, mention.index) })
    }
    content.push({ type: 'characterMention', attrs: { characterId: mention.characterId } })
    cursor = mention.index
  }
  if (cursor < description.length) {
    content.push({ type: 'text', text: description.slice(cursor) })
  }
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content }],
  }
}

/** Walk the Tiptap JSON and rebuild plain text + UTF-16 mention offsets. */
function extractContent(doc: JSONContent): { text: string; mentions: InlineMention[] } {
  const mentions: InlineMention[] = []
  let text = ''
  const walk = (node: JSONContent) => {
    if (node.type === 'text') {
      text += node.text ?? ''
    } else if (node.type === 'characterMention') {
      const characterId = node.attrs?.characterId as string | undefined
      if (characterId) {
        mentions.push({ characterId, index: text.length })
      }
    } else if (node.content) {
      for (const child of node.content) {
        walk(child)
      }
    }
  }
  walk(doc)
  return { text, mentions }
}

export function ShotDescriptionEditor({
  description,
  mentions,
  dictionary,
  onCommit,
}: ShotDescriptionEditorProps) {
  const editor = useEditor({
    extensions: [
      PlainDocument,
      PlainParagraph,
      PlainText,
      CharacterMention,
      CharacterMentionSuggestion,
      Placeholder.configure({
        placeholder: '填写镜头描述…',
        showOnlyWhenEditable: false,
      }),
    ],
    content: buildContent(description, mentions),
    editorProps: {
      attributes: {
        class: 'shot-description-editor',
        role: 'textbox',
        'aria-multiline': 'true',
      },
    },
    onBlur: () => {
      if (!editor) return
      const { text, mentions: next } = extractContent(editor.getJSON())
      onCommit(text, next)
    },
  })

  // CharacterMention/Suggestion resolve names and picker items through the
  // dictionary on this well-known extension-storage key.
  useEffect(() => {
    if (!editor) return
    ;(editor.extensionStorage as unknown as Record<string, unknown>).scriptSessionBridge = { dictionary }
  }, [editor, dictionary])

  return <EditorContent editor={editor} />
}
