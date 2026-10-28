# 写作侧栏长文本悬停滚动 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让写作侧栏的剧集名称与场次标题共用单行裁切、悬停横向滚动实现。

**Architecture:** 在 `@dreamloom/script-react` 提供无状态的 `HoverScrollText` 行内组件及共享 CSS；Web 剧集列表和包内场次大纲只负责传入各自内容。CSS container query 单位计算文本位移，不新增 JavaScript 测量或状态。

**Tech Stack:** React 19、TypeScript、CSS container queries、Vitest、Testing Library、Vite。

## Global Constraints

- 剧集名称和场次标题必须始终单行；只有超出可视宽度的文本在悬停时滚动。
- 悬停延迟 300ms，滚动动画为 2.4s `ease-in-out`，终点恰好显示文本末尾。
- 保留剧集选择、重命名、删除菜单和场次定位行为。
- 不新增依赖，不改动工作区中与本需求无关的现有修改。

---

### Task 1: 共享 HoverScrollText 组件

**Files:**
- Create: `packages/script-react/src/components/HoverScrollText.tsx`
- Create: `packages/script-react/src/test/HoverScrollText.test.tsx`
- Modify: `packages/script-react/src/index.ts`
- Modify: `packages/script-react/src/styles.css`

**Interfaces:**
- Produces: `HoverScrollText({ children }: { children: ReactNode }): ReactElement`
- Produces DOM: 外层 `.dl-hover-scroll` 包裹唯一内层 `.dl-hover-scroll-text`。

- [ ] **Step 1: 写失败的组件结构与样式契约测试**

```tsx
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { HoverScrollText } from '../index.js'

describe('HoverScrollText', () => {
  it('wraps inline content in the shared clipping and scrolling structure', () => {
    const { container } = render(
      <HoverScrollText><span>很长的标题</span></HoverScrollText>,
    )
    const clip = container.firstElementChild
    const text = clip?.firstElementChild
    expect(clip).toHaveClass('dl-hover-scroll')
    expect(text).toHaveClass('dl-hover-scroll-text')
    expect(text?.textContent).toBe('很长的标题')
  })

  it('defines single-line clipping and a width-aware hover animation', () => {
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
    expect(css).toContain('container-type: inline-size')
    expect(css).toContain('white-space: nowrap')
    expect(css).toContain('.dl-hover-scroll:hover .dl-hover-scroll-text')
    expect(css).toContain('translateX(min(0px, calc(100cqw - 100%)))')
    expect(css).toContain('2.4s ease-in-out 300ms both')
  })
})
```

- [ ] **Step 2: 运行测试并确认因组件不存在而失败**

Run: `npx vitest run packages/script-react/src/test/HoverScrollText.test.tsx`
Expected: FAIL，无法从 `../index.js` 导入 `HoverScrollText`。

- [ ] **Step 3: 实现最小组件并导出**

```tsx
import type { ReactNode } from 'react'

export function HoverScrollText({ children }: { children: ReactNode }) {
  return (
    <span className="dl-hover-scroll">
      <span className="dl-hover-scroll-text">{children}</span>
    </span>
  )
}
```

在 `packages/script-react/src/index.ts` 添加：

```ts
export { HoverScrollText } from './components/HoverScrollText.js'
```

- [ ] **Step 4: 添加共享 CSS**

```css
.dl-hover-scroll {
  display: block;
  overflow: hidden;
  container-type: inline-size;
}

.dl-hover-scroll-text {
  display: inline-block;
  white-space: nowrap;
}

.dl-hover-scroll:hover .dl-hover-scroll-text {
  animation: dl-hover-scroll 2.4s ease-in-out 300ms both;
}

@keyframes dl-hover-scroll {
  from { transform: translateX(0); }
  to { transform: translateX(min(0px, calc(100cqw - 100%))); }
}
```

- [ ] **Step 5: 运行测试并确认通过**

Run: `npx vitest run packages/script-react/src/test/HoverScrollText.test.tsx`
Expected: 2 tests PASS。

- [ ] **Step 6: 提交共享组件**

```bash
git add packages/script-react/src/components/HoverScrollText.tsx packages/script-react/src/test/HoverScrollText.test.tsx packages/script-react/src/index.ts packages/script-react/src/styles.css
git commit -m "feat(script): add shared hover scrolling text"
```

### Task 2: 剧集和场次接入共享组件

**Files:**
- Modify: `packages/script-react/src/components/ScriptOutline.tsx`
- Modify: `packages/script-react/src/test/ScriptOutline.test.tsx`
- Modify: `apps/web/src/components/EpisodeSwitcher.tsx`
- Modify: `apps/web/src/app.css`

