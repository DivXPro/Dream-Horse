import { useEffect } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import { Node as TiptapNode } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import { Placeholder } from '@tiptap/extensions'
import { CharacterMention, CharacterMentionSuggestion, mentionSuggestionPluginKey } from '@dreamloom/script-react'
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
// Soft line break for multi-line descriptions: Shift+Enter inserts one,
// extractContent serializes it back to '\n'.
const PlainHardBreak = TiptapNode.create({
  name: 'hardBreak',
  inline: true,
  group: 'inline',
  atom: true,
  selectable: false,
  parseHTML: () => [{ tag: 'br' }],
  renderHTML: () => ['br'],
})

export type ShotDescriptionEditorProps = {
  description: string
  mentions: InlineMention[]
  dictionary: EntityDictionary
  onCommit(text: string, mentions: InlineMention[]): void
}

function buildContent(description: string, mentions: InlineMention[]): JSONContent {
  const sorted = [...mentions].sort((a, b) => a.index - b.index)
  const content: JSONContent[] = []
  // Newlines are hardBreak atoms (ProseMirror text nodes cannot hold '\n');
  // mention indexes count each '\n' as one normal text character.
  const pushText = (value: string) => {
    const lines = value.split('\n')
    lines.forEach((line, index) => {
      if (index > 0) content.push({ type: 'hardBreak' })
      if (line) content.push({ type: 'text', text: line })
    })
  }
  let cursor = 0
  for (const mention of sorted) {
    if (mention.index > cursor) {
      pushText(description.slice(cursor, mention.index))
    }
    content.push({ type: 'characterMention', attrs: { characterId: mention.characterId } })
    cursor = mention.index
  }
  if (cursor < description.length) {
    pushText(description.slice(cursor))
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
    } else if (node.type === 'hardBreak') {
      // A '\n' counts as a normal text character; atoms contribute zero.
      text += '\n'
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
  // Paste can split the description into multiple top-level paragraphs —
  // join them with '\n' so mention offsets stay consistent with buildContent.
  const blocks = doc.content ?? []
  blocks.forEach((block, index) => {
    if (index > 0) text += '\n'
    walk(block)
  })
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
      PlainHardBreak,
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
      handleKeyDown: (view, event) => {
        if (event.key !== 'Enter') return false
        // editorProps run before plugin props in ProseMirror, so defer
        // explicitly while the @-mention popup owns Enter (pick the
        // highlighted entry).
        const suggestion = mentionSuggestionPluginKey.getState(view.state) as
          | { active?: boolean }
          | undefined
        if (suggestion?.active) return false
        if (event.shiftKey) {
          // Shift+Enter: soft line break inside the description.
          view.dispatch(
            view.state.tr
              .replaceSelectionWith(view.state.schema.nodes.hardBreak!.create())
              .scrollIntoView(),
          )
          return true
        }
        // Plain Enter commits through the existing blur handler.
        view.dom.blur()
        return true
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
