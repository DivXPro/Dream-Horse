import { useEffect, useLayoutEffect, useRef } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import { Extension, Node as TiptapNode } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import { Plugin, PluginKey, NodeSelection, TextSelection } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Placeholder, UndoRedo } from '@tiptap/extensions'
import { CharacterMention, CharacterMentionSuggestion, PropMention, mentionSuggestionPluginKey } from '@dreamloom/script-react'
import type { EntityDictionary, InlineMention } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n/index.js'
import { DialogueHighlight } from './dialogue-highlight.js'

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

// ─── 段末 mention 光标守护 ──────────────────────────────────────────────────
//
// Chromium 在"块末尾紧跟不可编辑内联原子"的位置画不出正确光标——没有可编辑
// 文本节点托管时，光标参照物是 tag 自身的盒子，画进 tag 边线内。给每个段落
// 末尾的 mention 原子补一个零宽空格（ZWSP）文本节点，光标就始终落在真实文
// 本里（与选人命令追加尾随空格是同一机制）。宿主字符在提交时被剥离，绝不进
// 入存储的 description。
const CARET_HOST = '\uFEFF'

function isInlineMentionNode(node: { type: { name: string } } | null | undefined): boolean {
  return node?.type.name === 'characterMention' || node?.type.name === 'propMention'
}

/**
 * 计算一份修复事务（无修复返回 null）：
 * - 段落末尾是 mention 原子 → 在其后插入宿主 ZWSP；
 * - 任何不满足"紧跟 mention 且是段落最后一个子节点、独占一个文本节点"的
 *   ZWSP（被越过的、孤立的、粘贴进来的）→ 逐个字符移除。
 * 该函数是幂等的，appendTransaction 因此对自身产生的修复事务直接返回 null。
 */
function computeCaretHostFix(state: EditorState): Transaction | null {
  const removals: Array<{ from: number; to: number }> = []
  const insertions: number[] = []
  state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const contentStart = pos + 1
    node.forEach((child, offset, index) => {
      if (!child.isText || !child.text?.includes(CARET_HOST)) return
      const valid =
        index === node.childCount - 1 &&
        child.text === CARET_HOST &&
        isInlineMentionNode(node.child(index - 1))
      if (valid) return
      const text = child.text ?? ''
      for (let i = 0; i < text.length; i++) {
        if (text[i] === CARET_HOST) {
          removals.push({ from: contentStart + offset + i, to: contentStart + offset + i + 1 })
        }
      }
    })
    if (isInlineMentionNode(node.lastChild)) {
      insertions.push(contentStart + node.content.size)
    }
    return true
  })
  if (!removals.length && !insertions.length) return null

  const tr = state.tr
  // 坐标都基于传入的 state；从高到低应用，保证后续坐标仍然有效。
  const ops = [
    ...removals.map((range) => ({
      position: range.from,
      apply: () => tr.delete(range.from, range.to),
    })),
    ...insertions.map((position) => ({
      position,
      apply: () => tr.insertText(CARET_HOST, position),
    })),
  ].sort((a, b) => b.position - a.position)
  for (const op of ops) op.apply()

  // 光标恰好位于插入点（例如用户退格删掉了 tag 后面的空格）时，把光标移到
  // 宿主字符之后——否则它仍然画在 tag 边线里。
  if (state.selection.empty && insertions.includes(state.selection.anchor)) {
    tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(state.selection.anchor, 1)))
  }
  tr.setMeta('addToHistory', false)
  return tr
}

