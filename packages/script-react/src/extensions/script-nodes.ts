import { mergeAttributes, Node } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { ViewMutationRecord } from '@tiptap/pm/view'
import { ReactNodeViewRenderer } from '@tiptap/react'
import type { EntityDictionary, DramaSession } from '@dreamloom/script-core'
import { CharacterCueView } from './CharacterCueView.js'
import { SceneHeadingView } from './SceneHeadingView.js'
import { TransitionView } from './TransitionView.js'
import { CharacterMention } from './character-mention.js'
import { PropMention } from './prop-mention.js'
import { InteractiveNodes } from './interactive-nodes.js'

/**
 * `ignoreMutation` for the structured node views. The heading/cue views render
 * non-editable UI (segments, option editors) OUTSIDE the contentDOM. ProseMirror
 * still asks about DOM-selection records whose focus moved into those controls
 * (tiptap's default returns false for every `type: "selection"` record); when
 * the selection cannot be mapped into the doc, PM dispatches a spurious
 * selection transaction whose reconciliation REBUILDS the node views from the
 * changed position onward — instantly resetting their React editing state (a
 * freshly opened picker vanishes). Ignore every mutation that does not concern
 * the raw content; text editing inside the contentDOM keeps the default
 * handling.
 */
function ignoreNonContentMutation({ mutation }: { mutation: ViewMutationRecord }): boolean {
  const target = mutation.target
  const element = (
    target.nodeType === 3 ? target.parentElement : target
  ) as Element | null
  if (!(element instanceof Element)) return true
  // Attribute mutations on the contentDOM element itself: ignored, matching
  // tiptap's default.
  if (mutation.type === 'attributes' && element.hasAttribute('data-node-view-content-react')) {
    return true
  }
  // Anything inside the raw content (text edits, caret moves) is real input.
  if (element.closest('[data-node-view-content-react]')) return false
  return true
}

// The `text` node is required by ProseMirror for inline content.
export const ScriptText = Node.create({
  name: 'text',
  group: 'inline',
})

// Root document node. Its `nodeName` must match the Loro container's root
// (`script`) so the LoroSyncPlugin can rebuild the PM document.
export const ScriptDocument = Node.create({
  name: 'script',
  topNode: true,
  content: 'block+',
})

// Stable ID attributes are kept out of the default HTML attribute rendering
// (`rendered: false`) and instead emitted as `data-*` attributes so they
// survive an HTML round trip.

/**
 * 块间 margin 不折叠:每个顶层块都包一层 display:flow-root 的 wrapper
 * (BFC 隔离,相邻块间距 = 上下 margin 之和,不再取 max)。wrapper 只承担
 * 布局隔离,块元素本身(含 data-block-type / data-block-id)原样作为
 * contentDOM,parseHTML/renderHTML 与 DOM 查询契约不变。
 */
function flowRootBlockView(tag: string, dataType: string, sync?: (el: HTMLElement, node: PMNode) => void) {
  return ({ node: initialNode }: { node: PMNode }) => {
    const wrapper = document.createElement('div')
    wrapper.className = 'dl-block-flow'
    const content = document.createElement(tag)
    content.setAttribute('data-block-type', dataType)
    // PM 要求 contentDOM 必须已是 dom 的后代(内容渲染进 contentDOM,
    // 而不是由 PM 挂接),漏掉 append 会得到一个空 wrapper。
    wrapper.append(content)
    const syncAttributes = (node: PMNode) => {
      content.setAttribute('data-block-id', (node.attrs.blockId as string | null) ?? '')
      sync?.(content, node)
    }
    syncAttributes(initialNode)
    return {
      dom: wrapper,
      contentDOM: content,
      update(node: PMNode) {
        if (node.type.name !== dataType) return false
        syncAttributes(node)
        return true
      },
      ignoreMutation(mutation: ViewMutationRecord) {
        return mutation.type === 'attributes' && mutation.target === content
      },
    }
  }
}

function defineSimpleBlock(name: string, dataType: string, tag: string) {
  return Node.create({
    name,
    group: 'block',
    content: 'inline*',
    addAttributes() {
      return { blockId: { default: null, rendered: false } }
    },
    parseHTML() {
      return [
        {
          tag: `${tag}[data-block-type="${dataType}"]`,
          getAttrs: (el: HTMLElement | string) => ({
            blockId: (el as HTMLElement).getAttribute('data-block-id'),
          }),
        },
      ]
    },
    renderHTML({ node, HTMLAttributes }) {
      return [
        tag,
        mergeAttributes(HTMLAttributes, {
          'data-block-type': dataType,
          'data-block-id': node.attrs.blockId ?? '',
        }),
        0,
      ]
    },
    addNodeView() {
      return flowRootBlockView(tag, dataType)
    },
  })
}

