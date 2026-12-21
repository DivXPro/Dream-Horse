import type { PluginKey, Transaction } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { exitSuggestion } from '@tiptap/suggestion'
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion'
import { characterColorHex } from '@dreamloom/script-core'
import type { PropId } from '@dreamloom/script-core'
import { getScriptComponents } from '../component-registry.js'
import { subscribeScriptLabels, tEditor } from '../i18n/index.js'
import type {
  EntityMentionCategory,
  EntityMentionItem,
  EntityMentionSelection,
} from './entity-mention-suggestion.js'

/** Category ids in display (Tab-cycle) order; labels resolve lazily per render. */
const CATEGORIES: { id: EntityMentionCategory }[] = [
  { id: 'all' },
  { id: 'character' },
  { id: 'prop' },
]

const categoryLabel = (id: EntityMentionCategory): string =>
  tEditor(id === 'all' ? 'mention.category.all' : id === 'character' ? 'mention.category.character' : 'mention.category.prop')

/** Desktop popup width; also used to clamp the horizontal position. */
const POPUP_WIDTH_PX = 336
/** Minimum distance from the viewport edges. */
const VIEWPORT_MARGIN_PX = 8
/** Close animation duration — the element leaves the DOM afterwards. */
const CLOSE_MS = 120

/** Prop glyph (hexagon), mirroring the inline tag icon. */
const PROP_ICON_SVG =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
  '<path d="M8 1.6 13.4 4v8L8 14.4 2.6 12V4L8 1.6Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
  '<path d="M2.6 4 8 6.4 13.4 4M8 6.4v8" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>'

let listboxSeq = 0

type Range = { from: number; to: number }

type Entry = { type: 'entity'; item: EntityMentionItem } | { type: 'create' }

/** 创建抽屉打开期间暂存的写作位;from/to 随编辑经事务 mapping 平移。 */
type PendingCreate = {
  editor: Editor
  from: number
  to: number
  query: string
}

function selectionFor(item: EntityMentionItem): EntityMentionSelection {
  return item.kind === 'character'
    ? { kind: 'character', id: item.character.id }
    : { kind: 'prop', id: item.prop.id, name: item.prop.name }
}

/** Shared filtering for initial insertion and fixed-category replacement. */
export function filterEntityMentionItems(
  items: readonly EntityMentionItem[],
  query: string,
  category: EntityMentionCategory = 'all',
): EntityMentionItem[] {
  const q = query.trim().toLowerCase()
  return items.filter((item) => {
    if (category !== 'all' && item.kind !== category) return false
    const name = item.kind === 'character' ? item.character.name : item.prop.name
    return q === '' || name.toLowerCase().includes(q)
  })
}

/** Shared ArrowUp/ArrowDown traversal over the flattened visible options. */
export function stepEntityMentionHighlight(
  current: number,
  direction: 1 | -1,
  count: number,
): number {
  if (count === 0) return -1
  if (current < 0) return direction === 1 ? 0 : count - 1
  return (current + direction + count) % count
}

/**
 * Keep a keyboard-highlighted row visible inside the scrolling results region.
 * Rect deltas avoid depending on the row's offsetParent chain.
 */
export function scrollEntityMentionRowIntoView(container: HTMLElement, row: HTMLElement) {
  const rowTop =
    row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
  const rowBottom = rowTop + row.getBoundingClientRect().height
  const viewTop = container.scrollTop
  const viewBottom = viewTop + container.clientHeight
  if (rowTop < viewTop) container.scrollTop = rowTop
  else if (rowBottom > viewBottom) container.scrollTop = rowBottom - container.clientHeight
}

