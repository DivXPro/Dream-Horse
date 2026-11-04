import { mergeAttributes, Node as TiptapNode } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state'
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { EntityDictionary, Prop, PropId } from '@dreamloom/script-core'
import { useScriptComponents } from '../component-registry.js'
import { resolvePropName } from './prop-name.js'
import {
  filterEntityMentionItems,
  renderEntityMentionOption,
  scrollEntityMentionRowIntoView,
  stepEntityMentionHighlight,
} from './entity-mention-popup.js'

type SessionBridge = {
  session?: unknown
  dictionary?: EntityDictionary
}

function bridge(editor: Editor): SessionBridge | undefined {
  return (editor.extensionStorage as unknown as Record<string, SessionBridge>).scriptSessionBridge
}

/** Estimated card height used only for the above/below flip decision. */
const CARD_FLIP_ESTIMATE_PX = 220

function PropGlyphIcon() {
  return (
    <svg
      className="dl-prop-mention-icon"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 1.6 13.4 4v8L8 14.4 2.6 12V4L8 1.6Z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M2.6 4 8 6.4 13.4 4M8 6.4v8"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function PropWarningIcon() {
  return (
    <svg
      className="dl-prop-mention-icon"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 2 14.5 13h-13L8 2Z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path d="M8 6.4v3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8" cy="11.3" r="0.9" fill="currentColor" />
    </svg>
  )
}

function PropReplacementSelector({
  props,
  onSelect,
}: {
  props: readonly Prop[]
  onSelect: (prop: Prop) => void
}) {
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  const listboxId = useId()
  const resultsRef = useRef<HTMLDivElement | null>(null)
  const allItems = props.map((prop) => ({ kind: 'prop' as const, prop }))
  const visible = filterEntityMentionItems(allItems, query, 'prop')

  useEffect(() => {
    const results = resultsRef.current
    if (!results) return
    const previousScrollTop = results.scrollTop
    results.innerHTML = ''
    if (visible.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dl-option-empty'
      empty.textContent = '无匹配道具'
      results.appendChild(empty)
    } else {
      visible.forEach((item, index) => {
        renderEntityMentionOption(results, item, index, highlighted, listboxId, (selected) => {
          if (selected.kind === 'prop') onSelect(selected.prop)
        })
      })
    }
    results.scrollTop = previousScrollTop
    if (highlighted >= 0) {
      const row = results.querySelector<HTMLElement>(`#${listboxId}-option-${highlighted}`)
      if (row) scrollEntityMentionRowIntoView(results, row)
    }
  })

  const updateQuery = (next: string) => {
    setQuery(next)
    setHighlighted(filterEntityMentionItems(allItems, next, 'prop').length > 0 ? 0 : -1)
  }

  return (
    <div className="dl-prop-replacement">
      <input
        className="dl-prop-replacement-search"
        aria-label="搜索道具"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls={listboxId}
        aria-activedescendant={
          highlighted >= 0 && highlighted < visible.length
            ? `${listboxId}-option-${highlighted}`
            : undefined
        }
        autoFocus
        value={query}
        onChange={(event) => updateQuery(event.target.value)}
        onKeyDown={(event) => {
          // IME 组合期间的导航/确认交给输入法,不得替换或关闭卡片。
          if (event.nativeEvent.isComposing) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setHighlighted((current) =>
              stepEntityMentionHighlight(current, event.key === 'ArrowDown' ? 1 : -1, visible.length),
            )
          } else if (event.key === 'Enter') {
            event.preventDefault()
            const selected = visible[highlighted]
            if (selected?.kind === 'prop') onSelect(selected.prop)
          }
        }}
      />
      <div
        ref={resultsRef}
        id={listboxId}
        className="dl-entity-results dl-prop-replacement-results"
        role="listbox"
        aria-label="道具列表"
      />
    </div>
  )
}

