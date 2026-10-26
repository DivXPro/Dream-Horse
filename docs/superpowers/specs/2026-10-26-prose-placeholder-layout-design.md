# 自由文本块 Placeholder 脱离布局

## 目标

空白自由文本块的提示文字只作背景装饰，不占据实际文本布局空间。动作、台词、括注、字幕和旁注的输入光标均从块的起始位置出现，而不是排在提示文字或括号之后。

## 根因

`BlockPlaceholderExtension` 通过 node decoration 写入 `data-placeholder`，CSS 使用 `::before` 展示提示。伪元素当前处于正常文档流，虽然未写入 ProseMirror 文档，仍产生布局宽度，导致光标位于提示文字后。括注的 `::after` 右括号也参与布局。

## 方案

在 `packages/script-react/src/styles.css` 为 `.dl-block-empty::before` 和 `.dl-block-empty::after` 统一增加：

```css
float: left;
height: 0;
```

两个伪元素保留原有内容、颜色和交互规则，但高度为零并脱离正常文本流。`.dl-block-empty` 另设 `min-height: 1em`，保留空块的可点击编辑行。

括注使用独立的定位上下文：`::before` 绝对定位于 `left: 0`，`::after` 在好莱坞格式定位于 `left: 2.5em`、亚洲格式定位于 `left: 3em`，分别匹配半角和全角左括号宽度，保持 `(括注)` / `（括注）` 的视觉顺序，不让提示或括号挤压光标。

不修改 decoration、ProseMirror 文档、块类型转换或输入逻辑。亚洲格式动作块的三角形标记继续由原定位规则控制。

## 验证

- 在 `packages/script-react/src/test/block-placeholder.test.tsx` 增加样式契约测试，确认 placeholder 的两个伪元素均为 `float: left; height: 0`，防止回到占布局宽度的实现。
- 运行 script-react 测试、类型检查和构建。
- 浏览器分别验证动作、台词、括注、字幕和旁注：空块提示仍可见，光标位于块起始位置，输入首个字符时提示消失且文字不被提示挤压；括注括号保持成对。
