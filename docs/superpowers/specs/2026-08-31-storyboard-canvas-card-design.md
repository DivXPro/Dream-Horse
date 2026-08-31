# 分镜画布卡片布局与 @人物 标签设计

> **Goal:** 按 Laper 对齐画布卡片：左上角显示 `SHOT xx` 编号，景别/机位/运动/焦距 pills 与镜头描述被同一个有边线的容器包裹；描述输入改为支持 `@` 选择人物的富文本（只支持人物标签，不支持其他格式），人物标签可持久化、可随 CRDT 同步。

> **前置:** `docs/superpowers/specs/2026-08-27-storyboard-canvas-design.md`（已实现画布/镜头表/分镜板）、`docs/superpowers/specs/2026-08-26-storyboard-design.md`（Shot schema 与 CRDT 存储）。

---

## Background & Constraints

- 当前画布卡片：`SHOT xx` 与景别/机位/运动/焦距作为 pill 显示在描述 textarea 上方；描述是纯字符串，仅 `<Textarea>` 编辑。
- Laper 的画布卡片把镜头编号放在卡片左上角，设置标签和描述放在一个框内。
- 描述需要支持 `@` 选择人物，并把人物标签持久化，以便跨设备同步和后续统计。
- 项目已有剧本编辑器的 `CharacterMention` / `CharacterMentionSuggestion`（Tiptap 扩展），但 Shot 的 `description` 目前是 `z.string()`，无 `mentions` 字段。

---

## Data Model

### ShotSchema 扩展

```ts
// packages/script-core/src/schema.ts
export const ShotSchema = z.object({
  id: ShotIdSchema,
  episodeId: EpisodeIdSchema,
  sceneId: SceneIdSchema,
  order: z.number().int().min(0),
  framing: z.string().optional(),
  angle: z.string().optional(),
  movement: z.string().optional(),
  lens: z.string().optional(),
  durationMs: z.number().optional(),
  description: z.string(),
  /** Inline character mentions: offsets into `description` (UTF-16). */
  mentions: z.array(InlineMentionSchema).optional(),
  assetId: z.string().optional(),
  canvasX: z.number().optional(),
  canvasY: z.number().optional(),
  createdAt: z.number(),
})
```

- 复用现有 `InlineMentionSchema = { characterId: CharacterId; index: number }`。
- `index` 是 `description` 纯文本中的 UTF-16 偏移；mention atom 本身不占用 `description` 字符。
- 显示名不持久化，渲染时从 `EntityDictionary` 解析。

### 向后兼容

- 旧 snapshot 无 `mentions` 字段：`z.array(...).optional()` 通过，读取时视为空数组。
- 已有纯文本 `description` 继续显示，无迁移。

---

## Architecture

```
CanvasShotCard
├── drag strip: SHOT xx (左上角) + 设置图标
├── ImageArea
└── 描述容器（外层 border）
    ├── tags row: 景别/机位/运动/焦距 pills
    └── ShotDescriptionEditor (Tiptap)
        ├── CharacterMention (inline atom node)
        └── CharacterMentionSuggestion (@ 弹窗)
```

### Key Files

- `packages/script-core/src/schema.ts` — ShotSchema 增加 `mentions`。
- `packages/script-react/src/extensions/character-mention.tsx` — 扩展 `MENTION_BLOCK_TYPES` 支持 `paragraph`。
- `packages/script-react/src/index.ts` — 导出 `CharacterMention` / `CharacterMentionSuggestion`。
- `apps/web/src/components/ShotDescriptionEditor.tsx` — 新组件：Tiptap 编辑器，只启用纯文本 + mention。
- `apps/web/src/components/CanvasShotCard.tsx` — 布局调整：SHOT 编号到左上角，tags + editor 放进同一容器。
- `apps/web/src/app.css` — 复用 `.dl-character-mention` / `.dl-mention-popup` 样式（定义在 `packages/script-react/src/styles.css`，已被剧本编辑器使用，无需新增）。

---

## UI & Styling

### 卡片布局

