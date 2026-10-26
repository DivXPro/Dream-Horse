# 格式 Toolbar 主题适配 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让格式 toolbar 在 light/dark 下继承系统 popover、accent 和 muted 主题。

**Architecture:** 只修改共享 CSS 的颜色来源，以主题令牌替换固定色并保留原色回退。布局、组件和交互不变。

**Tech Stack:** CSS、shadcn 主题令牌、Vitest。

## Global Constraints

- 不修改组件、格式转换、Tooltip 或布局，不新增依赖。
- 无令牌的 `script-react` 消费者保留原颜色回退。
- 直接在 `main` 工作区执行，不自动 commit、pull 或 push。

---

### Task 1: Toolbar 颜色令牌化

**Files:**
- Modify: `packages/script-react/src/styles.css:706-738`
- Test: `packages/script-react/src/test/format-panel.test.tsx`

**Interfaces:**
- Consumes: 宿主 `--popover`、`--popover-foreground`、`--border`、`--muted-foreground`、`--accent`、`--accent-foreground`。
- Produces: light/dark 自动适配的工具栏背景、文字、边框、计数和选中态。

- [x] **Step 1: Write the failing style contract test**

在 `format-panel.test.tsx` 增加 CSS 读取辅助与测试：

```ts
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const cssPath = ['packages/script-react/src/styles.css', 'src/styles.css']
  .map((path) => resolve(process.cwd(), path))
  .find(existsSync)
if (!cssPath) throw new Error('styles.css not found')
const css = readFileSync(cssPath, 'utf8')

function declarations(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`selector not found: ${selector}`)
  return css.slice(css.indexOf('{', start), css.indexOf('}', start))
}

it('uses theme tokens for the toolbar chrome and states', () => {
  expect(declarations('.dl-format-panel')).toContain('background: var(--popover, #fff)')
  expect(declarations('.dl-format-panel')).toContain(
    'color: var(--popover-foreground, #2a2f2c)',
  )
  expect(declarations('.dl-format-panel')).toContain('border: 1px solid var(--border, #d8dcd9)')
  expect(declarations('.dl-format-panel-option:hover')).toContain(
    'background: var(--accent, rgba(107, 115, 112, 0.12))',
  )
  expect(declarations('.dl-format-panel-option[data-selected]')).toContain(
    'background: var(--accent, rgba(107, 115, 112, 0.16))',
  )
  expect(declarations('.dl-format-panel-option[data-selected]')).toContain(
    'color: var(--accent-foreground, inherit)',
  )
  expect(declarations('.dl-format-panel-count')).toContain(
    'color: var(--muted-foreground, var(--dl-muted-color, #6b7370))',
  )
  expect(declarations('.dl-format-panel-count')).toContain(
    'border-left: 1px solid var(--border, #e3e7e4)',
  )
})
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npx vitest run --project script-react packages/script-react/src/test/format-panel.test.tsx`

Expected: 新测试 FAIL，当前声明使用固定背景、文字、边框和状态色。

- [x] **Step 3: Apply the token-based CSS**

将对应声明改为：

```css
.dl-format-panel {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--popover, #fff);
  border: 1px solid var(--border, #d8dcd9);
  border-radius: 6px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  padding: 3px 6px;
  font-size: 13px;
  color: var(--popover-foreground, #2a2f2c);
}
.dl-format-panel-option:hover {
  background: var(--accent, rgba(107, 115, 112, 0.12));
}
.dl-format-panel-option[data-selected] {
  background: var(--accent, rgba(107, 115, 112, 0.16));
  color: var(--accent-foreground, inherit);
  font-weight: 600;
}
.dl-format-panel-count {
  color: var(--muted-foreground, var(--dl-muted-color, #6b7370));
  font-size: 12px;
  border-left: 1px solid var(--border, #e3e7e4);
  padding-left: 6px;
}
```

- [x] **Step 4: Run focused tests and static checks**

Run: `npx vitest run --project script-react packages/script-react/src/test/format-panel.test.tsx`

Expected: 全部 PASS。

Run: `pnpm --filter @dreamloom/script-react lint && pnpm --filter @dreamloom/script-react build`

Expected: 类型检查和构建成功。

- [x] **Step 5: Run regression tests**

Run: `pnpm test`

Expected: 全仓测试任务全部成功。

- [x] **Step 6: Verify light/dark in the browser**

分别切换 light/dark，圈选文本并检查 hover、当前格式和 Tooltip。

Expected: light 保持浅色浮层；dark 使用深色 popover；图标、计数和边框清晰，hover/选中态跟随 accent，转换行为不变。