/** Shared listbox option renderer; both selection modes use the same row semantics. */
export function renderEntityMentionOption(
  parent: HTMLElement,
  item: EntityMentionItem,
  index: number,
  highlighted: number,
  listboxId: string,
  onSelect: (item: EntityMentionItem) => void,
) {
  const row = document.createElement('div')
  row.className = 'dl-option-item dl-entity-row'
  row.setAttribute('role', 'option')
  row.id = `${listboxId}-option-${index}`
  row.setAttribute('aria-selected', String(index === highlighted))
  if (index === highlighted) row.setAttribute('data-highlighted', '')

  const icon = document.createElement('span')
  icon.className = 'dl-entity-row-icon'
  if (item.kind === 'character') {
    icon.setAttribute('data-kind', 'character')
    const color = characterColorHex(item.character.color)
    if (color) icon.style.setProperty('--dl-entity-row-color', color)
  } else {
    icon.setAttribute('data-kind', 'prop')
    icon.innerHTML = PROP_ICON_SVG
  }
  row.appendChild(icon)

  const name = document.createElement('span')
  name.className = 'dl-entity-row-name'
  name.textContent = item.kind === 'character' ? item.character.name : item.prop.name
  row.appendChild(name)

  // 鼠标点击 = 显式选择,直接提交该行(不依赖当前高亮)。
  row.onmousedown = (event) => event.preventDefault()
  row.onclick = () => onSelect(item)
  parent.appendChild(row)
}

/**
 * 解析创建回调落地时的写入位:只有经 mapping 平移后的暂存 range 仍持有
 * 输入的 `@query` 原文时才可信。不做全文猜测——文档里可能存在相同的
 * `@查询词` 字面量,误替换/移焦到那里会破坏无关正文;原文一律视为
 * 写作位丢失(返回 null),由调用方走安全策略(当前光标插入/仅恢复焦点)。
 */
function resolveQueryRange(pending: PendingCreate): Range | null {
  if (pending.editor.isDestroyed) return null
  const { state } = pending.editor
  if (state.doc.textBetween(pending.from, pending.to, '\0', '\0') === `@${pending.query}`) {
    return { from: pending.from, to: pending.to }
  }
  return null
}

/** Insert the freshly created prop, replacing the typed @query (trailing space + caret). */
function insertCreatedProp(
  pending: PendingCreate,
  created: { id: PropId; name: string } | PropId,
) {
  const { editor, query } = pending
  if (editor.isDestroyed) return
  const propId = typeof created === 'string' ? created : created.id
  const name = typeof created === 'string' || created.name === '' ? query : created.name
  const resolved = resolveQueryRange(pending)
  // 写作位已丢失时退到当前光标,绝不拿旧 range 误替换别的文本。
  const range = resolved ?? {
    from: editor.state.selection.from,
    to: editor.state.selection.from,
  }
  const nextChar = editor.state.doc.textBetween(range.to, range.to + 1, '\0', '\0')
  const addSpace = !/\s/.test(nextChar)
  editor
    .chain()
    .focus()
    .insertContentAt(range, [
      { type: 'propMention', attrs: { propId, name } },
      ...(addSpace ? [{ type: 'text', text: ' ' }] : []),
    ])
    .setTextSelection(range.from + (addSpace ? 2 : 1))
    .run()
}

/** Creation aborted: hand the caret back after the typed @query text. */
function restoreCaret(pending: PendingCreate) {
  const { editor } = pending
  if (editor.isDestroyed) return
  const resolved = resolveQueryRange(pending)
  if (resolved) editor.chain().focus().setTextSelection(resolved.to).run()
  else editor.commands.focus()
}

/**
 * DOM renderer for the unified @ entity popup. Manual fixed positioning at the
 * caret rect (clientRect from the suggestion decoration is unreliable while
 * the decoration span is not in the DOM yet), tracked per animation frame.
 *
 * The popup shows a query mirror (focus stays in the editor), a 全部/角色/道具
 * category tab row, grouped results and a fixed shortcut footer. Keyboard:
 * ↑/↓ walk the flattened list of visible entities plus the optional create
 * entry, Enter commits the highlighted entry, Tab/Shift+Tab cycle categories
 * (keeping the query), Esc closes, Enter with nothing highlighted keeps the
 * typed @query as plain text. Creation only happens on an explicit selection
 * of the 新建道具 row (keyboard or mouse), via the host `propActions.createProp`.
 */
