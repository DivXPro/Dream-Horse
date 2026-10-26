# 剧本格式面板图标与 Tooltip

## 目标

将剧本编辑器圈选后出现的格式转换按钮改为图标按钮，hover 或键盘聚焦时显示对应格式名称。保留原有格式转换、当前格式高亮和选中块数量，不新增依赖。

## 方案

在 `apps/web/src/components/ScriptFormatPanel.tsx` 新增应用侧格式面板，实现 `FormatPanelProps`。在应用启动时通过现有 `registerScriptComponents({ formatPanel: ScriptFormatPanel })` 注册，继续由 `script-react` 负责面板显示时机、定位和转换命令。

按钮使用现有 `Button`、`Tooltip`、`TooltipTrigger`、`TooltipContent` 和 `lucide-react`。每个按钮保留 `data-testid="dl-format-panel-<type>"` 与 `data-selected`，增加格式名称 `aria-label` 和选中态 `aria-pressed`。Tooltip 延迟 400ms，默认显示在按钮上方，文本取自 `BLOCK_TYPE_LABELS`。

## 图标映射

- 场次：`Clapperboard`
- 人物：`UserRound`
- 动作：`AlignLeft`
- 台词：`MessageSquare`
- 括注：`Parentheses`
- 转场：`ArrowRightLeft`
- 字幕：`Subtitles`
- 旁注：`StickyNote`

面板沿用 `.dl-format-panel` 外壳和块数量区域。图标按钮使用 ghost 风格，当前格式通过既有 `data-selected` 和 `aria-pressed` 表达；图标仅作视觉辅助， accessible name 始终为中文格式名称。

## 交互与异常处理

- hover 或键盘聚焦按钮显示格式名称，移出或失焦后关闭，不引入额外动画。
- 点击任一按钮仍调用原 `convert(type)`，不改变编辑器选择或转换逻辑。
- 混合格式选择不高亮任何格式；单格式选择只高亮对应当前格式。
- 不修改 `script-react` 内置面板，其他包消费者保持原行为。

## 验证

在 `apps/web/src/components/ScriptFormatPanel.test.tsx` 使用真实组件验证：八种格式均有带中文 accessible name 的图标按钮；hover 显示对应 Tooltip；当前格式选中状态正确；点击调用目标格式转换。运行 web 相关测试、类型检查和构建，并在浏览器圈选剧本文本确认图标、Tooltip 和实际转换行为。
