import { mergeAttributes, Node as TiptapNode } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state'
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { createPortal } from 'react-dom'
import type { EntityDictionary, PropId } from '@dreamloom/script-core'
import { useScriptComponents } from '../component-registry.js'
import { DefaultPropCard } from '../components/DefaultPropCard.js'
import { resolvePropName } from './prop-name.js'
import {
  closeMentionCardSession,
  hasOpenMentionCard,
  openMentionCardSession,
} from './mention-card-session.js'

type SessionBridge = {
  session?: unknown
  dictionary?: EntityDictionary
}

function bridge(editor: Editor): SessionBridge | undefined {
  return (editor.extensionStorage as unknown as Record<string, SessionBridge>).scriptSessionBridge
}

// ─── Hover prop card (externally injected) ───────────────────────────────────

/**
 * Props handed to the injected prop card. The card itself is owned by the
 * consuming app — this package only provides the hover popover mechanics
 * (delay, positioning, portal outside the ProseMirror content) and the
 * click-to-pin behavior. Surfaces the card opens that portal outside it
 * (drawers/dialogs) should carry `data-dl-mention-aux` so interacting with
 * them doesn't close the pinned card (and unmount the surface).
 */
export type PropCardProps = {
  propId: PropId
  /** Display name resolved from the dictionary at render time. */
  name: string
  /** The entity dictionary the editor is wired to, for richer cards. */
  dictionary?: EntityDictionary | undefined
  /** Close the popover (for actions inside the card). */
  close: () => void
}

export type PropCardComponent = ComponentType<PropCardProps>

const CARD_OPEN_DELAY_MS = 500
const CARD_CLOSE_DELAY_MS = 150
/** 卡片与 tag 的纵向间距。 */
const CARD_GAP_PX = 6
/** 卡片与屏幕四边(及水平夹取时)的最小间距(贴边会显得局促)。 */
const VIEWPORT_MARGIN_PX = 8