export const SceneHeading = Node.create({
  name: 'sceneHeading',
  group: 'block',
  // Plain text only: inline atoms (character mentions) must never land in a
  // structured heading — they would corrupt the rebuilt heading text.
  content: 'text*',
  addAttributes() {
    return {
      blockId: { default: null, rendered: false },
      sceneId: { default: null, rendered: false },
      intExt: { default: 'INT', rendered: false },
      setId: { default: null, rendered: false },
      timeOfDay: { default: '', rendered: false },
      omitted: { default: false, rendered: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'h2[data-block-type="scene-heading"]',
        getAttrs: (el: HTMLElement | string) => ({
          blockId: (el as HTMLElement).getAttribute('data-block-id'),
          sceneId: (el as HTMLElement).getAttribute('data-scene-id'),
          intExt: (el as HTMLElement).getAttribute('data-int-ext'),
          setId: (el as HTMLElement).getAttribute('data-set-id'),
          timeOfDay: (el as HTMLElement).getAttribute('data-time-of-day'),
          omitted:
            (el as HTMLElement).getAttribute('data-omitted') === 'true' ||
            (el as HTMLElement).getAttribute('data-status') === 'omitted',
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'h2',
      mergeAttributes(HTMLAttributes, {
        'data-block-type': 'scene-heading',
        'data-block-id': node.attrs.blockId ?? '',
        'data-scene-id': node.attrs.sceneId ?? '',
        'data-int-ext': node.attrs.intExt ?? '',
        'data-set-id': node.attrs.setId ?? '',
        'data-time-of-day': node.attrs.timeOfDay ?? '',
        'data-omitted': node.attrs.omitted ? 'true' : 'false',
      }),
      0,
    ]
  },
  addNodeView() {
    const storage = this.editor.extensionStorage as unknown as Record<
      string,
      { session?: DramaSession; dictionary?: EntityDictionary }
    >
    const session = storage.scriptSessionBridge?.session
    if (!session) return null
    return ReactNodeViewRenderer(SceneHeadingView, {
      ignoreMutation: ignoreNonContentMutation,
    })
  },
})

export const Action = defineSimpleBlock('action', 'action', 'p')

export const CharacterCue = Node.create({
  name: 'characterCue',
  group: 'block',
  // Plain text only, same as the scene heading: the cue name is structured
  // data, not a place for inline mentions.
  content: 'text*',
  addAttributes() {
    return {
      blockId: { default: null, rendered: false },
      characterId: { default: null, rendered: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-block-type="character-cue"]',
        getAttrs: (el: HTMLElement | string) => ({
          blockId: (el as HTMLElement).getAttribute('data-block-id'),
          characterId: (el as HTMLElement).getAttribute('data-character-id'),
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-block-type': 'character-cue',
        'data-block-id': node.attrs.blockId ?? '',
        'data-character-id': node.attrs.characterId ?? '',
      }),
      0,
    ]
  },
  addNodeView() {
    const storage = this.editor.extensionStorage as unknown as Record<
      string,
      { session?: DramaSession; dictionary?: EntityDictionary }
    >
    const session = storage.scriptSessionBridge?.session
    if (!session) return null
    return ReactNodeViewRenderer(CharacterCueView, {
      ignoreMutation: ignoreNonContentMutation,
    })
  },
})

export const Parenthetical = defineSimpleBlock('parenthetical', 'parenthetical', 'p')
export const Dialogue = defineSimpleBlock('dialogue', 'dialogue', 'div')
export const Subtitle = defineSimpleBlock('subtitle', 'subtitle', 'p')

/**
 * Transition: text content only (legacy free text), `kind` is the structured
 * source of truth for blocks picked through the transition picker. See
 * TransitionView for the rendering/editing split.
 */
export const Transition = Node.create({
  name: 'transition',
  group: 'block',
  content: 'text*',
  addAttributes() {
    return {
      blockId: { default: null, rendered: false },
      kind: { default: null, rendered: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'p[data-block-type="transition"]',
        getAttrs: (el: HTMLElement | string) => ({
          blockId: (el as HTMLElement).getAttribute('data-block-id'),
          kind: (el as HTMLElement).getAttribute('data-kind') || null,
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'p',
      mergeAttributes(HTMLAttributes, {
        'data-block-type': 'transition',
        'data-block-id': node.attrs.blockId ?? '',
        ...(node.attrs.kind ? { 'data-kind': node.attrs.kind as string } : {}),
      }),
      0,
    ]
  },
  addNodeView() {
    const storage = this.editor.extensionStorage as unknown as Record<
      string,
      { session?: DramaSession; dictionary?: EntityDictionary }
    >
    const session = storage.scriptSessionBridge?.session
    if (!session) return null
    return ReactNodeViewRenderer(TransitionView, {
      ignoreMutation: ignoreNonContentMutation,
    })
  },
})

export const Note = Node.create({
  name: 'note',
  group: 'block',
  content: 'inline*',
  addAttributes() {
    return {
      blockId: { default: null, rendered: false },
      visibility: { default: 'normal', rendered: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-block-type="note"]',
        getAttrs: (el: HTMLElement | string) => ({
          blockId: (el as HTMLElement).getAttribute('data-block-id'),
          visibility: (el as HTMLElement).getAttribute('data-visibility'),
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-block-type': 'note',
        'data-block-id': node.attrs.blockId ?? '',
        'data-visibility': node.attrs.visibility ?? 'normal',
      }),
      0,
    ]
  },
  addNodeView() {
    return flowRootBlockView('div', 'note', (el, node) => {
      el.setAttribute('data-visibility', (node.attrs.visibility as string | null) ?? 'normal')
    })
  },
})

// 顺序即 schema 默认块契约:group 'block' 的首个类型会被 ProseMirror 的
// defaultBlockAt 当作「默认块」——createParagraphNear(base keymap 的 Enter
// 在 NodeSelection 上的落点)、splitBlock 的 deflt、空文档填充都按这条解析。
// 必须是 action:这些路径用 createAndFill() 无 attrs 建块,若默认块是
// sceneHeading 就会产出缺稳定 id 的场次头(同步进 Loro 后严格导出即炸;
// 线上事故 dc60ae09 即此路径)。action 缺 blockId 可容忍(粘贴/拖入的匿名
// 块本就存在,decode 只对 sceneHeading 做严格校验)。
export const ScriptNodes = [
  ScriptText,
  ScriptDocument,
  Action,
  SceneHeading,
  CharacterCue,
  Parenthetical,
  Dialogue,
  Transition,
  Subtitle,
  Note,
  ...InteractiveNodes,
  CharacterMention,
  PropMention,
]
