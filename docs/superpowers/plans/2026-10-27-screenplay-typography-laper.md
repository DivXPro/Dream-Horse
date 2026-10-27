# 剧本文字样式对齐 Laper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 对齐 Laper 的 Hollywood 字体回退、文字层级与段落节奏，同时保持现有对白栏宽、对齐和分页几何。

**Architecture:** 产品改动集中在 `packages/script-react/src/styles.css`，不触碰文档模型或编辑器行为。新增一个直接读取样式表的 Vitest 契约测试，沿用现有 `paper-desk-theme.test.ts` 的测试模式。

**Tech Stack:** CSS、React、Tiptap、Vitest、pnpm、Playwright 浏览器验证。

## Global Constraints

- 字号保持 `16px`，行高保持 `1.8`。
- 普通非分页模式与亚洲格式不变。
- 对白栏宽、逐行居中和字重不变；页宽、页边距、页高和页缝不变。
- 不改变 ProseMirror 文档、Loro 数据、格式切换、结构化字段、选区或导出逻辑。
- 保留工作区已有的结构化块光标改动；不提交或覆盖用户现有改动。

---

### Task 1: Hollywood 文字样式契约与实现

**Files:**
- Create: `packages/script-react/src/test/screenplay-typography.test.ts`
- Modify: `packages/script-react/src/styles.css:98-165,862-865`

**Interfaces:**
- Consumes: 现有 `.dl-format-hollywood`、`[data-block-type]` 与 `.dl-script-paged` CSS 选择器。
- Produces: 明确的 Hollywood 分页字体栈，以及场标题、角色名、括注和转场的样式契约；无新增 TypeScript API。

- [x] **Step 1: 写入失败的计算样式测试**

创建 `packages/script-react/src/test/screenplay-typography.test.ts`。测试把真实 `styles.css` 注入 jsdom，渲染 Hollywood 块并读取 `getComputedStyle`，避免只检查源码文本：

```ts
function renderBlock(type: string, followingAction = false) {
  const root = document.createElement('div')
  root.className = 'dl-script-editor dl-script-paged dl-format-hollywood'
  const pane = document.createElement('div')
  pane.className = 'dl-editor-pane'
  const proseMirror = document.createElement('div')
  proseMirror.className = 'ProseMirror'
  const block = document.createElement('div')
  block.dataset.blockType = type
  block.textContent = '123凌晨三点。'
  if (followingAction) {
    const action = document.createElement('div')
    action.dataset.blockType = 'action'
    proseMirror.append(action)
  }
  proseMirror.append(block)
  pane.append(proseMirror)
  root.append(pane)
  document.body.append(root)
  return { root, block }
}
```

分别断言分页字体变量、普通块 `2px` 间距、后续场标题 `22pt / 0.67em / 500`、首个场标题顶部为零、角色名与转场字重 `500`，以及括注 `italic / 0.5`。

- [x] **Step 2: 运行测试并确认当前实现不满足契约**

Run: `npx vitest run packages/script-react/src/test/screenplay-typography.test.ts --project script-react`

Result: RED，5 个初始测试均因旧字体栈、间距、字重和括注样式失败。jsdom 不展开 `var()` 字体声明，因此字体断言改为根元素的 `--dl-font-family` 计算值后，仍因旧字体栈正确失败。

- [x] **Step 3: 最小修改 CSS**

在 `packages/script-react/src/styles.css` 中：

1. 保留共用清零规则，增加 Hollywood 普通块 `margin: 2px 0`。
2. 场标题改为 `margin: 22pt 0 0.67em; font-weight: 500`。
3. 角色名与转场增加 `font-weight: 500`，不改变栏宽或对齐。
4. 括注增加 `font-style: italic; opacity: 0.5`。
5. 分页 Hollywood 字体变量改为 `'Courier New', Courier, 'Noto Serif SC', 'Songti SC', 'Songti TC', SimSun, serif`。
6. 更新相邻注释，保留首个场标题顶部为零的既有规则。

- [x] **Step 4: 重跑契约测试并确认通过**

Run: `npx vitest run packages/script-react/src/test/screenplay-typography.test.ts --project script-react`

Result: 6 个测试全部 PASS；新增的首个/后续场标题用例同时覆盖两种间距行为。

- [x] **Step 5: 运行包级标准验证**

Run: `pnpm --filter @dreamloom/script-react test`
Expected: 全部既有测试与新增测试 PASS。

Run: `pnpm --filter @dreamloom/script-react lint`
Expected: TypeScript 无错误。

Run: `pnpm --filter @dreamloom/script-react build`
Expected: 构建成功。

- [x] **Step 6: 实际剧本页验收**

启动项目现有开发服务，在内置浏览器打开实际剧本页，使用 Hollywood 分页模式检查 `123凌晨三点。`、场标题、角色名、括注、对白和转场。确认数字仍为 Courier 风格、中文为明确的宋体类回退，括注斜体弱化，场标题和角色名为中等字重，普通块间距增加且首个场标题无额外顶部间距。再切换亚洲格式与普通模式，确认其字体和布局未发生非目标变化。