- **左上角**：`SHOT 01`（`Badge`，样式与现有一致），替代原来的「分镜」文字。
- **设置图标**：保留在 drag strip 右上角，打开 `ShotSettingsPopover` 不变。
- **描述容器**：`rounded-lg border border-input bg-transparent px-2.5 py-2`，`focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50`。
- **Tags 行**：容器内顶部，`flex flex-wrap items-center gap-1.5`，只含 `framing/angle/movement/lens` 的 `Badge variant="secondary"`。
- **编辑器**：容器内下方，无边框，占位符 `填写镜头描述…`。

### Mention 显示

- `@` 选中的人物以 `.dl-character-mention` 样式显示：绿色边框、浅绿背景、圆角 4px。
- 删除：backspace/delete 在 tag 边界时整体删除 atom（Tiptap atom 默认行为）。
- 悬停：暂不显示人物卡片（Laper 也未做；后续可复用 `CharacterMentionView` 的 hover 卡片）。

---

## ShotDescriptionEditor

### 职责

- 接收 `description` + `mentions` + `dictionary`，渲染 Tiptap 编辑器。
- 失焦或 `Cmd/Ctrl+Enter` 时提取 `text` + `mentions` 并调用 `onCommit(text, mentions)`。
- `Escape` 放弃编辑，恢复初始内容。

### Tiptap 配置

```ts
const editor = useEditor({
  extensions: [
    Document,
    Paragraph,
    Text,
    CharacterMention,
    CharacterMentionSuggestion,
  ],
  content: buildContent(shot.description, shot.mentions, dictionary),
  onBlur: () => commit(),
  editorProps: {
    attributes: {
      class: 'shot-description-editor',
      'data-placeholder': '填写镜头描述…',
    },
  },
})
```

- `buildContent`：把 `description` 按 `mentions` 的 `index` 切分，生成 Tiptap JSON：`text` 节点 + `characterMention` 节点交错。
- `commit`：遍历编辑器文档，按纯文本偏移收集 `mentions`，同时提取纯文本 `text`。
- 占位符：通过 CSS `.shot-description-editor p.is-editor-empty:first-child::before` 实现。
- 禁用：加粗/斜体/链接/图片等格式（只保留纯文本与 mention）。换行通过 `Shift+Enter` 插入 `hardBreak` 支持，避免用户误触 Enter 提交。

### 触发范围

`CharacterMentionSuggestion` 目前限制在 `MENTION_BLOCK_TYPES = ['action','dialogue','parenthetical','subtitle','note']`。需扩展为：

```ts
const MENTION_BLOCK_TYPES = ['action', 'dialogue', 'parenthetical', 'subtitle', 'note', 'paragraph']
```

这样 `ShotDescriptionEditor` 的 `paragraph` 块也能触发 `@`。

---

## Persistence & Sync

- `upsertShot` 已支持全字段写入，无需改动。
- `Shot.mentions` 作为普通 JSON 字段随 workspace snapshot/updates 同步。
- 纯文本 `description` 与 `mentions` 必须保持同步：编辑时以编辑器内容为准，提交时重新计算 `mentions` 偏移。

---

## Testing Strategy

1. **Schema**：`ShotSchema` 解析含/不含 `mentions` 的数据；旧数据无字段通过。
2. **ShotDescriptionEditor**：
   - 初始渲染：纯文本 + mention 正确显示为 tag。
   - 输入 `@` 弹出人物列表，选择后插入 tag。
   - 失焦提交：输出 `text` 与 `mentions` 偏移正确。
   - Escape 取消，内容恢复。
   - 无 `mentions` 时纯文本正常编辑。
3. **CanvasShotCard**：
   - 左上角显示 `SHOT 01`。
   - tags 与描述在同一容器内。
   - 设置图标仍打开 popover。
4. **集成**：
   - 创建带 `@人物` 的描述，保存后重新打开仍显示 tag。
   - 旧数据（无 `mentions`）正常显示和编辑。

---

## Open Questions / Decisions

1. **编辑器技术选型**：复用 Tiptap + 现有 mention 扩展，而非自研 input overlay。已定。
2. **人物标签悬停卡片**：本期不做，保持简单。已定。
3. **多行描述**：默认 Enter 提交（或失焦提交），`Shift+Enter` 插入 `hardBreak` 换行；`Escape` 取消。已定。
4. **mention 显示名解析**：渲染时从 `EntityDictionary` 解析，不持久化名字。已定。
