# 自由文本块 Placeholder 脱离布局 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让五类空白自由文本块的提示和括注括号不再挤占光标位置。

**Architecture:** 保留现有 decoration 和伪元素，仅在共享 placeholder CSS 上增加零高度浮动。通过样式契约测试防止提示重新进入正常文本布局。

**Tech Stack:** CSS、ProseMirror decorations、TypeScript、Vitest。

## Global Constraints

- 覆盖 `action / dialogue / parenthetical / subtitle / note`。
- 不修改文档、decorations、转换或输入逻辑，不新增依赖。
- 保留原提示内容、颜色、括号顺序和亚洲格式标记。
- 直接在 `main` 工作区执行，不自动 commit、pull 或 push。

---

### Task 1: Placeholder 零高度浮动

**Files:**
- Modify: `packages/script-react/src/styles.css:409-418`
- Test: `packages/script-react/src/test/block-placeholder.test.tsx`

**Interfaces:**
- Consumes: 现有 `.dl-block-empty::before` 与 `.dl-block-empty::after` 样式钩子。
- Produces: 通用提示伪元素均为 `float: left; height: 0`；空块保留一行最小高度；括注使用格式专属绝对定位，提示和括号均不挤压光标。

- [x] **Step 1: Write the failing style contract test**

在 `block-placeholder.test.tsx` 增加 CSS 读取与测试：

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

it('keeps placeholder pseudo-elements out of the text layout', () => {
  expect(declarations('.dl-block-empty')).toContain('min-height: 1em')
  for (const selector of ['.dl-block-empty::before', '.dl-block-empty::after']) {
    const block = declarations(selector)
    expect(block, selector).toContain('float: left')
    expect(block, selector).toContain('height: 0')
  }
  expect(declarations("[data-block-type='parenthetical'].dl-block-empty")).toContain(
    'position: relative',
  )
  expect(declarations("[data-block-type='parenthetical'].dl-block-empty::before")).toContain(
    'position: absolute',
  )
  expect(declarations("[data-block-type='parenthetical'].dl-block-empty::before")).toContain(
    'left: 0',
  )
  expect(declarations("[data-block-type='parenthetical'].dl-block-empty::after")).toContain(
    'position: absolute',
  )
  expect(declarations("[data-block-type='parenthetical'].dl-block-empty::after")).toContain(
    'left: 2.5em',
  )
  expect(
    declarations(".dl-format-asian [data-block-type='parenthetical'].dl-block-empty::after"),
  ).toContain('left: 3em')
})
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npx vitest run --project script-react packages/script-react/src/test/block-placeholder.test.tsx`

Expected: 新测试 FAIL，两个声明块均缺少 `float: left` 和 `height: 0`。

- [x] **Step 3: Apply the minimal CSS change**

将两个声明块改为：

```css
.dl-block-empty {
  min-height: 1em;
}
.dl-block-empty::before {
  content: attr(data-placeholder);
  color: var(--dl-placeholder-color, #9aa29e);
  float: left;
  height: 0;
  pointer-events: none;
}
.dl-block-empty::after {
  color: var(--dl-placeholder-color, #9aa29e);
  float: left;
  height: 0;
}
[data-block-type='parenthetical'].dl-block-empty {
  position: relative;
}
[data-block-type='parenthetical'].dl-block-empty::before {
  position: absolute;
  left: 0;
}
[data-block-type='parenthetical'].dl-block-empty::after {
  position: absolute;
  left: 2.5em;
}
.dl-format-asian [data-block-type='parenthetical'].dl-block-empty::after {
  left: 3em;
}
```

- [x] **Step 4: Run focused tests and static checks**

Run: `npx vitest run --project script-react packages/script-react/src/test/block-placeholder.test.tsx`

Expected: 全部 PASS。

Run: `pnpm --filter @dreamloom/script-react lint && pnpm --filter @dreamloom/script-react build`

Expected: 类型检查与构建成功。

- [x] **Step 5: Run regression tests**

Run: `pnpm test`

Expected: 全仓测试任务全部成功。

- [x] **Step 6: Verify all placeholder types in the browser**

分别创建空白的动作、台词、括注、字幕和旁注，聚焦并输入首字符。

Expected: 提示可见时光标位于块起始位置；提示不占布局空间；输入后提示消失；括注括号仍成对且顺序正确。
