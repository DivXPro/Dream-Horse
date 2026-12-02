import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorState } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import type { ScriptFormat } from '@dreamloom/script-core'
import { computePageBreaks } from './paginate.js'
import { PAGINATION_CONFIGS } from './pagination-config.js'
import type { PaginationConfig } from './pagination-config.js'
import { interactiveKey, interactiveStructure } from '../extensions/interactive-structure.js'

export const scriptPaginationPluginKey = new PluginKey<PaginationPluginState>('scriptPagination')

const MEASURE_DEBOUNCE_MS = 150

type PaginationPluginState = {
  /** Indexes of blocks that start a new page (see paginate.ts). */
  breaks: number[]
  decorations: DecorationSet
}

type ScriptPaginationStorage = {
  enabled: boolean
  /** Ordered heights for the current doc, fed to computePageBreaks. */
  heights: number[]
  /**
   * Per-node-reference height cache: PM reuses node objects for untouched
   * parts of the doc, so only blocks whose node object changed get
   * re-measured; unchanged refs reuse the cached height. Entries for nodes
   * no longer in the doc are pruned each pass.
   */
  heightCache: Map<PMNode, number>
  /**
   * Active page geometry. Swapped by setPaginationFormat when the script
   * format changes; the break computation and seam widgets read this, never
   * a construction-time constant.
   */
  config: PaginationConfig
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    scriptPagination: {
      /** Toggle the paged preview: page-gap decorations on/off. */
      setPaginationEnabled: (enabled: boolean) => ReturnType
      /**
       * Switch the page geometry to the given script format. Busts the
       * per-node height cache and forces a full re-measure: a format switch
       * rewraps text (page margins + font overrides), so every cached block
       * height is potentially stale even though node refs are unchanged.
       */
      setPaginationFormat: (format: ScriptFormat) => ReturnType
    }
  }
}

/** The page-seam widget: bottom page edge → desk gap (page number) → next page top edge. */
function createPageGap(pageNumber: number, config: PaginationConfig): HTMLElement {
  const el = document.createElement('div')
  el.className = 'dl-page-gap'
  el.contentEditable = 'false'
  el.style.setProperty('--dl-page-margin-bottom', `${config.marginBottom}px`)
  el.style.setProperty('--dl-page-margin-top', `${config.marginTop}px`)
  el.style.setProperty('--dl-page-gap', `${config.pageGap}px`)
  const label = document.createElement('span')
  label.className = 'dl-page-number'
  label.textContent = String(pageNumber)
  el.appendChild(label)
  return el
}

function buildDecorations(state: EditorState, breaks: number[], config: PaginationConfig) {
  // doc.forEach 的 pos 即顶层块的起始位置;widget side:-1 插在块之前。
  const positions: number[] = []
  state.doc.forEach((_node, pos, index) => {
    if (breaks.includes(index)) positions.push(pos)
  })
  const widgets = positions.map((pos, pageIndex) =>
    Decoration.widget(pos, () => createPageGap(pageIndex + 2, config), {
      side: -1,
      key: `page-gap-${pageIndex}`,
      ignoreSelection: true,
    }),
  )
  return DecorationSet.create(state.doc, widgets)
}

const computedMargin = (el: HTMLElement, prop: 'marginTop' | 'marginBottom') => {
  const value = Number.parseFloat(
    el.ownerDocument.defaultView?.getComputedStyle(el)[prop] ?? '',
  )
  return Number.isNaN(value) ? 0 : value
}

/**
 * Footprint of any `.dl-page-gap` widgets rendered BETWEEN two sibling block
 * elements. PM draws the side:-1 widgets as direct children of view.dom, so
 * the offsetTop delta of two adjacent blocks includes the seam height in a
 * real browser; subtract it to keep block heights pure (jsdom: all 0).
 */
function gapFootprintBetween(from: HTMLElement, to: HTMLElement): number {
  let sum = 0
  let el = from.nextElementSibling
  while (el !== null && el !== to) {
    if (el.classList.contains('dl-page-gap')) {
      const gap = el as HTMLElement
      sum += gap.offsetHeight + computedMargin(gap, 'marginTop') + computedMargin(gap, 'marginBottom')
    }
    el = el.nextElementSibling
  }
  return sum
}

/**
 * Measure top-level block heights in doc order. Block DOMs are resolved via
 * `view.nodeDOM(pos)`, so `.dl-page-gap` widgets (which belong to no document
 * node) can never be mistaken for blocks.
 *
 * 测量约定:块高用“相邻块 offsetTop 差”测量(天然含块间 margin,避免
 * margin-collapsing 误差),再减去两块之间页缝 widget 的占位;最后一块没有
 * 后继,用 `offsetHeight + marginBottom`(getComputedStyle)。jsdom 下这些值
 * 全为 0,测试用 `Object.defineProperty` 打桩。
 */
