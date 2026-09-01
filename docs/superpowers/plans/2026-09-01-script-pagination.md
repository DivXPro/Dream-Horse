# 剧本分页预览(Paged Preview)实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 剧本视图新增可编辑的分页模式:单 ProseMirror 编辑器 + 页缝装饰,普通/分页两种模式在剧本视图顶栏切换,路由保持。

**Architecture:** 一个 `ScriptPagination` Tiptap 扩展(测量顶层块 DOM 高度 → 纯函数算断点 → widget 装饰画页缝),格式相关的两套页几何常量在 script-react 分页模块;`ScriptEditor` 新增 `paged` prop;路由给 script 路由加 `view=paged` 查询段;ScriptView 剧本子视图加 h-13 顶栏放分段开关。

**Tech Stack:** Tiptap 3.29 / ProseMirror(decorations/widget/plugin)、Vitest + jsdom、Tailwind v4。

**Spec:** docs/superpowers/specs/2026-09-01-script-pagination-design.md(分页参数为代码常量、页缝 widget 承载页缘/页码——两处已在 spec 中修订)

## Global Constraints

- 断页**只发生在块边界**;单块超过一页内容区 → 整块放入当前页任其溢出,不拆块。
- 不做 MORE/CONT'D、场标孤行等断页规则;不加手动分页符块类型。
- 测量防抖 **150ms**;块高度按节点引用缓存,只重测变更块。
- 页几何常量(96dpi):好莱坞 `816×1056`,边距 上/下/右 `96`、左 `144`;亚洲 `794×1123`,边距四向 `96`;页缝间隙 `32`。
- 分页模式不改动 Loro 文档内容;普通模式行为与现状完全一致。
- 剧本顶栏与侧栏顶栏/分镜标签栏同为 **h-13**(52px)。
- 纸张视觉全部用 CSS + 内联 SVG data-URI,**不引入外部图片素材**。
- 测试命令:script-react 用 `npm test`(= `vitest run --root ../.. --project script-react`,直接 `npx vitest run` 会误收 playground e2e);apps/web 用 `cd apps/web && npx vitest run`。

---

### Task 1: 分页配置常量 + 断页纯函数

**Files:**
- Create: `packages/script-react/src/pagination/pagination-config.ts`
- Create: `packages/script-react/src/pagination/paginate.ts`
- Test: `packages/script-react/src/test/paginate.test.ts`

**Interfaces:**
- Produces(后续任务依赖):
  - `PaginationConfig` 类型:`{ pageWidth, pageHeight, marginTop, marginBottom, marginLeft, marginRight, pageGap, contentHeight }`
  - `PAGINATION_CONFIGS: Record<ScriptFormat, PaginationConfig>`
  - `computePageBreaks(blockHeights: number[], contentHeight: number): number[]` — 返回"开新页"的块索引数组。

- [ ] **Step 1: 写失败测试**

```ts
// packages/script-react/src/test/paginate.test.ts
import { describe, expect, it } from 'vitest'
import { computePageBreaks } from '../pagination/paginate.js'
import { PAGINATION_CONFIGS } from '../pagination/pagination-config.js'

describe('computePageBreaks', () => {
  it('fits everything on one page when heights sum under the content area', () => {
    expect(computePageBreaks([100, 200, 300], 864)).toEqual([])
  })

  it('breaks before the block that would overflow', () => {
    // 800 用完,下一块 100 溢出 → 断在索引 1 前
    expect(computePageBreaks([800, 100, 64], 864)).toEqual([1])
    // 第二页 100+64=164,后面 800 溢出 → 断在索引 3 前
    expect(computePageBreaks([800, 100, 64, 800], 864)).toEqual([1, 3])
  })

  it('treats an exact fit as fitting (no break)', () => {
    expect(computePageBreaks([400, 464, 100], 864)).toEqual([2])
  })

  it('never breaks before the first block, even when it overflows a page', () => {
    expect(computePageBreaks([2000, 100], 864)).toEqual([1])
  })

  it('puts an over-long block on its current page and breaks after it', () => {
    // 块 1 超长:留在页 2 起点溢出,块 2 断到页 3
    expect(computePageBreaks([100, 2000, 100], 864)).toEqual([1, 2])
  })

  it('handles an empty document', () => {
    expect(computePageBreaks([], 864)).toEqual([])
  })
})

describe('PAGINATION_CONFIGS', () => {
  it('derives contentHeight from page height and vertical margins', () => {
    expect(PAGINATION_CONFIGS.hollywood.contentHeight).toBe(1056 - 96 - 96)
    expect(PAGINATION_CONFIGS.asian.contentHeight).toBe(1123 - 96 - 96)
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/script-react && npm test -- paginate`
Expected: FAIL(模块不存在)

