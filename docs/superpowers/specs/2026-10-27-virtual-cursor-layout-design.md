# prosemirror-virtual-cursor 布局兼容设计

## 目标

在不 fork `prosemirror-virtual-cursor`、不修改其定位逻辑的前提下，让普通文本和场次标题、角色名、结构化转场共用包的虚拟光标。原始 selection、文档内容、序列化、导出和持久化格式保持不变。

## 核心方案

将三类结构化 NodeView 的布局关系改为“可见格式化层决定尺寸，原始 NodeViewContent 绝对覆盖”。

- 可见格式化层进入正常文档流，以 `inline-block` 按可见内容决定宽度。
- 原始 `NodeViewContent` 绝对定位并覆盖可见层，保持透明文字、可编辑及 selection 能力，不使用 `display: none`。
- 原始层设置 `text-align: right`，使原始文本末尾的 selection 坐标与覆盖层右边缘一致。
- 原始层设置 `pointer-events: none`，现有字段点击、空白定位及文本选择继续由可见层处理。
- 可见层保持现有格式、排序、冒号、CONT'D 标记和 placeholder，不改变业务数据。

由此，包的 DOM selection 末尾矩形与可见文本末尾天然一致，无论原始文本为空、英文或不同长度。

## 包接入

新增运行时依赖 `prosemirror-virtual-cursor`，使用其 `createVirtualCursor()` 插件及公开 CSS 入口。移除本地 `.dl-text-caret` widget 和结构化光标 decoration；各 NodeView 仅保留现有的 `data-picker-open` 展示状态。

包的光标样式通过其公开 CSS 变量和项目样式覆盖，统一颜色、宽度、高度及闪烁周期。编辑区原生 `caret-color` 继续透明。选择器打开及编辑器失焦时，利用现有 `data-picker-open` 和焦点状态隐藏包光标。

不修改包源码，不维护补丁，不增加自定义定位 hook。

## 交互边界

- 场次末尾位于最后一个可见字段之后。
- 角色末尾位于名称之后；亚洲格式位于冒号之后，CONT'D 展示语义不变。
- 转场末尾位于可见标签或 placeholder 之后；旧版非空转场按普通文本处理。
- 普通文本继续使用包的普通 selection 定位。
- 选择器打开时不显示虚拟光标；关闭后按 selection 与焦点恢复。
- 点击、键盘移动、中文输入、换行、滚动及格式切换不改变现有行为。

## 验证

- 先以真实浏览器验证绝对定位 NodeViewContent 的 selection 坐标和输入能力。
- 单元测试保留结构化 decoration、选择器和旧版转场边界。
- Chromium 断言三类块的包光标右缘与可见文本末尾一致，并且原始层不增加布局尺寸。
- 回归普通文本排版、空块、选择器开关、键盘操作及中文输入。
- 运行 `script-react` 类型检查、完整单元测试、构建和相关 Playwright 测试。

若绝对定位 NodeViewContent 无法在某项目支持浏览器中提供正确 selection，则停止该路径并报告，不通过 fork 或隐藏问题的方式继续。