**Interfaces:**
- Consumes: `HoverScrollText({ children }: { children: ReactNode })` 及 `.dl-hover-scroll` / `.dl-hover-scroll-text`。
- Produces: 每个场次按钮的完整序号与标题位于一个 `.dl-hover-scroll-text` 内；每个剧集名称使用同一组件。

- [ ] **Step 1: 写失败的场次结构测试**

在 `packages/script-react/src/test/ScriptOutline.test.tsx` 添加：

```tsx
it('keeps the complete scene heading in the shared single-line scrolling text', () => {
  const { outline } = renderOutline()
  const first = within(outline).getAllByRole('button')[0]!
  const clip = first.querySelector('.dl-hover-scroll')
  const text = clip?.firstElementChild
  expect(text).toHaveClass('dl-hover-scroll-text')
  expect(text?.textContent).toBe('1. 旧货码头 夜 内')
  expect(text?.querySelector('.dl-outline-meta')?.textContent).toBe('夜 内')
})
```

- [ ] **Step 2: 运行测试并确认因共享结构缺失而失败**

Run: `npx vitest run packages/script-react/src/test/ScriptOutline.test.tsx`
Expected: 新测试 FAIL，`clip` 为 `null`；既有测试保持通过。

- [ ] **Step 3: 将场次完整内容包入共享组件**

在 `ScriptOutline.tsx` 导入 `HoverScrollText`，并把按钮内原来的序号与 `OutlineHeading` 一起放入：

```tsx
<HoverScrollText>
  {number !== null && (
    <>
      <span className="dl-outline-num">{number}.</span>{' '}
    </>
  )}
  <OutlineHeading scene={scene} omittedText={config.omittedText} />
</HoverScrollText>
```

- [ ] **Step 4: 剧集列表复用组件并移除专用实现**

在 `EpisodeSwitcher.tsx` 的 `@dreamloom/script-core` 导入之后添加：

```tsx
import { HoverScrollText } from '@dreamloom/script-react'
```

将原来的 `.episode-title-clip` / `.episode-title-text` 两层 `span` 替换为：

```tsx
<HoverScrollText>{session.getEpisodeTitle(id) ?? id}</HoverScrollText>
```

同时删除上方描述旧 class 的注释，并删除 `apps/web/src/app.css` 中 `.episode-title-clip`、`.episode-title-clip:hover .episode-title-text` 和 `@keyframes dl-episode-title-scroll` 整段规则及注释。

- [ ] **Step 5: 运行相关测试并确认通过**

Run: `npx vitest run packages/script-react/src/test/HoverScrollText.test.tsx packages/script-react/src/test/ScriptOutline.test.tsx`
Expected: 全部 PASS，无错误或警告。

- [ ] **Step 6: 提交两处接入**

```bash
git add packages/script-react/src/components/ScriptOutline.tsx packages/script-react/src/test/ScriptOutline.test.tsx apps/web/src/components/EpisodeSwitcher.tsx apps/web/src/app.css
git commit -m "feat(script): share sidebar title hover scrolling"
```

### Task 3: 全量验证与实际交互检查

**Files:**
- Verify only；若发现本需求导致的失败，回到对应 Task 先补失败测试再修复。

**Interfaces:**
- Consumes: Task 1 和 Task 2 的完整实现。
- Produces: 可验证的写作侧栏交互，不改变其他业务接口。

- [ ] **Step 1: 运行包与 Web 静态检查和构建**

```bash
pnpm --filter @dreamloom/script-react lint
pnpm --filter @dreamloom/script-react build
pnpm --filter @dreamloom/web lint
pnpm --filter @dreamloom/web build
```

Expected: 四条命令均以退出码 0 完成。

- [ ] **Step 2: 在真实浏览器验证写作侧栏**

启动项目现有开发服务，用内置浏览器进入写作界面，分别创建或输入明显超过侧栏宽度的剧集名称和场次标题。确认：

- 两项默认均只有一行，超出部分被裁切。
- 短文本悬停不移动；长文本悬停约 300ms 后左滚并显示末尾，移出后复位。
- 剧集点击切换、双击重命名和行级菜单仍可用；场次点击仍定位到对应内容。

- [ ] **Step 3: 检查最终差异**

Run: `git diff --check HEAD~2..HEAD`
Expected: 无空白错误；最终差异只包含本计划文件、共享组件与样式、两处接入及测试，不包含工作区原有的无关修改。