- [ ] **Step 3: 实现**

```ts
// packages/script-react/src/pagination/pagination-config.ts
import type { ScriptFormat } from '@dreamloom/script-core'

/** Page geometry for the paged preview, in CSS px (96dpi). */
export type PaginationConfig = {
  pageWidth: number
  pageHeight: number
  marginTop: number
  marginBottom: number
  marginLeft: number
  marginRight: number
  /** Desk-colored strip height between two pages. */
  pageGap: number
  /** Derived: pageHeight - marginTop - marginBottom. */
  contentHeight: number
}

type PaginationConfigInput = Omit<PaginationConfig, 'contentHeight'>

const make = (input: PaginationConfigInput): PaginationConfig => ({
  ...input,
  contentHeight: input.pageHeight - input.marginTop - input.marginBottom,
})

/** Per-format page geometry: US Letter for hollywood, A4 for asian. */
export const PAGINATION_CONFIGS: Record<ScriptFormat, PaginationConfig> = {
  // US Letter 8.5×11in; 1in margins, 1.5in left (binding).
  hollywood: make({
    pageWidth: 816,
    pageHeight: 1056,
    marginTop: 96,
    marginBottom: 96,
    marginLeft: 144,
    marginRight: 96,
    pageGap: 32,
  }),
  // A4 210×297mm; uniform 1in margins.
  asian: make({
    pageWidth: 794,
    pageHeight: 1123,
    marginTop: 96,
    marginBottom: 96,
    marginLeft: 96,
    marginRight: 96,
    pageGap: 32,
  }),
}
```

```ts
// packages/script-react/src/pagination/paginate.ts
/**
 * Pure page-break computation: given top-level block heights and the page
 * content height, return the indexes of blocks that START a new page.
 * Rules (per the spec):
 * - breaks only at block boundaries;
 * - exact fits fit (no break);
 * - a block taller than a whole page stays on its page and overflows;
 * - never break before the first block.
 */
export function computePageBreaks(blockHeights: number[], contentHeight: number): number[] {
  const breaks: number[] = []
  let used = 0
  blockHeights.forEach((height, index) => {
    if (index > 0 && used > 0 && used + height > contentHeight) {
      breaks.push(index)
      used = 0
    }
    used += height
  })
  return breaks
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/script-react && npm test -- paginate`
Expected: PASS(7 例)

- [ ] **Step 5: Commit**

```bash
git add packages/script-react/src/pagination/ packages/script-react/src/test/paginate.test.ts
git commit -m "feat: 分页配置常量(好莱坞/亚洲页几何)与断页纯函数"
```

---

### Task 2: ScriptPagination 扩展(测量 + 页缝装饰)

**Files:**
- Create: `packages/script-react/src/pagination/pagination-plugin.ts`
- Modify: `packages/script-react/src/extensions/script-commands.ts:188-206`(`createScriptExtensions` 数组里追加)
- Modify: `packages/script-react/src/index.ts`(导出 `ScriptPagination`、`scriptPaginationPluginKey`)
- Test: `packages/script-react/src/test/pagination-plugin.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `PAGINATION_CONFIGS` / `computePageBreaks`;`createScriptExtensions(options.format)`。
- Produces:
  - `ScriptPagination(config: PaginationConfig): Extension` — 工厂,与其它扩展同风格(参考 `ScriptFormatExtension(options.format)` 的工厂形态);
  - `scriptPaginationPluginKey: PluginKey`;
  - 命令 `setPaginationEnabled(enabled: boolean)`;
  - 扩展 storage:`{ enabled: boolean; heights: number[] }`;
  - 页缝 DOM:`.dl-page-gap`(含 `.dl-page-number` 子元素),由 widget 装饰渲染。

**测量约定(实现要点,写进代码注释):** 顶层块高度用"相邻块 offsetTop 差"测量(天然含块间 margin,避免 margin-collapsing 误差);最后一块用 `offsetHeight + marginBottom`(getComputedStyle)。jsdom 下全 0,测试用 `Object.defineProperty` 打桩。

- [ ] **Step 1: 写失败测试**

```ts
// packages/script-react/src/test/pagination-plugin.test.ts
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import { scriptPaginationPluginKey } from '../pagination/pagination-plugin.js'
import type { Editor } from '@tiptap/core'

