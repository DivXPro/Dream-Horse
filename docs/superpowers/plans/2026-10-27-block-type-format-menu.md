# 块类型图标与格式下拉菜单 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** hover 块时显示类型图标和六点 handle，点击类型图标以菜单转换该块，并移除圈选气泡格式栏。

**Architecture:** drag handle 插件负责类型按钮和事件；`FormatPanel` 改为事件驱动的菜单容器并保留注入点。应用用 Lucide SVG 和 Base UI DropdownMenu，通用包不新增依赖。

**Tech Stack:** TypeScript、ProseMirror、React、Lucide、Base UI、Vitest、Testing Library。

## Global Constraints

- 类型按钮与六点 handle 同步 attach、显隐和销毁；拖拽行为不变。
- 菜单仅转换事件目标块；圈选文本不再显示气泡。
- 保留八种格式、当前格式 radio 选中态、light/dark 和原色回退。
- 直接在 `main` 工作区执行，不自动 commit、pull 或 push。

---

### Task 1: 类型按钮与注册能力

**Files:**
- Modify: `packages/script-react/src/extensions/block-drag-handle.ts`
- Modify: `packages/script-react/src/component-registry.ts`
- Modify: `packages/script-react/src/styles.css`
- Test: `packages/script-react/src/test/block-drag-handle.test.ts`

**Interfaces:**
- Consumes: `ScriptBlockType`、`getScriptComponents().blockDrag`。
- Produces: `BLOCK_FORMAT_MENU_EVENT = 'dl-block-format-menu'`；`blockDrag.typeIcon?: (type: ScriptBlockType) => string`；`blockDrag.typeHandle?: DragChromeStyle`；`[data-testid="dl-block-type-handle"]`。

- [x] **Step 1: Write failing tests**

注册 `typeIcon: (type) => '<svg data-type="'+type+'" />'`，创建编辑器后断言：类型按钮存在且带 `data-type="sceneHeading"` 的 SVG；`dl-block-type-handle` 与六点 handle 共用 `data-visible`；destroy 后两者均移除。注册合并测试同时断言 `typeIcon` 和 `typeHandle` 可保留及恢复。

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --project script-react packages/script-react/src/test/block-drag-handle.test.ts`

Expected: FAIL，`dl-block-type-handle` 尚不存在。

- [x] **Step 3: Implement the type button**

在 `BlockDragStyles` 增加：

```ts
typeIcon?: ((type: ScriptBlockType) => string) | undefined
typeHandle?: DragChromeStyle | undefined
```

在注册合并中保留这两个键。插件创建 `HTMLButtonElement`，设置 `type=button`、`contentEditable=false`、`draggable=false`、`aria-label/title` 和 `data-testid`。attach 时插到六点 handle 前；`positionHandle` 同步 top、左侧再减 24px，并用 `typeIcon(type)` 或格式名首字填充。`hideHandle/update/destroy` 同步处理。

点击时阻止默认行为并发送：

```ts
export const BLOCK_FORMAT_MENU_EVENT = 'dl-block-format-menu'

