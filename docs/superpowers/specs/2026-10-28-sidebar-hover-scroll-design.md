# 写作侧栏长文本悬停滚动设计

## 目标

写作界面左侧的剧集名称和场次标题始终单行显示。文本超出可视宽度时裁切隐藏；鼠标悬停后平滑向左滚动，露出被遮住的末尾；短文本保持静止。

## 方案

在 `@dreamloom/script-react` 中新增并导出共享的 `HoverScrollText` 组件，由剧集列表和场次大纲共同使用，避免两处分别维护 DOM 结构与动画。

组件渲染外层裁切容器和内层不换行文本条。外层使用 inline-size container 获取可视宽度，内层在悬停约 300ms 后通过 2.4s `ease-in-out` 动画位移到 `min(0, 100cqw - 100%)`：短文本位移为零，长文本恰好露出末尾。鼠标移出后恢复起始位置。

## 改动范围

- 新增 `packages/script-react/src/components/HoverScrollText.tsx`，接受文本或行内 React 节点作为 `children`，并从包入口导出。
- 在 `packages/script-react/src/styles.css` 定义共享裁切、单行及悬停滚动样式。
- `ScriptOutline` 用共享组件包裹完整的场次行内容，包括序号、地点和日夜/内外元信息，确保整行不换行并一起滚动。
- `EpisodeSwitcher` 改用共享组件，保留现有剧集选择、重命名及行级菜单行为。
- 删除 `apps/web/src/app.css` 中原有的剧集专用滚动样式，不改动其他样式。

## 测试与验证

先为共享组件及场次大纲补充失败测试，确认两处都使用相同的单行裁切结构，且场次完整内容位于滚动文本条内；随后实现并复跑测试。

运行相关 Vitest 测试、`script-react` 与 Web 的 TypeScript 检查和构建。最后在写作界面用超长剧集名称和场次标题验证：均不跨行，短文本不动，长文本悬停后显示末尾，点击与重命名等原交互不受影响。