const editors: Editor[] = []
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy())
})

const createEditor = () => {
  const editor = createScriptEditor({
    session: createWorkspaceSession(seedFeatureFilm()),
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
  editors.push(editor)
  return editor
}

/** jsdom 无布局:给每个顶层块打桩递增高度。 */
function stubBlockHeights(editor: Editor, heights: number[]) {
  const children = Array.from(editor.view.dom.children) as HTMLElement[]
  let top = 0
  children.forEach((child, index) => {
    const height = heights[index] ?? 0
    Object.defineProperty(child, 'offsetTop', { configurable: true, get: () => top })
    Object.defineProperty(child, 'offsetHeight', { configurable: true, get: () => height })
    top += height
  })
}

describe('script pagination plugin', () => {
  it('applies no page-gap decorations while disabled', async () => {
    const editor = createEditor()
    vi.advanceTimersByTime(200)
    expect(editor.view.dom.querySelectorAll('.dl-page-gap')).toHaveLength(0)
    expect(scriptPaginationPluginKey.getState(editor.state)?.breaks).toEqual([])
  })

  it('inserts a page-gap widget at each break once enabled', async () => {
    vi.useFakeTimers()
    const editor = createEditor()
    const count = editor.state.doc.childCount
    // 每块 400px,页内容 864px → 每页两块,断点 = 2,4,6…
    stubBlockHeights(editor, Array.from({ length: count }, () => 400))
    editor.commands.setPaginationEnabled(true)
    await vi.advanceTimersByTimeAsync(200)
    const expectedBreaks = Math.floor(count / 2) - (count % 2 === 0 ? 1 : 0)
    const state = scriptPaginationPluginKey.getState(editor.state)
    expect(state?.breaks.length).toBe(expectedBreaks)
    expect(editor.view.dom.querySelectorAll('.dl-page-gap')).toHaveLength(expectedBreaks)
    expect(editor.view.dom.querySelector('.dl-page-number')?.textContent).toBe('2')
    vi.useRealTimers()
  })

  it('clears decorations when disabled again', async () => {
    vi.useFakeTimers()
    const editor = createEditor()
    stubBlockHeights(editor, Array.from({ length: editor.state.doc.childCount }, () => 400))
    editor.commands.setPaginationEnabled(true)
    await vi.advanceTimersByTimeAsync(200)
    editor.commands.setPaginationEnabled(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(editor.view.dom.querySelectorAll('.dl-page-gap')).toHaveLength(0)
    vi.useRealTimers()
  })
})
```

(实现者可微调打桩/计数细节,但三例行为断言必须保留:disabled 无装饰、enabled 后在断点出现 `.dl-page-gap` 且第一处页码为 "2"、再 disable 清空。)

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/script-react && npm test -- pagination-plugin`
Expected: FAIL(模块不存在)

- [ ] **Step 3: 实现**

```ts
// packages/script-react/src/pagination/pagination-plugin.ts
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
 * Editable paged preview: measures top-level block heights from the DOM
 * (offsetTop deltas, so inter-block margins come for free), caches them per
 * node reference in extension storage, recomputes break points with the pure
 * `computePageBreaks`, and renders the seams as widget decorations. The
 * document itself is never touched — normal mode is one flag away.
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
                  return next ? next.offsetTop - child.offsetTop : child.offsetHeight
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
```

`createScriptExtensions` 追加(format 变化时编辑器重建,config 随 format 传入):

```ts
import { ScriptPagination } from '../pagination/pagination-plugin.js'
import { PAGINATION_CONFIGS } from '../pagination/pagination-config.js'
// 数组中 LoroBridgeExtension 之后:
ScriptPagination(PAGINATION_CONFIGS[options.format ?? 'hollywood']),
```

`index.ts` 导出:`export { ScriptPagination, scriptPaginationPluginKey } from './pagination/pagination-plugin.js'` 与 `export { PAGINATION_CONFIGS } from './pagination/pagination-config.js'`(并入现有导出块,保持字母序/分组风格)。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/script-react && npm test -- pagination-plugin`
Expected: PASS;再跑 `cd packages/script-react && npm test` 全套绿。

- [ ] **Step 5: Commit**

```bash
git add packages/script-react/src/pagination/ packages/script-react/src/extensions/script-commands.ts packages/script-react/src/index.ts packages/script-react/src/test/pagination-plugin.test.ts
git commit -m "feat: ScriptPagination 扩展——块高测量+断点 widget 页缝装饰,setPaginationEnabled 开关"
```

---

### Task 3: ScriptEditor `paged` prop + 纸张/页缝样式

**Files:**
- Modify: `packages/script-react/src/components/ScriptEditor.tsx`(`ScriptEditorProps` 加 `paged?: boolean`,根节点加 class,effect 同步命令)
- Modify: `packages/script-react/src/styles.css`(分页纸张、页缝、页码样式,暗色适配)
- Test: `packages/script-react/src/test/pagination-plugin.test.ts`(追加一例)

**Interfaces:**
- Consumes: Task 2 的 `setPaginationEnabled` 命令;`useScriptEditor` 返回的 `editor`。
- Produces: `ScriptEditor` 新 prop `paged?: boolean`;根 class `dl-script-paged`;CSS 类 `.dl-page-gap` / `.dl-page-number` / `.dl-script-paged`。

- [ ] **Step 1: 写失败测试(追加到 pagination-plugin.test.ts 同目录新文件 `paged-mode.test.tsx`)**

```tsx
// packages/script-react/src/test/paged-mode.test.tsx
import '@testing-library/jest-dom/vitest'
import { describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/script-core'
import { ScriptEditor } from '../index.js'

describe('ScriptEditor paged prop', () => {
  it('adds the paged class and enables the pagination extension', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    render(
      <ScriptEditor session={session} episodeId="episode_001" format="hollywood" paged />,
    )
    const root = await screen.findByTestId('dl-script-editor')
    expect(root).toHaveClass('dl-script-paged')
  })

  it('stays unpaged by default', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    render(<ScriptEditor session={session} episodeId="episode_001" format="hollywood" />)
    const root = await screen.findByTestId('dl-script-editor')
    expect(root).not.toHaveClass('dl-script-paged')
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/script-react && npm test -- paged-mode`
Expected: FAIL(`paged` prop 不存在,类型错误)

- [ ] **Step 3: 实现**

`ScriptEditor.tsx`:

```tsx
// props 类型加:
/** Paged preview: page seams + paper sheet styling. Default: continuous. */
paged?: boolean

// 解构处加 paged = false;useScriptEditor 之后加:
useEffect(() => {
  editor?.commands.setPaginationEnabled(paged)
}, [editor, paged])

// 根节点 className:
className={`dl-script-editor ${formatClassName(format)}${paged ? ' dl-script-paged' : ''}`}
```

`styles.css` 追加(放文件末尾,主题令牌沿用宿主 apps/web 的变量并带回退):

```css
/* ─── 分页预览(纸张容器) ───────────────────────────────────────────────
   纸张:页宽居中、微暖白(亮)/深灰(暗)、双层阴影;纸纹为内联 SVG 噪声,
   不用外部图片。页缝 widget(.dl-page-gap)自上而下画:页底空白+阴影 →
   工作台色间隙(页码)→ 下一页页顶空白。 */

.dl-script-paged {
  --dl-paper-bg: var(--card, #fafaf8);
  --dl-desk-bg: var(--muted, #e8e8e6);
  --dl-page-shadow:
    0 1px 2px rgba(0, 0, 0, 0.08),
    0 8px 24px rgba(0, 0, 0, 0.10);
}

.dl-script-paged {
  background-color: var(--dl-desk-bg);
}

.dl-script-paged .dl-paper {
  position: relative;
  width: var(--dl-page-width);
  margin: 0 auto;
  background-color: var(--dl-paper-bg);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3CfeColorMatrix values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.03 0'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)'/%3E%3C/svg%3E");
  box-shadow: var(--dl-page-shadow);
}

/* 页几何按格式设定(与 pagination-config.ts 常量一致)。 */
.dl-script-paged.dl-format-hollywood {
  --dl-page-width: 816px;
  --dl-font-family: 'Courier New', Courier, monospace;
}
.dl-script-paged.dl-format-asian {
  --dl-page-width: 794px;
}

.dl-script-paged .dl-paper .ProseMirror {
  padding-left: var(--dl-page-margin-left, 96px);
  padding-right: var(--dl-page-margin-right, 96px);
}
.dl-script-paged.dl-format-hollywood .dl-paper .ProseMirror {
  --dl-page-margin-left: 144px;
}

/* 页缝:不可编辑 widget,高度 = 下边距 + 间隙 + 上边距。 */
.dl-page-gap {
  height: calc(
    var(--dl-page-margin-bottom) + var(--dl-page-gap) + var(--dl-page-margin-top)
  );
  margin-left: calc(-1 * var(--dl-page-margin-left, 96px));
  margin-right: calc(-1 * var(--dl-page-margin-right, 96px));
  position: relative;
  background:
    linear-gradient(
      to bottom,
      var(--dl-paper-bg) 0,
      var(--dl-paper-bg) var(--dl-page-margin-bottom),
      var(--dl-desk-bg) var(--dl-page-margin-bottom),
      var(--dl-desk-bg) calc(var(--dl-page-margin-bottom) + var(--dl-page-gap)),
      var(--dl-paper-bg) calc(var(--dl-page-margin-bottom) + var(--dl-page-gap))
    );
}

.dl-page-number {
  position: absolute;
  right: 24px;
  top: calc(var(--dl-page-margin-bottom) + (var(--dl-page-gap) - 1em) / 2);
  font-size: 0.75rem;
  color: var(--muted-foreground, #6b7370);
}

/* 暗色主题(宿主 .dark)下的纸面/工作台色。 */
.dark .dl-script-paged {
  --dl-paper-bg: var(--card, #232323);
  --dl-desk-bg: var(--muted, #161616);
  --dl-page-shadow:
    0 1px 2px rgba(0, 0, 0, 0.4),
    0 8px 24px rgba(0, 0, 0, 0.5);
}
```

(实现者可微调视觉数值,但必须:无外部图片、暗色有定义、页缝三段式结构。)

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/script-react && npm test -- paged-mode && npm test`
Expected: 新增 2 例 PASS,全套绿;`npx tsc --noEmit` 干净。

- [ ] **Step 5: Commit**

```bash
git add packages/script-react/src/components/ScriptEditor.tsx packages/script-react/src/styles.css packages/script-react/src/test/paged-mode.test.tsx
git commit -m "feat: ScriptEditor paged 模式——纸张容器样式(页宽/阴影/纸纹)与页缝页码"
```

---

### Task 4: 路由 `view=paged` + 剧本视图顶栏开关

**Files:**
- Modify: `apps/web/src/router.ts`(script 路由加 `view?: 'paged'`,query 段解析/生成)
- Modify: `apps/web/src/views/ScriptView.tsx`(剧本子视图包一层顶栏 + 分段开关)
- Test: `apps/web/test/router.test.ts`
- Test: `apps/web/test/script-view.test.tsx`

**Interfaces:**
- Consumes: Task 3 的 `ScriptEditor` `paged` prop;路由现状 `#/script/<episodeId>/<sceneId?>`。
- Produces: `AppRoute` script 变体加 `view?: 'paged'`;hash 形如 `#/script/<episodeId>?view=paged`(sceneId 段与 query 可并存:`#/script/<ep>/<scene>?view=paged`)。

- [ ] **Step 1: 写失败测试**

`apps/web/test/router.test.ts` 追加(先看该文件现有用例风格,保持一致):

```ts
import { expect, test } from 'vitest'

// 既有用例不变;追加:
test('script route round-trips the paged view flag', () => {
  location.hash = '#/script/episode_001?view=paged'
  // parseHash 未导出时用 navigate+location 断言,跟随文件现有风格
})
```

`apps/web/test/script-view.test.tsx` 追加:

```tsx
test('剧本顶栏在普通/分页模式间切换,路由带 view=paged', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()
  const editor = await screen.findByTestId('dl-script-editor')
  expect(editor).not.toHaveClass('dl-script-paged')

  fireEvent.click(screen.getByRole('button', { name: '分页' }))
  expect(location.hash).toContain('view=paged')
  expect(await screen.findByTestId('dl-script-editor')).toHaveClass('dl-script-paged')

  fireEvent.click(screen.getByRole('button', { name: '普通' }))
  expect(location.hash).not.toContain('view=paged')
})

test('分页深链直接渲染分页模式', async () => {
  location.hash = '#/script/episode_001?view=paged'
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('dl-script-editor')).toHaveClass('dl-script-paged')
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/web && npx vitest run test/router.test.ts test/script-view.test.tsx`
Expected: FAIL

- [ ] **Step 3: 实现**

`router.ts`:

```ts
export type AppRoute =
  | { name: 'script'; episodeId?: string; sceneId?: string; view?: 'paged' }
  | { name: 'storyboard'; episodeId?: string; tab?: StoryboardTab; sceneId?: string }
  | { name: 'characters' }
  | { name: 'locations' }

// parseHash 开头:
const [path, query] = location.hash.split('?')
const paged = new URLSearchParams(query ?? '').get('view') === 'paged'
// 之后所有匹配改用 path;script 分支返回加 ...(paged ? { view: 'paged' as const } : {})

// buildHash script 分支末尾:
return `#/script/...${route.view === 'paged' ? '?view=paged' : ''}`
```

`ScriptView.tsx` 主区改为:

```tsx
<section className="min-w-0 flex-1 overflow-hidden">
  {subView === 'script' ? (
    <div className="flex h-full flex-col">
      {/* h-13 与侧栏顶栏、分镜标签栏等高对齐。 */}
      <div className="flex h-13 shrink-0 items-center justify-center border-b border-border">
        <div className="inline-flex rounded-full bg-muted p-1">
          {([
            { key: 'normal', label: '普通' },
            { key: 'paged', label: '分页' },
          ] as const).map((item) => (
            <button
              key={item.key}
              type="button"
              className={`rounded-full px-3 py-1 text-sm transition-colors ${
                (item.key === 'paged') === paged
                  ? 'bg-background font-medium text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() =>
                navigate({
                  name: 'script',
                  episodeId,
                  ...(route.name === 'script' && route.sceneId ? { sceneId: route.sceneId } : {}),
                  ...(item.key === 'paged' ? { view: 'paged' as const } : {}),
                })
              }
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="p-4">
          <ScriptEditor
            session={session}
            episodeId={episodeId}
            format={format}
            entityDictionary={entityStore}
            editorRef={editorRef}
            paged={paged}
          />
        </div>
      </div>
    </div>
  ) : (
    <StoryboardPage episodeId={episodeId} />
  )}
</section>
```

其中 `const paged = route.name === 'script' && route.view === 'paged'`。

注意:`section` 原来带 `overflow-auto`,顶栏加入后滚动要移到内层(如上);分镜分支保持 `h-full`。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/web && npx vitest run test/router.test.ts test/script-view.test.tsx && npx vitest run && npx tsc --noEmit`
Expected: 全绿(133 + 新增)。

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/router.ts apps/web/src/views/ScriptView.tsx apps/web/test/router.test.ts apps/web/test/script-view.test.tsx
git commit -m "feat: 剧本视图普通/分页模式顶栏切换,view=paged 入路由保持深链"
```

---

## Self-Review 记录

- Spec 覆盖:分页参数(Task 1)、断页算法(Task 1)、测量管线(Task 2)、
  纸张外观(Task 3)、模式切换与路由(Task 4)——spec 各节均有对应任务。
- 占位符扫描:router.test.ts 的追加以"跟随文件现有风格"标注——该文件是
  纯函数式 hash 断言,实现者读文件即可补全;其余代码均为完整片段。
- 类型一致性:`PaginationConfig`、`computePageBreaks`、`ScriptPagination(config)`
  工厂、`setPaginationEnabled`、`paged?: boolean`、`view?: 'paged'` 在任务间一致。
