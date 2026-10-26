# 剧本格式面板图标与 Tooltip Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将应用内剧本格式转换按钮改成带中文 Tooltip 的 Lucide 图标按钮，保留转换和选中行为。

**Architecture:** 新增应用侧 `ScriptFormatPanel`，实现 `script-react` 已公开的 `FormatPanelProps`，并在 `main.tsx` 启动时注册。复用应用现有 Button、Tooltip 和 Lucide，不修改通用包内置面板。

**Tech Stack:** React、TypeScript、Base UI Tooltip、lucide-react、Vitest、Testing Library。

## Global Constraints

- 不新增依赖，不修改 `script-react` 内置面板。
- 八种格式保留原 `data-testid`、`data-selected`、块数量和 `convert(type)` 行为。
- Tooltip 延迟 400ms，格式名称来自 `BLOCK_TYPE_LABELS`；按钮具有中文 accessible name 和 `aria-pressed`。
- 直接在 `main` 工作区执行，不自动 commit、pull 或 push。

---

### Task 1: 应用侧图标格式面板

**Files:**
- Create: `apps/web/src/components/ScriptFormatPanel.tsx`
- Create: `apps/web/src/components/ScriptFormatPanel.test.tsx`
- Modify: `apps/web/src/main.tsx`

**Interfaces:**
- Consumes: `FormatPanelProps`、`CONVERTIBLE_BLOCK_TYPES`、`BLOCK_TYPE_LABELS`、`ConvertibleBlockType`、`registerScriptComponents({ formatPanel })`。
- Produces: `ScriptFormatPanel(props: FormatPanelProps): ReactElement`，作为应用启动时的 `formatPanel` 注入组件。

- [x] **Step 1: Write the failing tests**

创建 `ScriptFormatPanel.test.tsx`：

```tsx
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import { BLOCK_TYPE_LABELS } from '@dreamloom/script-react'
import { ScriptFormatPanel } from './ScriptFormatPanel.js'

const editor = {} as Editor

describe('ScriptFormatPanel', () => {
  it('renders named icon buttons and marks only the current format selected', () => {
    render(<ScriptFormatPanel editor={editor} blockTypes={['dialogue']} current="dialogue" convert={vi.fn()} />)
    for (const [type, label] of Object.entries(BLOCK_TYPE_LABELS)) {
      const button = screen.getByRole('button', { name: label })
      expect(button).toHaveAttribute('data-testid', `dl-format-panel-${type}`)
      expect(button).toHaveAttribute('aria-pressed', String(type === 'dialogue'))
      expect(button.querySelector('svg')).not.toBeNull()
    }
    expect(screen.getByText('1 块')).toBeInTheDocument()
  })

  it('shows the format name in a tooltip on hover', async () => {
    const user = userEvent.setup()
    render(<ScriptFormatPanel editor={editor} blockTypes={['dialogue']} current="dialogue" convert={vi.fn()} />)
    const button = screen.getByRole('button', { name: '台词' })
    await user.hover(button)
    fireEvent.mouseMove(button)
    expect(await screen.findByText('台词', { selector: '[data-slot="tooltip-content"]' })).toBeVisible()
  })

  it('converts to the clicked format', async () => {
    const user = userEvent.setup()
    const convert = vi.fn()
    render(<ScriptFormatPanel editor={editor} blockTypes={['action']} current="action" convert={convert} />)
    await user.click(screen.getByRole('button', { name: '旁注' }))
    expect(convert).toHaveBeenCalledWith('note')
  })
})
```

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @dreamloom/web exec vitest run src/components/ScriptFormatPanel.test.tsx`

Expected: FAIL，因为 `ScriptFormatPanel.tsx` 尚不存在；不是断言或测试配置错误。

- [x] **Step 3: Implement the panel**

创建 `ScriptFormatPanel.tsx`：

```tsx
import type { LucideIcon } from 'lucide-react'
import {
  AlignLeft,
  ArrowRightLeft,
  Clapperboard,
  MessageSquare,
  Parentheses,
  StickyNote,
  Subtitles,
  UserRound,
} from 'lucide-react'
import {
  BLOCK_TYPE_LABELS,
  CONVERTIBLE_BLOCK_TYPES,
} from '@dreamloom/script-react'
import type { ConvertibleBlockType, FormatPanelProps } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

const FORMAT_ICONS: Record<ConvertibleBlockType, LucideIcon> = {
  sceneHeading: Clapperboard,
  characterCue: UserRound,
  action: AlignLeft,
  dialogue: MessageSquare,
  parenthetical: Parentheses,
  transition: ArrowRightLeft,
  subtitle: Subtitles,
  note: StickyNote,
}

export function ScriptFormatPanel({ blockTypes, current, convert }: FormatPanelProps) {
  return (
    <div className="dl-format-panel">
      {CONVERTIBLE_BLOCK_TYPES.map((type) => {
        const Icon = FORMAT_ICONS[type]
        const label = BLOCK_TYPE_LABELS[type]
        return (
          <Tooltip key={type} delay={400}>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="dl-format-panel-option"
                  data-testid={`dl-format-panel-${type}`}
                  data-selected={current === type ? '' : undefined}
                  aria-label={label}
                  aria-pressed={current === type}
                  onClick={() => convert(type)}
                />
              }
            >
              <Icon aria-hidden="true" className="size-4" />
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        )
      })}
      <span className="dl-format-panel-count">{blockTypes.length} 块</span>
    </div>
  )
}
```

在 `main.tsx` 增加导入并在 `createRoot` 前注册：

```ts
import { registerScriptComponents } from '@dreamloom/script-react'
import { ScriptFormatPanel } from './components/ScriptFormatPanel.js'

registerScriptComponents({ formatPanel: ScriptFormatPanel })
```

- [x] **Step 4: Run focused tests and static checks**

Run: `pnpm --filter @dreamloom/web exec vitest run src/components/ScriptFormatPanel.test.tsx`

Expected: 3/3 PASS。

Run: `pnpm --filter @dreamloom/web lint && pnpm --filter @dreamloom/web build`

Expected: 类型检查和生产构建成功。

- [x] **Step 5: Run regression tests**

Run: `pnpm test`

Expected: 全仓测试任务全部成功。

- [x] **Step 6: Verify in the browser**

圈选剧本文本，逐一检查格式图标、hover Tooltip、当前格式高亮和点击转换。

Expected: 八个图标显示正确；hover 显示中文格式名；点击后块类型变化；既有布局与块数量正常。
