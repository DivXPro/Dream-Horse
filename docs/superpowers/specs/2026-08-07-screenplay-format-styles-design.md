# 剧本格式样式与标题重排设计

## 目标与边界

把好莱坞/亚洲两种格式的**排版样式**与**标题内容呈现**参照 laper.ai 实测结果复刻，
作为上一轮"场号与格式配置"的延续。

实测来源：通过 opencli 驱动已登录浏览器，在 laper.ai 真实剧本页（Titanic 项目）
分别切换好莱坞/亚洲格式，提取各块类型的计算样式与标题 DOM 文本。

硬约束（沿用既有设计）：

- 格式切换与配置变更**不得修改语义树**：标题原始文本始终是文档内容，重排只发生在显示层。
- 样式**不得用 CSS `content` 生成剧本值**（角色名冒号由代码追加）。
- 场号仍由文档结构推导，不落库。
- 仅两个可发布包。

## 实测参考数据（laper.ai）

### 排版（两种格式共享）

| 属性 | 值 |
| --- | --- |
| 字体栈 | `"Courier New", Courier, "Noto Serif SC", "Songti SC", ...`（Courier 主字体 + 中文衬线回退） |
| 字号 / 行高 | 16px / 1.8（28.8px） |
| 内容区宽 | 约 470px |
| 场号 | 左侧独立栏，灰色 `#6b7370`，13px，"N." 格式 |

### 格式差异（实测计算样式）

| 块 | 好莱坞 | 亚洲 |
| --- | --- | --- |
| 场景标题 | 字重 400，靠左，下边距 ~0.67em | 字重 **700** |
| 动作 | 全宽靠左 | **左缩进 32px**（2 字符） |
| 角色名 | 内边距居中（≈左 174px/右 164px），400 | 靠左，**700**，名后加**全角冒号"："** |
| 括注 | 居中 | 靠左无缩进 |
| 对白 | 等宽内边距居中（≈两侧 90px） | **左缩进 32px** |
| 转场 | 右对齐 | 右对齐 |

### 亚洲行首标记（2026-08-17 补充实测）

仅亚洲格式有，好莱坞无。均为块内绝对定位的装饰 SVG（描边 muted 灰、
stroke-opacity 0.48、1.5px 圆角），落在 2em 缩进槽内；人物/括注/标题/转场无标记：

- 动作块：空心三角（12×14，`M6 2.67 L11 11.33 L1 11.33 Z`），`left: 12px; top: calc(0.9em - 7px)`
  （画布中心对齐首行中线；laper 的 `calc(0.9em - 17px)` 在其行高下实测偏上，未照抄）
- 台词块：折线（10×12，`M0.75 0 L0.75 8.75 Q0.75 11.25 3.25 11.25 L10 11.25`，└ 形），
  `left: 15.5px; top: calc(50% - 6px); translateY(-50%)`

实现为 `::before` + SVG data-URI 背景（纯装饰，不生成剧本文本、不进导出）。

### 标题字段重排（实测 DOM 文本）

同一标题在两种格式下文本顺序不同（laper 把标题解析为结构化字段后按格式重排）：

- 原始字段：`{I/O 标记} {地点} {时间}`（如 `内景 黑暗 日/夜`）
- 好莱坞渲染：`{I/O}{地点}-{时间}` → 例 `内黑暗-日/夜`
- 亚洲渲染：`{地点}{时间}{I/O 短标记}` → 例 `黑暗日/夜/内`

## 排版样式设计（styles.css）

```css
/* 共用 */
.dl-editor-pane .ProseMirror {
  font-family: 'Courier New', Courier, 'Noto Serif SC', 'Songti SC', serif;
  font-size: 16px;
  line-height: 1.8;
}

.dl-scene-no {
  color: #6b7370;
  font-size: 13px;
  min-width: 2.5rem;
}

/* 好莱坞 */
.dl-format-hollywood [data-block-type='scene-heading'] { font-weight: 400; margin-bottom: 0.67em; }
.dl-format-hollywood [data-block-type='character-cue'],
.dl-format-hollywood [data-block-type='parenthetical'],
.dl-format-hollywood [data-block-type='dialogue'] { text-align: center; }
.dl-format-hollywood [data-block-type='transition'] { text-align: right; }

/* 亚洲 */
.dl-format-asian [data-block-type='scene-heading'] { font-weight: 700; }
.dl-format-asian [data-block-type='action'],
.dl-format-asian [data-block-type='dialogue'] { padding-left: 2em; }
.dl-format-asian [data-block-type='character-cue'] { font-weight: 700; text-align: left; }
.dl-format-asian [data-block-type='parenthetical'] { text-align: left; }
.dl-format-asian [data-block-type='transition'] { text-align: right; }
```