function measureBlocks(view: EditorView, cache: Map<PMNode, number>): number[] {
  const blocks: { node: PMNode; dom: HTMLElement | null }[] = []
  view.state.doc.forEach((node, pos) => {
    const dom = view.nodeDOM(pos)
    blocks.push({ node, dom: dom instanceof HTMLElement ? dom : null })
  })
  const heights = new Array<number>(blocks.length).fill(0)
  let next: HTMLElement | null = null
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const { node, dom } = blocks[index]!
    if (!dom || dom.classList.contains('dl-branch-hidden')) continue
    heights[index] = cache.get(node) ?? (next
      ? next.offsetTop - dom.offsetTop - gapFootprintBetween(dom, next)
      : dom.offsetHeight + computedMargin(dom, 'marginBottom'))
    next = dom
  }
  // 只保留当前文档的节点, prune 已删除块的缓存项。
  cache.clear()
  blocks.forEach(({ node }, index) => cache.set(node, heights[index] ?? 0))
  return heights
}

/**
 * Editable paged preview: measures top-level block heights from the DOM,
 * caches them per node reference in extension storage, recomputes break
 * points with the pure `computePageBreaks`, and renders the seams as widget
 * decorations. The document itself is never touched — and while the preview
 * is off, normal mode pays nothing: no measurement, no transactions.
 */
export function ScriptPagination(format: ScriptFormat) {
  return Extension.create<Record<string, never>, ScriptPaginationStorage>({
    name: 'scriptPagination',

    addStorage() {
      return {
        enabled: false,
        heights: [],
        heightCache: new Map(),
        config: PAGINATION_CONFIGS[format],
      }
    },

    addCommands() {
      return {
        setPaginationEnabled:
          (enabled: boolean) =>
          ({ tr, dispatch }) => {
            // Dry run (editor.can()): report runnable without flipping the flag.
            if (!dispatch) return true
            this.storage.enabled = enabled
            tr.setMeta(scriptPaginationPluginKey, { refresh: true })
            return true
          },
        setPaginationFormat:
          (next: ScriptFormat) =>
          ({ tr, dispatch }) => {
            // Dry run (editor.can()): report runnable without touching storage.
            if (!dispatch) return true
            const config = PAGINATION_CONFIGS[next]
            if (config === this.storage.config) return true
            this.storage.config = config
            // 版式变了(页宽/字体覆盖会重排文本),所有缓存块高都可能失效:
            // 清空缓存与已测高度,下一轮测量全量重测并重新计算断点。
            this.storage.heightCache.clear()
            this.storage.heights = []
            tr.setMeta(scriptPaginationPluginKey, { refresh: true })
            return true
          },
      }
    },

    addProseMirrorPlugins() {
      const storage = this.storage
      return [
        new Plugin<PaginationPluginState>({
          key: scriptPaginationPluginKey,
          state: {
            init: () => ({ breaks: [], decorations: DecorationSet.empty }),
            apply(tr, value, _old, state) {
              if (!storage.enabled) {
                return value.breaks.length === 0
                  ? value
                  : { breaks: [], decorations: DecorationSet.empty }
              }
              const refresh = tr.getMeta(scriptPaginationPluginKey) !== undefined
              if (!refresh && !tr.docChanged) return value
              const breaks = computePageBreaks(storage.heights, storage.config.contentHeight)
              if (breaks.join() === value.breaks.join() && !refresh) return value
              return { breaks, decorations: buildDecorations(state, breaks, storage.config) }
            },
          },
          props: {
            decorations(state) {
              return scriptPaginationPluginKey.getState(state)?.decorations
            },
          },
          // 测量在视图层做:布局完成后读 DOM,高度变了才 dispatch 一次
          // refresh 事务(事务不再改 doc,循环有界)。
          view() {
            let timer: ReturnType<typeof setTimeout> | undefined
            const schedule = (view: EditorView, previous: EditorState) => {
              // 普通模式零开销:不测量、不 dispatch。
              if (!storage.enabled) return
              if (
                interactiveKey.getState(view.state) !== interactiveKey.getState(previous) &&
                (interactiveStructure(view.state.doc).groups.size || interactiveStructure(previous.doc).groups.size)
              ) storage.heightCache.clear()
              clearTimeout(timer)
              timer = setTimeout(() => {
                // A timer armed just before disable must not fire a residual
                // measurement — re-check the flag inside the callback.
                if (!storage.enabled) return
                const heights = measureBlocks(view, storage.heightCache)
                if (heights.join() === storage.heights.join()) return
                storage.heights = heights
                view.dispatch(view.state.tr.setMeta(scriptPaginationPluginKey, { refresh: true }))
              }, MEASURE_DEBOUNCE_MS)
            }
            return {
              update: schedule,
              destroy: () => clearTimeout(timer),
            }
          },
        }),
      ]
    },
  })
}