export function createEntityMentionRenderer(pluginKey: PluginKey) {
  let root: HTMLElement | null = null
  let props: SuggestionProps<EntityMentionItem, EntityMentionSelection> | null = null
  let category: EntityMentionCategory = 'all'
  // Index into the flattened entry list (visible entities + optional create
  // entry). -1 = nothing highlighted — the no-result state where plain Enter
  // keeps the @query text instead of creating anything.
  let highlighted = -1
  let rafId = 0
  // Each closing popup removes itself: a shared timer would let a rapid
  // close → reopen → close cycle cancel the first ghost's removal.
  const closingTimers = new Set<ReturnType<typeof setTimeout>>()
  let listboxId = ''
  let editorEl: HTMLElement | null = null
  // Language switch while the popup is open: re-render its chrome in place.
  let unsubscribeLabels: (() => void) | null = null

  const onDocMouseDown = (event: MouseEvent) => {
    if (root && event.target instanceof Node && root.contains(event.target)) return
    if (props) exitSuggestion(props.editor.view, pluginKey)
  }

  const entries = (): Entry[] => {
    if (!props) return []
    const items = props.items
    const visible = filterEntityMentionItems(items, props.query, category)
    const list: Entry[] = visible.map((item) => ({ type: 'entity', item }))
    const query = props.query.trim()
    const propMatches = items.filter((item) => item.kind === 'prop').length
    // 创建入口需要宿主提供 createProp,且 schema 真的支持 propMention 节点
    // (纯角色宿主不能插入道具,也不展示入口)。
    const canCreate =
      getScriptComponents().propActions?.createProp !== undefined &&
      props.editor.schema.nodes.propMention !== undefined
    // 显式创建入口:仅在全部/道具分类、有查询词且道具无匹配时出现;
    // 角色分类不提供(不能借角色入口建道具)。
    if (canCreate && category !== 'character' && query !== '' && propMatches === 0) {
      list.push({ type: 'create' })
    }
    return list
  }

  // Default highlight: the first visible entity, or nothing when the query
  // matched nothing — so plain Enter in the no-result state keeps the literal
  // @query and never creates an entity implicitly.
  const resetHighlight = () => {
    const hasEntities =
      props !== null &&
      props.items.some((item) => category === 'all' || item.kind === category)
    highlighted = hasEntities ? 0 : -1
  }

  const updateActiveDescendant = () => {
    if (!editorEl || !root) return
    const list = entries()
    if (highlighted >= 0 && highlighted < list.length) {
      editorEl.setAttribute('aria-activedescendant', `${listboxId}-option-${highlighted}`)
    } else {
      editorEl.removeAttribute('aria-activedescendant')
    }
  }

  const renderCreateRow = (parent: HTMLElement, index: number) => {
    const row = document.createElement('div')
    row.className = 'dl-entity-create'
    row.setAttribute('role', 'option')
    row.id = `${listboxId}-option-${index}`
    row.setAttribute('aria-selected', String(index === highlighted))
    if (index === highlighted) row.setAttribute('data-highlighted', '')
    row.textContent = tEditor('mention.createProp')(props!.query.trim())
    row.onmousedown = (event) => event.preventDefault()
    row.onclick = () => startCreate()
    parent.appendChild(row)
  }

  const renderItems = () => {
    if (!root || !props) return
    const prevScrollTop = root.querySelector('.dl-entity-results')?.scrollTop ?? 0
    root.innerHTML = ''

    // 查询镜像:搜索关键词展示在面板里,焦点始终留在编辑器。
    const query = document.createElement('div')
    query.className = 'dl-entity-query'
    query.textContent = `@${props.query}`
    query.setAttribute('aria-label', tEditor('mention.queryAria'))
    root.appendChild(query)

    const tablist = document.createElement('div')
    tablist.className = 'dl-entity-tabs'
    tablist.setAttribute('role', 'tablist')
    tablist.setAttribute('aria-label', tEditor('mention.tabsAria'))
    for (const tab of CATEGORIES) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'dl-entity-tab'
      button.setAttribute('role', 'tab')
      button.dataset.category = tab.id
      button.setAttribute('aria-selected', String(category === tab.id))
      button.textContent = categoryLabel(tab.id)
      button.onmousedown = (event) => event.preventDefault()
      button.onclick = () => {
        if (category === tab.id) return
        category = tab.id
        resetHighlight()
        renderItems()
      }
      tablist.appendChild(button)
    }
    root.appendChild(tablist)

    const results = document.createElement('div')
    results.className = 'dl-entity-results'
    results.setAttribute('role', 'listbox')
    results.id = listboxId
    results.setAttribute('aria-label', tEditor('mention.resultsAria'))

    const list = entries()
    if (list.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dl-option-empty'
      empty.textContent = tEditor('mention.noMatch')
      results.appendChild(empty)
    } else {
      if (highlighted >= list.length) highlighted = list.length - 1
      // “全部”下按 角色 → 道具 顺序分组并加分组标题;单分类下不分组。
      let lastLabel: string | null = null
      list.forEach((entry, index) => {
        if (category === 'all' && entry.type === 'entity') {
          const label = categoryLabel(entry.item.kind)
          if (label !== lastLabel) {
            lastLabel = label
            const group = document.createElement('div')
            group.className = 'dl-entity-group-label'
            group.textContent = label
            results.appendChild(group)
          }
        }
        if (entry.type === 'entity') {
          renderEntityMentionOption(results, entry.item, index, highlighted, listboxId, (item) => {
            if (props) props.command(selectionFor(item))
          })
        } else renderCreateRow(results, index)
      })
    }
    root.appendChild(results)

    const footer = document.createElement('div')
    footer.className = 'dl-entity-footer'
    footer.textContent = tEditor('mention.footer')
    root.appendChild(footer)

    results.scrollTop = prevScrollTop
    if (highlighted >= 0) {
      const rowEl = results.querySelector<HTMLElement>(`#${listboxId}-option-${highlighted}`)
      if (rowEl) scrollEntityMentionRowIntoView(results, rowEl)
    }

    updateActiveDescendant()
  }

  const startCreate = () => {
    if (!props) return
    const { editor, range, query } = props
    const name = query.trim()
    const host = getScriptComponents().propActions?.createProp
    // 纯角色宿主(无 propMention 节点)不提供创建入口,也不能插入道具节点。
    if (!host || !editor.schema.nodes.propMention) return
    const pending: PendingCreate = { editor, from: range.from, to: range.to, query: name }
    // 抽屉打开期间文档可能继续变化(本地输入或 Loro 远端同步):持续把
    // 暂存写入位经事务 mapping 平移;回调落地时再做 @query 原文校验兜底。
    const onEditorUpdate = ({ transaction }: { transaction: Transaction }) => {
      pending.from = transaction.mapping.map(pending.from, -1)
      pending.to = transaction.mapping.map(pending.to, 1)
    }
    const release = () => {
      editor.off('update', onEditorUpdate)
      editor.off('destroy', release)
    }
    editor.on('update', onEditorUpdate)
    editor.on('destroy', release)
    // 先关闭面板(暂存写作位),再交给宿主的创建流程;完成后按回调插入或恢复。
    exitSuggestion(editor.view, pluginKey)
    host({
      name,
      onCreated: (created) => {
        release()
        insertCreatedProp(pending, created)
      },
      onClose: () => {
        release()
        restoreCaret(pending)
      },
    })
  }

  // Position from the suggestion range directly (the plugin's clientRect
  // falls back to the selection anchor when the decoration span is not in the
  // DOM yet — unreliable). Typing transiently re-lays out the node views for
  // a few frames, so the popup tracks the caret per animation frame while
  // open instead of positioning once.
  //
  // 侧面(上方/下方)在弹出时按面板的最大占位(≤360px)一次定死,与当前
  // 内容高度无关:匹配数量变化只改变列表内容,绝不让面板上下抖动;空间
  // 不足时靠本侧 max-height 截断 + 列表内部滚动消化,而不是翻转到另一侧。
  let side: 'below' | 'above' | null = null
  const reposition = () => {
    if (!root || !props) return
    const rect = props.editor.view.coordsAtPos(props.range.to)
    // 窄视口下收缩面板宽度,水平方向尽量保住两侧 8px 边距。
    const width = Math.min(
      POPUP_WIDTH_PX,
      Math.max(0, window.innerWidth - VIEWPORT_MARGIN_PX * 2),
    )
    root.style.width = `${width}px`
    const left = Math.max(
      VIEWPORT_MARGIN_PX,
      Math.min(rect.left, window.innerWidth - width - VIEWPORT_MARGIN_PX),
    )
    root.style.left = `${left}px`
    const gap = 4
    if (side === null) {
      const availableHeight = Math.max(0, window.innerHeight - VIEWPORT_MARGIN_PX * 2)
      const refHeight = Math.min(360, availableHeight)
      side =
        rect.bottom + refHeight + gap + VIEWPORT_MARGIN_PX <= window.innerHeight
          ? 'below'
          : 'above'
    }
    if (side === 'below') {
      root.style.maxHeight = `${Math.min(
        360,
        Math.max(0, window.innerHeight - VIEWPORT_MARGIN_PX - rect.bottom - gap),
      )}px`
      root.style.top = `${rect.bottom + gap}px`
    } else {
      root.style.maxHeight = `${Math.min(
        360,
        Math.max(0, rect.top - gap - VIEWPORT_MARGIN_PX),
      )}px`
      const height = root.offsetHeight || 0
      root.style.top = `${Math.max(VIEWPORT_MARGIN_PX, rect.top - height - gap)}px`
    }
  }
  const trackCaret = () => {
    reposition()
    rafId = requestAnimationFrame(trackCaret)
  }

  return {
    onStart(next: SuggestionProps<EntityMentionItem, EntityMentionSelection>) {
      props = next
      category = 'all'
      side = null
      resetHighlight()
      root = document.createElement('div')
      root.className = 'dl-option-popup dl-mention-popup dl-entity-popup'
      listboxId = `dl-entity-listbox-${++listboxSeq}`
      editorEl = next.editor.view.dom
      editorEl.setAttribute('aria-expanded', 'true')
      editorEl.setAttribute('aria-haspopup', 'listbox')
      editorEl.setAttribute('aria-controls', listboxId)
      const dialog = editorEl.closest('.dl-script-single-scene')?.closest('[role="dialog"]')
      const portal = dialog?.parentElement
      const popupHost = portal?.hasAttribute('data-base-ui-portal') ? portal : editorEl.ownerDocument.body
      popupHost.appendChild(root)
      document.addEventListener('mousedown', onDocMouseDown, true)
      unsubscribeLabels = subscribeScriptLabels(() => {
        if (root) renderItems()
      })
      renderItems()
      root.setAttribute('data-open', '')
      rafId = requestAnimationFrame(trackCaret)
    },
    onUpdate(next: SuggestionProps<EntityMentionItem, EntityMentionSelection>) {
      // Items resolve asynchronously (even for a synchronous `items` fn): a
      // later update may carry the same query with a fresh items array, so
      // track the items reference — not just the query — for re-highlighting.
      const itemsChanged = !props || next.items !== props.items
      props = next
      if (itemsChanged) resetHighlight()
      renderItems()
    },
    onKeyDown({ event, view }: SuggestionKeyDownProps) {
      if (!props) return false
      // IME 组合期间的按键既不插入也不退出,交给输入法。
      if (event.isComposing) return false
      const list = entries()
      if (event.key === 'Tab') {
        const direction = event.shiftKey ? -1 : 1
        const index = CATEGORIES.findIndex((tab) => tab.id === category)
        category = CATEGORIES[(index + direction + CATEGORIES.length) % CATEGORIES.length]!.id
        resetHighlight()
        renderItems()
        return true
      }
      if (event.key === 'ArrowDown' && list.length > 0) {
        highlighted = stepEntityMentionHighlight(highlighted, 1, list.length)
        renderItems()
        return true
      }
      if (event.key === 'ArrowUp' && list.length > 0) {
        highlighted = stepEntityMentionHighlight(highlighted, -1, list.length)
        renderItems()
        return true
      }
      if (event.key === 'Enter') {
        if (highlighted >= 0 && highlighted < list.length) {
          const entry = list[highlighted]!
          if (entry.type === 'entity') props.command(selectionFor(entry.item))
          else startCreate()
        } else {
          // No match: the typed @query stays as plain text; close the popup
          // and swallow the Enter (no block split / implicit creation).
          exitSuggestion(view, pluginKey)
        }
        return true
      }
      if (event.key === 'Escape') {
        exitSuggestion(view, pluginKey)
        return true
      }
      return false
    },
    onExit() {
      cancelAnimationFrame(rafId)
      side = null
      document.removeEventListener('mousedown', onDocMouseDown, true)
      unsubscribeLabels?.()
      unsubscribeLabels = null
      if (editorEl) {
        editorEl.removeAttribute('aria-expanded')
        editorEl.removeAttribute('aria-haspopup')
        editorEl.removeAttribute('aria-controls')
        editorEl.removeAttribute('aria-activedescendant')
        editorEl = null
      }
      props = null
      highlighted = -1
      if (root) {
        const closing = root
        root = null
        closing.setAttribute('data-closed', '')
        const timer = setTimeout(() => {
          closingTimers.delete(timer)
          closing.remove()
        }, CLOSE_MS)
        closingTimers.add(timer)
      }
    },
  }
}