## 标题字段重排（纯函数，React 包 format.ts）

```ts
export type HeadingFields = { intExt: IntExt; location: string; timeOfDay: string }

/** 从标题原文解析字段；复用场景标题模式，失败返回 null。
 *  支持中英文标记：内景|外景|内外景|INT.|EXT.|INT/EXT. */
export function parseHeadingFields(rawText: string): HeadingFields | null
// 模式：^(内景|外景|内外景|INT\.|EXT\.|INT\/EXT\.)[.．。\s]*(.+?)[\s]*[-－—/／][\s]*(.+)$

/** 按格式渲染标题文本（不含场号）。解析失败回退原文。 */
export function renderSceneHeadingText(rawText: string, format: ScreenplayFormat): string
// 好莱坞：内.|外.|内外. + {地点} + " - " + {时间}（中文短标记，与亚洲一致）
// 亚洲：{地点} + " " + {时间} + " " + {内|外|内外}（短 I/O 标记置末尾）

/** 完整标题渲染（含场号与 OMITTED 处理），签名扩展为：
 *  renderSceneHeading(rawText, attrs, format, config, sceneNumber) */
```

`SceneHeadingAttrs` 保持含 `locationId`（结构化引用，供投影/大纲链接使用）；
标题**显示文本**的地点取自原文解析，而非 locationId。

## 编辑器显示/聚焦分离（SceneHeadingNodeView）

```html
<div class="dl-scene-heading" data-block-type="scene-heading">
  <span class="dl-scene-no">1.</span>
  <span class="dl-scene-heading-formatted">内. 旧货码头仓库 - 夜</span>
  <span class="dl-scene-heading-content" contenteditable>内景. 旧货码头仓库 - 夜</span>
</div>
```

- 选区在本标题内 → 显示原文（`dl-scene-heading-content` 可见可编辑）；
  选区在外 → 显示重排后格式（`dl-scene-heading-formatted`）。
- 由 NodeView 订阅编辑器 selection 变化驱动 `editing` 状态。
- 语义树始终存原文；格式切换、重排、聚焦切换均不产生文档变更。

## 角色名亚洲冒号

亚洲格式下 `characterCue` 显示层在角色名后追加全角冒号"："（laper 实测行为）。
实现为纯函数 `renderCharacterCueText(text, format)`：亚洲格式返回 `{text}：`，
好莱坞返回原文；用于编辑器显示层与大纲/导出（代码追加，非 CSS content）。
原始文本不存冒号。

## SceneProjection 增加 headingText

大纲需要标题原文以调用 `renderSceneHeading`。`SceneProjection` 新增
`headingText: string`（派生自场景标题块的文本内容，随投影一起重建），
供大纲与调试面板读取。

## 应用位置

- 大纲与导出（`renderSceneHeading` / `renderEpisodeText` / `renderCharacterCueText`）
  始终输出重排后的格式文本。
- 场号样式（灰色 13px）随样式设计。
- Playground 配置面板与 E2E 继续生效。

## 测试与验收

| 层级 | 验收 |
| --- | --- |
| 单测 | `parseHeadingFields` 标准标题解析、异常标题返回 null；`renderSceneHeadingText` 好莱坞/亚洲两种渲染、解析失败回退；`renderCharacterCueText` 亚洲冒号；`renderSceneHeading` 新签名（场号/OMITTED/左右位） |
| NodeView | 未聚焦显示重排文本、聚焦显示原文、切换格式后 `editor.getJSON()` 不变 |
| E2E | 切换格式 → 编辑器标题 DOM 显示重排文本、`projection-json` 不变 |

## 非目标

- 不做标题原文 ↔ 结构化字段的**双向**解析（编辑时用户直接编辑原文，失焦后按格式重排显示）。
- 不实现分页/页码/印刷排版。
- 不对齐 laper 的标题解析容错细节（仅支持标准"内景|外景|内外景 + 地点 - 时间"形态）。
