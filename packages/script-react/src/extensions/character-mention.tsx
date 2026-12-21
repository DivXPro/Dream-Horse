import { mergeAttributes, Node as TiptapNode } from '@tiptap/core'
import { NodeViewWrapper } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import { ReactNodeViewRenderer } from '@tiptap/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ComponentType } from 'react'
import { createPortal } from 'react-dom'
import { useScriptComponents } from '../component-registry.js'
import { DefaultCharacterCard } from '../components/DefaultCharacterCard.js'
import { characterColorHex } from '@dreamloom/script-core'
import type { CharacterId, EntityDictionary } from '@dreamloom/script-core'
import { resolveCharacterName } from './character-name.js'
import {
  closeMentionCardSession,
  hasOpenMentionCard,
  openMentionCardSession,
} from './mention-card-session.js'

// The unified @ suggestion lives in entity-mention-suggestion.ts (characters
// and props share one trigger/query/keyboard flow). The names below stay as
// compatibility aliases for existing consumers (ShotDescriptionEditor).
export {
  EntityMentionSuggestion,
  EntityMentionSuggestion as CharacterMentionSuggestion,
  mentionSuggestionPluginKey,
} from './entity-mention-suggestion.js'

type SessionBridge = {
  session?: unknown
  dictionary?: EntityDictionary
}

function bridge(editor: NodeViewProps['editor']): SessionBridge | undefined {
  return (editor.extensionStorage as unknown as Record<string, SessionBridge>).scriptSessionBridge
}

// ─── Hover character card (externally injected) ──────────────────────────────

/**
 * Props handed to the injected character card. The card itself is owned by the
 * consuming app — this package only provides the hover popover mechanics
 * (delay, positioning, portal outside the ProseMirror content).
 */
export type CharacterCardProps = {
  characterId: CharacterId
  /** Display name resolved from the dictionary at render time. */
  name: string
  /** The entity dictionary the editor is wired to, for richer cards. */
  dictionary?: EntityDictionary | undefined
  /** Close the popover (for actions inside the card). */
  close: () => void
}

export type CharacterCardComponent = ComponentType<CharacterCardProps>

const CARD_OPEN_DELAY_MS = 500
const CARD_CLOSE_DELAY_MS = 150
/** 卡片与 tag 的纵向间距。 */
const CARD_GAP_PX = 6
/** 卡片与屏幕四边(及水平夹取时)的最小间距(贴边会显得局促)。 */
const VIEWPORT_MARGIN_PX = 8

function CharacterMentionView({ node, editor }: NodeViewProps) {
  const dictionary = bridge(editor)?.dictionary
  // Registered card wins; the built-in default keeps hover useful otherwise.
  const Card = useScriptComponents().characterCard ?? DefaultCharacterCard
  const [, setTick] = useState(0)
  useEffect(() => dictionary?.subscribe(() => setTick((tick) => tick + 1)), [dictionary])
  const characterId = node.attrs.characterId as CharacterId
  const character = dictionary?.getCharacter(characterId)
  // The dictionary is the sole source of truth for the linked name; the entry
  // above still drives the tag color and the hover card.
  const name = resolveCharacterName(dictionary, characterId)
  // 角色在信息页选的颜色就是 tag 主色(通过 CSS 变量驱动,见 styles.css)。
  const colorHex = character ? characterColorHex(character.color) : undefined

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
  // Escape 或页面滚动。卡片全局互斥:固定期间 hover 其他 tag 不再弹出。
  const [pinned, setPinned] = useState(false)
  // 会话身份:每个 tag 实例一个稳定函数,内部转调最新的 close(组件卸载后
  // 调用是安全的 no-op——setState 作用于已卸载组件会被 React 忽略)。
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
      // data-dl-mention-aux:与浮层的交互不关闭卡片,否则浮层随卡片一并卸载。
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
      className="dl-character-mention"
      data-mention-character-id={characterId}
      style={
        colorHex !== undefined ? ({ '--dl-mention-color': colorHex } as CSSProperties) : undefined
      }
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
      {name}
      {popover &&
        Card &&
        createPortal(
          <div
            ref={cardRef}
            className="dl-character-card-popover"
            data-testid="dl-character-card-popover"
            style={{
              top: popover.top,
              left: popover.left,
              // 测量阶段不可见,避免在最终定位算好之前闪一下。
              ...(popover.measuring ? { visibility: 'hidden' } : {}),
            }}
            onClick={(event) => event.stopPropagation()}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
          >
            <Card
              characterId={characterId}
              name={name}
              dictionary={dictionary}
              close={close}
            />
          </div>,
          document.body,
        )}
    </NodeViewWrapper>
  )
}

export const CharacterMention = TiptapNode.create({
  name: 'characterMention',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { characterId: { default: null, rendered: false } }
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-mention-character-id]',
        getAttrs: (el: HTMLElement | string) => ({
          characterId: (el as HTMLElement).getAttribute('data-mention-character-id'),
        }),
      },
    ]
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: 'dl-character-mention',
        'data-mention-character-id': node.attrs.characterId ?? '',
      }),
    ]
  },
  // 外部纯文本(复制/导出/getText)序列化为 `@当前名称`,不含内部 ID。
  // 名称经编辑器桥接的字典解析,与标签显示同一口径。
  renderText({ node }) {
    const dictionary = this.editor ? bridge(this.editor)?.dictionary : undefined
    return `@${resolveCharacterName(dictionary, node.attrs.characterId as CharacterId)}`
  },
  addNodeView() {
    return ReactNodeViewRenderer(CharacterMentionView)
  },
})
