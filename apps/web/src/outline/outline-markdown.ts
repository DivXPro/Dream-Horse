import type { JSONContent } from '@tiptap/core'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { toMarkdown } from 'mdast-util-to-markdown'
import type { Content, RootContent } from 'mdast'

function inlineJson(node: Content): JSONContent[] {
  switch (node.type) {
    case 'text':
      return node.value ? [{ type: 'text', text: node.value }] : []
    case 'strong':
      return node.children.flatMap(inlineJson).map((child) => ({
        ...child,
        marks: [...(child.marks ?? []), { type: 'bold' }],
      }))
    case 'emphasis':
      return node.children.flatMap(inlineJson).map((child) => ({
        ...child,
        marks: [...(child.marks ?? []), { type: 'italic' }],
      }))
    case 'break':
      return [{ type: 'hardBreak' }]
    default:
      return 'value' in node && typeof node.value === 'string'
        ? [{ type: 'text', text: node.value }]
        : 'children' in node
          ? node.children.flatMap(inlineJson)
          : []
  }
}

export function markdownToOutlineDoc(markdown: string): JSONContent {
  const ast = fromMarkdown(markdown)
  const content: JSONContent[] = []
  for (const node of ast.children) {
    if (node.type === 'heading') {
      content.push({
        type: 'heading',
        attrs: { level: Math.min(3, node.depth) },
        content: node.children.flatMap(inlineJson),
      })
    } else if (node.type === 'blockquote') {
      content.push({
        type: 'blockquote',
        content: node.children.map((child) => child.type === 'paragraph'
          ? { type: 'paragraph', content: child.children.flatMap(inlineJson) }
          : { type: 'paragraph', content: [{ type: 'text', text: toMarkdown(child).trimEnd() }] }),
      })
    } else if (node.type === 'thematicBreak') {
      content.push({ type: 'horizontalRule' })
    } else if (node.type === 'paragraph') {
      content.push({ type: 'paragraph', content: node.children.flatMap(inlineJson) })
    } else if (node.type === 'list') {
      content.push({
        type: node.ordered ? 'orderedList' : 'bulletList',
        ...(node.ordered ? { attrs: { start: node.start ?? 1 } } : {}),
        content: node.children.map((item) => ({
          type: 'listItem',
          content: item.children.map((child) => child.type === 'paragraph'
            ? { type: 'paragraph', content: child.children.flatMap(inlineJson) }
            : { type: 'paragraph', content: [{ type: 'text', text: toMarkdown(child).trimEnd() }] }),
        })),
      })
    } else {
      content.push({
        type: 'paragraph',
        content: [{ type: 'text', text: toMarkdown(node as RootContent).trimEnd() }],
      })
    }
  }
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}

function textMarkdown(node: JSONContent): string {
  return (node.content ?? []).map((child) => {
    if (child.type === 'hardBreak') return '  \n'
    if (child.type !== 'text') return ''
    let text = child.text ?? ''
    for (const mark of child.marks ?? []) {
      if (mark.type === 'bold') text = `**${text}**`
      if (mark.type === 'italic') text = `*${text}*`
    }
    return text
  }).join('')
}

export function outlineDocToMarkdown(doc: JSONContent): string {
  return (doc.content ?? []).map((node) => {
    if (node.type === 'heading') return `${'#'.repeat(node.attrs?.level ?? 2)} ${textMarkdown(node)}`
    if (node.type === 'paragraph') return textMarkdown(node)
    if (node.type === 'blockquote') {
      return (node.content ?? [])
        .map(textMarkdown)
        .join('\n\n')
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
    }
    if (node.type === 'horizontalRule') return '---'
    if (node.type === 'bulletList' || node.type === 'orderedList') {
      return (node.content ?? []).map((item, index) => {
        const lines = (item.content ?? []).map(textMarkdown).join('\n\n')
        const marker = node.type === 'orderedList' ? `${index + (node.attrs?.start ?? 1)}.` : '-'
        return `${marker} ${lines.replaceAll('\n', '\n  ')}`
      }).join('\n')
    }
    return ''
  }).join('\n\n')
}
