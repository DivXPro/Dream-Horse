import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorState } from '@tiptap/pm/state'
import { computePageBreaks } from './paginate.js'
import type { PaginationConfig } from './pagination-config.js'

export const scriptPaginationPluginKey = new PluginKey<PaginationPluginState>('scriptPagination')

const MEASURE_DEBOUNCE_MS = 150

type PaginationPluginState = {
  /** Indexes of blocks that start a new page (see paginate.ts). */
  breaks: number[]
  decorations: DecorationSet
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    scriptPagination: {
      /** Toggle the paged preview: page-gap decorations on/off. */
      setPaginationEnabled: (enabled: boolean) => ReturnType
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

/**
 * Editable paged preview: measures top-level block heights from the DOM,
 * caches them in extension storage, recomputes break points with the pure
 * `computePageBreaks`, and renders the seams as widget decorations. The
 * document itself is never touched — normal mode is one flag away.
 *
 * 测量约定:顶层块高度用“相邻块 offsetTop 差”测量(天然含块间 margin,
 * 避免 margin-collapsing 误差);最后一块没有后继,用 `offsetHeight +
 * marginBottom`(getComputedStyle)。jsdom 下这些值全为 0,测试用
 * `Object.defineProperty` 打桩。
 */
export function ScriptPagination(config: PaginationConfig) {
  return Extension.create<Record<string, never>, { enabled: boolean; heights: number[] }>({
    name: 'scriptPagination',

    addStorage() {
      return { enabled: false, heights: [] }
    },

    addCommands() {
      return {
        setPaginationEnabled:
          (enabled: boolean) =>
          ({ editor, tr, dispatch }) => {
            this.storage.enabled = enabled
            if (dispatch) tr.setMeta(scriptPaginationPluginKey, { refresh: true })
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
              const breaks = computePageBreaks(storage.heights, config.contentHeight)
              if (breaks.join() === value.breaks.join() && !refresh) return value
              return { breaks, decorations: buildDecorations(state, breaks, config) }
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
            const schedule = (view: import('@tiptap/pm/view').EditorView) => {
              clearTimeout(timer)
              timer = setTimeout(() => {
                const children = Array.from(view.dom.children) as HTMLElement[]
                const heights = children.map((child, index) => {
                  const next = children[index + 1]
                  // 相邻块 offsetTop 差天然含块间 margin;最后一块退回
                  // offsetHeight + marginBottom(无后继可相减)。
                  if (next) return next.offsetTop - child.offsetTop
                  const marginBottom = Number.parseFloat(
                    view.dom.ownerDocument.defaultView?.getComputedStyle(child).marginBottom ?? '',
                  )
                  return child.offsetHeight + (Number.isNaN(marginBottom) ? 0 : marginBottom)
                })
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