const TrailingMentionCaretGuard = Extension.create({
  name: 'trailingMentionCaretGuard',
  // 高优先级：Backspace 快捷键要先于 core keymap 处理。
  priority: 1000,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('trailingMentionCaretGuard'),
        appendTransaction: (transactions, _oldState, state) => {
          if (!transactions.some((tr) => tr.docChanged)) return null
          return computeCaretHostFix(state)
        },
      }),
    ]
  },

  onCreate() {
    // appendTransaction 只在事务时触发；初始内容（buildContent 播种）也要修。
    const tr = computeCaretHostFix(this.editor.state)
    if (tr) this.editor.view.dispatch(tr)
  },

  addKeyboardShortcuts() {
    return {
      // 光标紧跟在带宿主的段末 mention 之后时，Backspace 一次删除整个 tag
      // 连同宿主（原子式删除），避免"第一次退格看似没反应"。
      Backspace: ({ editor }) => {
        const { state } = editor
        const { selection } = state
        if (!selection.empty) return false
        const { $from } = selection
        if (state.doc.textBetween($from.pos - 1, $from.pos, '\0', '\0') !== CARET_HOST) {
          return false
        }
        // 找到终点恰好是宿主字符起点的 mention 原子。
        const atoms: Array<{ offset: number; type: string }> = []
        $from.parent.forEach((child, offset) => {
          if (offset + child.nodeSize === $from.parentOffset - 1 && isInlineMentionNode(child)) {
            atoms.push({ offset, type: child.type.name })
          }
        })
        const atom = atoms[0]
        if (!atom) return false
        const from = $from.start() + atom.offset
        if (atom.type === 'propMention') {
          // Props follow the screenplay editor's two-stage deletion: select
          // the atom first; core deleteSelection removes it on the next key.
          editor.view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, from)))
        } else {
          // Preserve the existing character behavior: one key deletes atom+host.
          editor.view.dispatch(state.tr.delete(from, $from.pos))
        }
        return true
      },
    }
  },
})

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
    content.push(
      'characterId' in mention
        ? { type: 'characterMention', attrs: { characterId: mention.characterId } }
        : {
            type: 'propMention',
            attrs: { propId: mention.propId, name: mention.name },
          },
    )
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
      // 剥离光标宿主 ZWSP——它只为光标存在，永远不是内容。
      text += (node.text ?? '').replaceAll(CARET_HOST, '')
    } else if (node.type === 'hardBreak') {
      // A '\n' counts as a normal text character; atoms contribute zero.
      text += '\n'
    } else if (node.type === 'characterMention') {
      const characterId = node.attrs?.characterId as string | undefined
      if (characterId) {
        mentions.push({ characterId, index: text.length })
      }
    } else if (node.type === 'propMention') {
      const propId = node.attrs?.propId as string | undefined
      const name = node.attrs?.name
      if (propId && typeof name === 'string') {
        mentions.push({ propId, name, index: text.length })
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
  const { t } = useTranslation()
  const content = buildContent(description, mentions)
  const contentKey = JSON.stringify(content)
  const previousContentKey = useRef(contentKey)
  const editor = useEditor({
    extensions: [
      PlainDocument,
      PlainParagraph,
      PlainText,
      PlainHardBreak,
      DialogueHighlight,
      CharacterMention,
      PropMention,
      CharacterMentionSuggestion,
      UndoRedo,
      TrailingMentionCaretGuard,
      Placeholder.configure({
        placeholder: t('storyboard.editor.placeholder'),
        showOnlyWhenEditable: false,
      }),
    ],
    content,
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
    onBlur: ({ editor }) => {
      if (previousContentKey.current !== contentKey) return
      const { text, mentions: next } = extractContent(editor.getJSON())
      if (JSON.stringify(buildContent(text, next)) === contentKey) return
      onCommit(text, next)
    },
  })

  useLayoutEffect(() => {
    if (!editor || previousContentKey.current === contentKey) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || editor.isDestroyed) return
      const current = extractContent(editor.getJSON())
      if (JSON.stringify(buildContent(current.text, current.mentions)) !== contentKey) {
        editor.chain()
          .setMeta('addToHistory', false)
          .setContent(content, { emitUpdate: false })
          .run()
      }
      previousContentKey.current = contentKey
    })
    return () => { cancelled = true }
  }, [editor, content, contentKey])

  // CharacterMention/Suggestion resolve names and picker items through the
  // dictionary on this well-known extension-storage key.
  useEffect(() => {
    if (!editor) return
    ;(editor.extensionStorage as unknown as Record<string, unknown>).scriptSessionBridge = { dictionary }
  }, [editor, dictionary])

  return <EditorContent editor={editor} />
}
