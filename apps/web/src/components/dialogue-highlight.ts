import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const OPEN_QUOTE = '“'
const CLOSE_QUOTE = '”'
const DIALOGUE_CLASS = 'dl-dialogue-highlight'
const dialogueHighlightPluginKey = new PluginKey<DecorationSet>('dialogueHighlight')

type TextChar = {
  char: string
  from: number
  to: number
}

/**
 * 对白使用中文双引号标记:`“对白”`。装饰范围覆盖开引号到闭引号,
 * 未配对的引号不生成装饰。文本本身不写入任何标记。
 */
export function dialogueDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = []

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true

    const chars: TextChar[] = []
    node.forEach((child, offset) => {
      const childPos = pos + 1 + offset
      if (child.isText) {
        const text = child.text ?? ''
        for (let index = 0; index < text.length; index++) {
          chars.push({ char: text[index]!, from: childPos + index, to: childPos + index + 1 })
        }
      } else if (child.type.name === 'hardBreak') {
        chars.push({ char: '\n', from: childPos, to: childPos + child.nodeSize })
      }
    })

    let openIndex: number | null = null
    for (let index = 0; index < chars.length; index++) {
      const { char } = chars[index]!
      if (char === OPEN_QUOTE) {
        openIndex = index
        continue
      }
      if (char !== CLOSE_QUOTE || openIndex === null) continue

      const from = chars[openIndex]!.from
      const to = chars[index]!.to
      if (to > from) {
        decorations.push(Decoration.inline(from, to, { class: DIALOGUE_CLASS }))
      }
      openIndex = null
    }

    return false
  })

  return DecorationSet.create(doc, decorations)
}

/** 为富文本编辑器中的中文引号对白着色(含引号)。 */
export const DialogueHighlight = Extension.create({
  name: 'dialogueHighlight',

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: dialogueHighlightPluginKey,
        state: {
          init: (_config, { doc }) => dialogueDecorations(doc),
          apply: (tr, current) => (tr.docChanged ? dialogueDecorations(tr.doc) : current),
        },
        props: {
          decorations: (state) => dialogueHighlightPluginKey.getState(state) ?? null,
        },
      }),
    ]
  },
})