function PropMentionView({ node, editor, getPos }: NodeViewProps) {
  const dictionary = bridge(editor)?.dictionary
  const propActions = useScriptComponents().propActions
  const [, setTick] = useState(0)
  useEffect(() => dictionary?.subscribe(() => setTick((tick) => tick + 1)), [dictionary])

  const propId = node.attrs.propId as PropId
  const snapshotName = (node.attrs.name as string | undefined) ?? ''
  const prop = dictionary?.getProp(propId)
  // 字典在、道具不在 = 失效引用(虚线/警告);字典整体缺失时只渲染快照,
  // 不误报失效。
  const invalid = dictionary !== undefined && prop === undefined
  // 字典是链接道具名的唯一事实来源;快照仅在实体失效后兜底。
  const name = resolvePropName(dictionary, propId, snapshotName)

  const wrapperRef = useRef<HTMLSpanElement | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const [card, setCard] = useState<'actions' | 'replace' | null>(null)
  const [popover, setPopover] = useState<{ top: number; left: number; above: boolean } | null>(
    null,
  )

  const closeCard = () => setCard(null)
  const openCard = (next: 'actions' | 'replace') => {
    const rect = wrapperRef.current?.getBoundingClientRect()
    if (!rect) return
    const above = rect.bottom + CARD_FLIP_ESTIMATE_PX > window.innerHeight
    setPopover({ top: above ? rect.top - 6 : rect.bottom + 6, left: rect.left, above })
    setCard(next)
  }

  // 卡片打开期间:面板外点击与 Escape 关闭。对 tag 自身的点击交给
  // onClick 处理(toggle),不在此处关闭。
  useEffect(() => {
    if (!card) return
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (cardRef.current?.contains(target)) return
      if (wrapperRef.current?.contains(target)) return
      setCard(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCard(null)
    }
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [card])

  const unreference = () => {
    // 取消引用 = 把 atom 原位替换为当前解析名的普通文本,走标准事务,
    // 现有历史记录(Loro UndoManager)可以整体撤销。
    const pos = getPos()
    if (pos === undefined) return
    editor.chain().insertContentAt({ from: pos, to: pos + node.nodeSize }, name).run()
    setCard(null)
  }

  const replaceWith = (next: Prop) => {
    const pos = getPos()
    if (pos === undefined) return
    editor
      .chain()
      .setNodeSelection(pos)
      .updateAttributes('propMention', { propId: next.id, name: next.name })
      .run()
    setCard(null)
  }

  // 固定为道具的替换列表:只列现有道具,不混角色等其他实体。
  const propList = dictionary?.getProps() ?? []

  return (
    <NodeViewWrapper
      as="span"
      ref={wrapperRef}
      className="dl-prop-mention"
      data-mention-prop-id={propId}
      {...(invalid ? { 'data-invalid': 'true' } : {})}
      onClick={() => {
        if (card) closeCard()
        else openCard('actions')
      }}
    >
      {invalid ? <PropWarningIcon /> : <PropGlyphIcon />}
      {name}
      {card &&
        popover &&
        createPortal(
          <div
            ref={cardRef}
            className="dl-prop-mention-card"
            // Portal 点击会沿 React 树冒泡回 NodeViewWrapper 的 onClick
            // (toggle 关卡片),在这里截断。
            onClick={(event) => event.stopPropagation()}
            style={{
              top: popover.top,
              left: popover.left,
              ...(popover.above ? { transform: 'translateY(-100%)' } : {}),
            }}
          >
            {card === 'actions' ? (
              <>
                {propActions?.openProp && (
                  <button
                    type="button"
                    className="dl-prop-mention-card-item"
                    onClick={() => {
                      propActions.openProp!(propId)
                      closeCard()
                    }}
                  >
                    查看道具
                  </button>
                )}
                <button
                  type="button"
                  className="dl-prop-mention-card-item"
                  onClick={() => openCard('replace')}
                >
                  替换引用
                </button>
                <button
                  type="button"
                  className="dl-prop-mention-card-item"
                  onClick={unreference}
                >
                  取消引用
                </button>
              </>
            ) : (
              <PropReplacementSelector props={propList} onSelect={replaceWith} />
            )}
          </div>,
          document.body,
        )}
    </NodeViewWrapper>
  )
}

export const PropMention = TiptapNode.create({
  name: 'propMention',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return {
      propId: { default: null, rendered: false },
      name: { default: '', rendered: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-mention-prop-id]',
        getAttrs: (el: HTMLElement | string) => ({
          propId: (el as HTMLElement).getAttribute('data-mention-prop-id'),
          name: (el as HTMLElement).getAttribute('data-mention-prop-name') ?? '',
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: 'dl-prop-mention',
        'data-mention-prop-id': node.attrs.propId ?? '',
        'data-mention-prop-name': node.attrs.name ?? '',
      }),
    ]
  },
  // 外部纯文本(复制/导出/getText)序列化为 `@当前名称`,不含内部 ID。
  // 名称经编辑器桥接的字典解析,与标签显示同一口径。
  renderText({ node }) {
    const dictionary = this.editor ? bridge(this.editor)?.dictionary : undefined
    return `@${resolvePropName(
      dictionary,
      node.attrs.propId as PropId,
      (node.attrs.name as string | undefined) ?? '',
    )}`
  },
  addNodeView() {
    return ReactNodeViewRenderer(PropMentionView)
  },
  addProseMirrorPlugins() {
    return [
      // 光标紧贴道具 atom 时,第一次 Backspace 先整体选中(NodeSelection),
      // 第二次才删除——与标签作为整体参与编辑的约定一致。NodeSelection
      // 状态下本插件放行,由核心 keymap 的 deleteSelection 完成删除。
      new Plugin({
        key: new PluginKey('propMentionBackspace'),
        props: {
          handleKeyDown(view, event) {
            if (event.key !== 'Backspace') return false
            const { state } = view
            const { selection } = state
            if (!selection.empty) return false
            const before = selection.$from.nodeBefore
            if (!before || before.type.name !== 'propMention') return false
            const nodePos = selection.$from.pos - before.nodeSize
            view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, nodePos)))
            return true
          },
        },
      }),
    ]
  },
})