view.dom.dispatchEvent(new CustomEvent(BLOCK_FORMAT_MENU_EVENT, {
  bubbles: true,
  detail: {
    blockId: node.attrs.blockId ?? null,
    pos: blockPos,
    anchor: {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    },
  },
}))
```

CSS 复用六点按钮的绝对定位、z-index、opacity 和 pointer-events 规则；类型按钮使用 `cursor: pointer` 与 `color: var(--muted-foreground, #6b7370)`。

- [x] **Step 4: Run focused tests**

Run: `npx vitest run --project script-react packages/script-react/src/test/block-drag-handle.test.ts`

Expected: 全部 PASS。

---

### Task 2: FormatPanel 改为事件菜单

**Files:**
- Modify: `packages/script-react/src/components/FormatPanel.tsx`
- Test: `packages/script-react/src/test/format-panel.test.tsx`

**Interfaces:**
- Consumes: `BLOCK_FORMAT_MENU_EVENT` 的 `blockId/pos/anchor`。
- Produces: `FormatPanelProps` 新增 `open: boolean`、`anchor: { left; top; width; height }`、`onOpenChange(open: boolean)`；`convert` 仅转换事件块。

- [x] **Step 1: Replace the bubble tests with failing menu tests**

模拟类型按钮事件，断言菜单注入组件收到 `open=true`、目标类型和 anchor；点击 convert 后仅目标块改变且收到 `onOpenChange(false)`。另一个测试仅圈选文本，断言没有 `dl-format-panel`。

- [x] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --project script-react packages/script-react/src/test/format-panel.test.tsx`

Expected: FAIL，当前实现仍由 selection 显示气泡且不处理类型事件。

- [x] **Step 3: Replace selection mechanics with menu state**

删除 selection/mouseup 显示逻辑，监听 `BLOCK_FORMAT_MENU_EVENT`。状态保存 `blockId`、`pos` 和 `anchor`，读取目标节点生成单元素 `blockTypes/current`。`convert` 先按 `blockId` 重新解析当前位置，再执行 `setTextSelection(pos + 1)` 和 `convertBlocksToFormat(type)`；关闭时聚焦编辑器且不滚动页面。

默认注入回退渲染 `role="menu"` 的纵向格式菜单；保留 `data-testid="dl-format-panel"` 和各项 `data-testid="dl-format-panel-<type>"`，不再显示块数量气泡。

- [x] **Step 4: Run focused tests**

Run: `npx vitest run --project script-react packages/script-react/src/test/format-panel.test.tsx`

Expected: 全部 PASS。

---

### Task 3: 应用 Lucide 与 DropdownMenu

**Files:**
- Create: `apps/web/src/components/script-format-icons.tsx`
- Modify: `apps/web/src/components/ScriptFormatPanel.tsx`
- Modify: `apps/web/src/main.tsx`
- Test: `apps/web/src/components/ScriptFormatPanel.test.tsx`

**Interfaces:**
- Consumes: Task 2 的 `FormatPanelProps` 和 Task 1 的 `blockDrag.typeIcon`。
- Produces: `FORMAT_ICONS`、`renderFormatIcon(type): string`；受控 Base UI radio 格式菜单。

- [x] **Step 1: Write failing application tests**

以 `open=true` 和固定 anchor 渲染面板，断言八个 `menuitemradio` 均有中文名和 SVG，仅 current 对应项 `aria-checked=true`；点击“旁注”调用 `convert('note')`。删除旧气泡按钮和 Tooltip 测试。

- [x] **Step 2: Run application tests to verify they fail**

Run: `pnpm --filter @dreamloom/web exec vitest run src/components/ScriptFormatPanel.test.tsx`

Expected: FAIL，当前组件仍渲染气泡按钮。

- [x] **Step 3: Implement shared icons and dropdown**

提取 `FORMAT_ICONS`，实现：

```tsx
export function renderFormatIcon(type: ConvertibleBlockType): string {
  const Icon = FORMAT_ICONS[type]
  return renderToStaticMarkup(<Icon aria-hidden="true" width={16} height={16} />)
}
```

`ScriptFormatPanel` 使用受控 `DropdownMenu`，以 `anchor.left/top + height` 放置隐藏 trigger，内容用 `DropdownMenuRadioGroup value={current ?? ''}` 和八项 `DropdownMenuRadioItem`。每项保留 `data-testid="dl-format-panel-<type>"`，显示 Icon 和中文名，点击 `convert(type)`。

`main.tsx` 注册：

```ts
registerScriptComponents({
  formatPanel: ScriptFormatPanel,
  blockDrag: { typeIcon: renderFormatIcon },
})
```

- [x] **Step 4: Run focused tests and static checks**

Run: `pnpm --filter @dreamloom/web exec vitest run src/components/ScriptFormatPanel.test.tsx`
Run: `pnpm --filter @dreamloom/web lint && pnpm --filter @dreamloom/web build`

Expected: 测试、类型检查和构建成功。

- [x] **Step 5: Run regression and browser verification**

Run: `pnpm test`

在 light/dark 下 hover 多个块，点击类型图标并转换，再圈选文本。

Expected: 类型图标和六点 handle 同步显隐；菜单定位正确且只转换目标块；圈选无气泡；拖拽与主题样式正常。