function PropMentionView({ node, editor }: NodeViewProps) {
  const dictionary = bridge(editor)?.dictionary
  // Registered card wins; the built-in default keeps hover useful otherwise.
  const Card = useScriptComponents().propCard ?? DefaultPropCard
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
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // measuring:先渲染一次量出真实高度,再在 layout effect 里定最终位置
  // (与 tag 垂直居中,越界时偏移回屏内)。
  const [popover, setPopover] = useState<{
    top: number
    left: number
    measuring: boolean
  } | null>(null)
  // 点击 tag 固定卡片:fixed 的卡片不再随鼠标移出关闭,直到点在别处、按
  // Escape 或页面滚动。变更引用不做「替换」入口——要换就删除后重新录入。
  // 卡片全局互斥:固定期间 hover 其他 tag 不再弹出。
  const [pinned, setPinned] = useState(false)
  // 会话身份:每个 tag 实例一个稳定函数,内部转调最新的 close。
  const closeRef = useRef(close)
  closeRef.current = close
  const sessionSelf = useRef<() => void>(() => closeRef.current())

  useEffect(
    () => () => {
      if (openTimer.current) clearTimeout(openTimer.current)
      if (closeTimer.current) clearTimeout(closeTimer.current)
      // 组件卸载(编辑器销毁/卡片仍固定时 tag 被删)时释放互斥会话,否则
      // 其他 tag 的 hover 会永远被一张已不存在的卡片挡住。
      closeMentionCardSession(sessionSelf.current)
    },
    [],
  )

  function close() {
    if (openTimer.current) clearTimeout(openTimer.current)
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeMentionCardSession(sessionSelf.current)
    setPinned(false)
    setPopover(null)
  }
  const cancelClose = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }
  const scheduleClose = () => {
    if (pinned) return
    if (openTimer.current) {
      clearTimeout(openTimer.current)
      openTimer.current = null
    }
    cancelClose()
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null
      // 正常 hover 收起:释放互斥会话(接管方会先走 close() 清掉这个定时器,
      // 能走到这里说明仍是持有者)。
      closeMentionCardSession(sessionSelf.current)
      setPopover(null)
    }, CARD_CLOSE_DELAY_MS)
  }
  const openNow = (source: 'hover' | 'click') => {
    // 互斥:hover 只在没有任何卡片打开时弹出;click 接管会话(先关闭上一张)。
    if (source === 'hover' && hasOpenMentionCard(sessionSelf.current)) return
    openMentionCardSession(sessionSelf.current)
    if (openTimer.current) clearTimeout(openTimer.current)
    openTimer.current = null
    cancelClose()
    const rect = wrapperRef.current?.getBoundingClientRect()
    if (!rect) return
    setPopover({ top: 0, left: rect.left, measuring: true })
  }
  // 测量完成后定位:串字型——卡片在 tag 上方或下方,不遮盖 tag;水平方向
  // 尽量两者中点对齐,越界(或上下空间不足)时优先保证与屏幕边距的距离。
  useLayoutEffect(() => {
    if (!popover?.measuring) return
    const card = cardRef.current
    const rect = wrapperRef.current?.getBoundingClientRect()
    if (!card || !rect) return
    const height = card.offsetHeight
    const width = card.offsetWidth
    const margin = VIEWPORT_MARGIN_PX
    const maxTop = window.innerHeight - margin - height
    const spaceBelow = window.innerHeight - margin - (rect.bottom + CARD_GAP_PX)
    const spaceAbove = rect.top - CARD_GAP_PX - margin
    let top: number
    if (height <= spaceBelow) {
      top = rect.bottom + CARD_GAP_PX
    } else if (height <= spaceAbove) {
      top = rect.top - CARD_GAP_PX - height
    } else if (spaceBelow >= spaceAbove) {
      // 两侧都放不下:挑空间更大的一侧,并夹回屏内留边距(超高卡片可能
      // 回压 tag,属于边距优先的取舍)。
      top = Math.max(margin, Math.min(rect.bottom + CARD_GAP_PX, maxTop))
    } else {
      top = Math.min(Math.max(rect.top - CARD_GAP_PX - height, margin), maxTop)
    }
    const maxLeft = window.innerWidth - margin - width
    const left = Math.max(margin, Math.min(rect.left + rect.width / 2 - width / 2, maxLeft))
    setPopover({ top, left, measuring: false })
  }, [popover])
  const scheduleOpen = () => {
    if (popover) return
    cancelClose()
    if (openTimer.current) clearTimeout(openTimer.current)
    openTimer.current = setTimeout(() => {
      openTimer.current = null
      openNow('hover')
    }, CARD_OPEN_DELAY_MS)
  }

  // 卡片打开期间:面板外 mousedown / Escape / 任意滚动关闭(滚动用捕获,
  // 编辑器滚动容器不冒泡;卡片自身内容的滚动不算)。对 tag 自身的点击交给
  // onClick(toggle/pin),不在此处关闭。
  useEffect(() => {
    if (!popover) return
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (cardRef.current?.contains(target)) return
      if (wrapperRef.current?.contains(target)) return
      // 卡片打开的附属浮层(抽屉/对话框等 portal 到 body 的表面)带有
      // data-dl-mention-aux:与卡片的交互不关闭卡片,否则浮层随卡片一并卸载。
      if (target instanceof Element && target.closest('[data-dl-mention-aux]')) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    const onScroll = (event: Event) => {
      const target = event.target
      if (target instanceof Node && cardRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-dl-mention-aux]')) return
      close()
    }
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('scroll', onScroll, true)
    }
  })

  return (
    <NodeViewWrapper
      as="span"
      ref={wrapperRef}
      className="dl-prop-mention"
      data-mention-prop-id={propId}
      {...(invalid ? { 'data-invalid': 'true' } : {})}
      onMouseEnter={scheduleOpen}
      onMouseLeave={scheduleClose}
      onClick={() => {
        if (pinned) {
          close()
        } else {
          if (!popover) openNow('click')
          setPinned(true)
        }
      }}
    >
      {/* 纯名字 tag:无 @ 前缀(CSS 不再生成)、无 icon;失效引用靠
          data-invalid 的虚线样式区分。 */}
      {name}
      {popover &&
        Card &&
        createPortal(
          <div
            ref={cardRef}
            className="dl-prop-card-popover"
            data-testid="dl-prop-card-popover"
            // Portal 点击会沿 React 树冒泡回 NodeViewWrapper 的 onClick
            // (toggle 关卡片),在这里截断。
            onClick={(event) => event.stopPropagation()}
            style={{
              top: popover.top,
              left: popover.left,
              // 测量阶段不可见,避免在最终定位算好之前闪一下。
              ...(popover.measuring ? { visibility: 'hidden' } : {}),
            }}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
          >
            <Card propId={propId} name={name} dictionary={dictionary} close={close} />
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
