# 剧本格式渲染设计

## 目标与边界

本规格把 DreamLoom 的双格式支持从"基础字体/缩进"提升为贴近 laper.ai 的
`script_format_config` 渲染能力：**场号开关、编号模式、起始场号、跳过 I/O、
左右场号、OMITTED 文案、极简呈现**。

硬约束（沿用既有设计）：

- 格式切换与配置变更**不得修改语义树**：不新增节点、不改变 `blockId`/`sceneId`、
  不改变实体引用、不改变标题原始文本。
- 样式**不得用 CSS `content` 凭空生成剧本值**；场号等派生值必须由代码写入独立
  DOM 元素。
- 格式配置是**文档上的纯展示配置**，随工作区持久化，但不进入 `episodes` 语义快照。
- 场景号由文档结构**推导**（场次顺序 + 配置），不落库为权威字段。

## 配置模型

```ts
type SceneNumberingStyle = 'decimal' | 'asian'

type ScriptFormatConfig = {
  showSceneNumbers: boolean        // 场号开关，默认 true
  numberingStyle: SceneNumberingStyle // 编号模式，默认 'decimal'
  startSceneNumber: number         // 起始场号，默认 1
  skipIO: boolean                  // 跳过 I/O，默认 false
  sceneNumberPosition: 'left' | 'right' // 左右场号，默认 'left'
  omittedText: string              // OMITTED 文案，默认 'OMITTED'
  minimal: boolean                 // 极简呈现，默认 false
}
```

### 语义

1. **场号开关 `showSceneNumbers`**：为 false 时隐藏所有场号元素。
2. **编号模式 `numberingStyle`**：
   - `decimal`：渲染 `1.`（好莱坞）。
   - `asian`：渲染 `第1场`（亚洲）。
3. **起始场号 `startSceneNumber`**：编号从该值开始（默认 1）。
4. **跳过 I/O `skipIO`**：某场与上一场**内外景(`intExt`)与地点(`locationId`)均相同**
   时视为时间连续场，**不占用新场号**（该场编号为空，不推进计数）。
5. **左右场号 `sceneNumberPosition`**：场号位于标题文本左侧（默认）或右侧。
6. **OMITTED `omittedText`**：`status === 'omitted'` 的场次，编号位显示该文案
   （默认 `OMITTED`），标题正文仍可编辑。
7. **极简 `minimal`**：覆盖 `showSceneNumbers` 隐藏场号，并使用紧凑排版样式。

## 存储与 API（screenplay-core）

- 新增 `ScriptFormatConfig`、`SceneNumberingStyle` 类型（schema.ts）。
- `WorkspaceSession`：
  - `getFormatConfig(): ScriptFormatConfig`
  - `setFormatConfig(config: ScriptFormatConfig): void` —— 写 `settings.formatConfig`，
    与 `preferredFormat` 同层；配置变更不改变 `exportSnapshot().episodes`。
  - `getSceneStatus(sceneId)` / 由投影读取。
- 新增命令 `setSceneStatus(session, { sceneId, status })`：把该场景 `sceneHeading`
  块的 `status` 属性置为 `SceneStatus`，单事务原子提交。
- Schema：`SceneHeadingNodeSchema` 与 Tiptap `sceneHeading` 节点新增 `status`
  属性（默认 `draft`）。`SceneProjection.status` 从块属性读取（替换硬编码 `'draft'`）。

## 渲染（screenplay-react）

### SceneHeadingNodeView

`sceneHeading` 节点使用自定义 NodeView，渲染结构：

```html
<div class="dl-scene-heading">
  <span class="dl-scene-no" contenteditable="false">1.</span>
  <span class="dl-scene-heading-content"><!-- 原始标题文本（PM contentDOM）--></span>
</div>
```

- 场号 span 为纯展示元素：不进文档文本、不参与编辑、不用 CSS `content` 生成值。
- 场号推导：沿 PM 文档数前方 `sceneHeading` 数，应用 `startSceneNumber`；
  `skipIO` 命中（与上一场同 `intExt`+`locationId`）则返回空号。
- 从 `session.getFormatConfig()` 读取配置；NodeView 订阅 session，配置变更时刷新。
- `minimal` 或 `showSceneNumbers=false` → 隐藏场号 span。
- `status === 'omitted'` → 编号位显示 `omittedText`。
- `sceneNumberPosition === 'right'` → 场号 span 移到内容之后（样式控制）。
- `numberingStyle === 'asian'` → 编号文案为 `第N场`。

### 场号推导（共享）

编辑器 NodeView 与大纲/导出必须产出**一致的场号**，因此编号规则收敛为纯函数：

- `deriveSceneNumber(previous: SceneRef | null, current: SceneRef, sequence: number, config): number | null`
  其中 `SceneRef = { intExt, locationId }`，`sequence` 是当前场在连续编号下的序号。
  `skipIO` 命中（previous 与 current 的 `intExt`+`locationId` 相同）→ 返回 `null`；
  否则返回 `sequence + startSceneNumber`。
- NodeView 沿 PM 文档构造 `SceneRef` 序列后调用；大纲/导出由投影的 `scenes`
  构造同构序列后调用。两处共用同一函数，保证编号一致。

### renderSceneHeading / renderEpisodeText

- `renderSceneHeading(attrs, format, config, sceneNumber)`：
  - `decimal`：`1. INT. <地点> - <时间>`（好莱坞）/ `1. 内景. <地点> - <时间>`（亚洲）。
  - `asian`：`第1场 INT. <地点> - <时间>` / `第1场 内景. <地点> - <时间>`。
  - `sceneNumberPosition === 'right'` → 编号移到标题末尾：`INT. <地点> - <时间> 1.`。
  - `omitted` 场景 → 返回 `omittedText`。
- `renderEpisodeText(episode, format, config): string`：纯函数，输出格式化纯文本
  剧本（导出路径）。Playground 提供"导出预览"。

### 样式与 Hook

- styles.css：`.dl-scene-no` 左右定位、好莱坞/亚洲标题排版（字号/缩进/行距）、
  `.dl-minimal` 紧凑模式。
- `useScriptFormatConfig(session)` hook 供 React 读取配置。
- Playground `feature-film` 场景新增格式配置面板，演示 7 项开关；
  产品工具栏本次不新增配置 UI（`setFormatConfig` 已公开，UI 后续可接）。

## 测试与验收

| 层级 | 验收 |
| --- | --- |
| Core | `setFormatConfig` 持久化且不改 `episodes` 语义快照；`setSceneStatus` 单事务；投影读取 `status` |
| React | 格式切换/配置变更后 `editor.getJSON()` 不变；NodeView 场号正确推导（含 skipIO/起始号/编号模式/左右位/omitted）；`renderSceneHeading` 各组合；`renderEpisodeText` 输出 |
| Playground E2E | 切换配置 → `projection-json` 不变，编辑器 DOM 出现场号；`omitted` 场景显示 OMITTED |

## 非目标

- 不实现剧本 PDF/Word 导出（仅提供 `renderEpisodeText` 纯文本导出预览）。
- 不在产品工具栏新增 7 项配置 UI（配置面板放 Playground，API 已公开）。
- 不做标题文本 ↔ 结构化字段的双向规范化解析（编辑器仍显示并编辑用户输入的原始标题）。
- 不引入分页/页码/印刷排版。
