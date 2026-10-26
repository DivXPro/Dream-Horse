# 格式 Toolbar Light/Dark 主题适配

## 目标

剧本编辑器的格式 toolbar 在 light 和 dark 模式下都使用与系统浮层一致的背景、文字、边框、次要文本和选中态颜色。保留布局、图标、Tooltip、格式转换和块数量行为。

## 根因

`packages/script-react/src/styles.css` 的 `.dl-format-panel` 使用硬编码白色背景、深色文字和固定边框色；计数分隔线也固定为浅灰。dark 模式没有对应覆盖，导致白色工具栏与系统深色 popover 不一致。

## 方案

在共享 CSS 中改用主题令牌并保留原颜色作为回退：

- 背景：`var(--popover, #fff)`
- 文字：`var(--popover-foreground, #2a2f2c)`
- 边框及计数分隔线：`var(--border, #d8dcd9)` / `var(--border, #e3e7e4)`
- 计数文字：`var(--muted-foreground, var(--dl-muted-color, #6b7370))`
- hover 背景：`var(--accent, rgba(107, 115, 112, 0.12))`
- 选中背景：`var(--accent, rgba(107, 115, 112, 0.16))`
- hover 和选中文字：`var(--accent-foreground, inherit)`

未提供 shadcn 令牌的 `script-react` 消费者保持原视觉效果；应用内 light/dark 自动继承 `next-themes` 的令牌。不修改 `ScriptFormatPanel`、内置 FormatPanel 或交互逻辑。

## 验证

- 在 `packages/script-react/src/test/format-panel.test.tsx` 增加样式契约，确认工具栏使用 popover/accent/muted 令牌而非仅靠固定色适配主题。
- 运行 script-react 测试、类型检查和构建。
- 浏览器分别切换 light/dark，检查面板背景、图标和计数可读性、边框、hover、当前格式选中态及 Tooltip。
