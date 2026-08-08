# 场景标题与角色 cue 结构化编辑实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把场景标题和角色 cue 的编辑从自由文本改为结构化字段输入（内/外、时间用 select；地点/角色用「文本 + 字典 select」复合），使编辑显示与渲染位置一致；NodeView 改为 React 组件。

**Architecture:** 复用刚完成的实体外部化架构——编辑字段写入块 attrs（`intExt`/`locationId`/`timeOfDay`/`characterId`）并重建 `text` 为渲染形式；新地点/角色 upsert 进外部 `EntityDictionary`。`SceneHeadingNodeView`/`CharacterCueNodeView` 用 `ReactNodeViewRenderer` 重构，编辑态渲染结构化组件，非编辑态保持格式化覆盖层。字典经 `SessionBridgeExtension` 的 storage 注入 NodeView。

**Tech Stack:** TypeScript, React 19, Tiptap v3 (`@tiptap/react` ReactNodeViewRenderer), Loro, Vitest, Playwright。

## Global Constraints

- 编辑态显示的字段 = 渲染文本的字段，位置不跳变（核心目标）。
- 渲染输出不变：好莱坞 `内. {地点} - {时间}`、亚洲 `{地点} {时间} 内`、角色 cue 亚洲冒号。
- 语义树 `text` 重建为渲染形式（如 `内. 旧货码头仓库 - 夜`），`parseHeadingFields` 对其幂等。
- 不改变「文档块引用 + 外部字典」架构；`screenplay-core` 不改。
- 字典经 `SessionBridgeExtension` storage 注入 NodeView；无字典时结构化编辑禁用（select/复合输入 disabled），纯编辑/渲染可用。
- 新地点/角色：先 `dictionary.upsert*` 再写块引用；字典写参与 undo 语义与现有命令一致。
- NodeView 编辑态 contentDOM 不承载自由文本输入；非编辑态 contentDOM 保持透明在布局中（沿用 display:none 修复经验）。

---
## 文件结构

**screenplay-react 修改：**
- `src/extensions/screenplay-commands.ts`：`SessionBridgeExtension(session, dictionary?)` → storage `{ session, dictionary }`；`createScreenplayExtensions` 加 `dictionary`。
- `src/hooks/useScriptEditor.ts`：把 `entityDictionary` 传入 `createScreenplayExtensions`。
- `src/extensions/screenplay-nodes.ts`：两个 NodeView 改 React 组件。
- `src/editor/format.ts`：`parseHeadingFields` 支持 `内./外./内外.`。
- 新建 `src/extensions/heading-editor/`：
  - `constants.ts`：`INT_EXT_OPTIONS`、`TIME_OF_DAY_OPTIONS`。
  - `apply-fields.ts`：纯函数 `applySceneHeadingFields` / `applyCharacterCueFields`（attrs + text + 字典联动）。
  - `EntityPickerInput.tsx`：文本 + 字典 select 复合输入组件。
  - `SceneHeadingEditor.tsx`：I/O select + 地点复合 + 时间 select。
  - `CharacterCueEditor.tsx`：角色复合输入。

**测试：**
- `src/test/format.test.ts`：幂等渲染用例。
- 新建 `src/test/heading-editor.test.ts`：`apply-fields` 数据流。
- `src/test/ScriptEditor.test.tsx`、E2E 更新。

---

### Task 1: 字典注入 NodeView bridge

**Files:**
- Modify: `packages/screenplay-react/src/extensions/screenplay-commands.ts`
- Modify: `packages/screenplay-react/src/hooks/useScriptEditor.ts`
- Modify: `packages/screenplay-react/src/extensions/screenplay-nodes.ts`（storage 类型加 dictionary）

**Interfaces:**
- Produces: `SessionBridgeExtension(session, dictionary?)` → `storage: { session, dictionary }`；
  `createScreenplayExtensions({ session, episodeId, dictionary? })`。

- [ ] **Step 1: 扩展 SessionBridgeExtension**

```ts
export const SessionBridgeExtension = (
  session: WorkspaceSession,
  dictionary?: EntityDictionary,
) =>
  Extension.create({
    name: 'screenplaySessionBridge',
    addStorage() {
      return { session, dictionary }
    },
  })
```

`createScreenplayExtensions` 签名加 `dictionary?: EntityDictionary`，传给 `SessionBridgeExtension(options.session, options.dictionary)`。

- [ ] **Step 2: useScriptEditor 传字典**

`useScriptEditor` 的 `extensions` useMemo 改为把 `entityDictionary` 传入：

```ts
const extensions = useMemo(
  () => [
    ...ScreenplayNodes,
    ...createScreenplayExtensions({ session, episodeId, dictionary: entityDictionary }),
  ],
  [session, episodeId, entityDictionary],
)
```

- [ ] **Step 3: NodeView storage 类型加 dictionary**

`screenplay-nodes.ts` 里 `Record<string, { session?: WorkspaceSession }>` → 加 `dictionary?: EntityDictionary`。

- [ ] **Step 4: 运行测试确认无回归**

Run: `pnpm --filter @dreamloom/screenplay-react test`、`pnpm --filter @dreamloom/screenplay-react lint`
Expected: PASS（纯注入，无行为变化）

- [ ] **Step 5: 提交**

```bash
git add packages/screenplay-react/src/extensions/screenplay-commands.ts packages/screenplay-react/src/hooks/useScriptEditor.ts packages/screenplay-react/src/extensions/screenplay-nodes.ts
git commit -m "feat: inject entity dictionary into the session bridge for node views"
```

---

### Task 2: parseHeadingFields 支持短标记（text 幂等）

**Files:**
- Modify: `packages/screenplay-react/src/editor/format.ts`
- Test: `packages/screenplay-react/src/test/format.test.ts`

**Interfaces:**
- Consumes: 现有 `parseHeadingFields` / `renderSceneHeadingText`。
- Produces: `parseHeadingFields('内. 旧货码头仓库 - 夜')` → `{ intExt: 'INT', location: '旧货码头仓库', timeOfDay: '夜' }`。

- [ ] **Step 1: 写失败测试**

```ts
// format.test.ts —— parseHeadingFields describe 内新增
it('parses the rendered short marker form', () => {
  expect(parseHeadingFields('内. 旧货码头仓库 - 夜')).toEqual({
    intExt: 'INT',
    location: '旧货码头仓库',
    timeOfDay: '夜',
  })
  expect(parseHeadingFields('外. 茶馆后门 - 日')?.intExt).toBe('EXT')
  expect(parseHeadingFields('内外. 码头 - 夜')?.intExt).toBe('INT_EXT')
})
```

- [ ] **Step 2: 运行确认失败**

Run: `pnpm --filter @dreamloom/screenplay-react test -- src/test/format.test.ts`
Expected: FAIL（`内.` 未匹配）

- [ ] **Step 3: 扩展 HEADING_FIELDS 正则与映射**

```ts
const HEADING_FIELDS =
  /^(内景|外景|内外景|内\.|外\.|内外\.|INT\.|EXT\.|INT\/EXT\.)[.．。\s]*(.+?)[\s]*[-－—/／][\s]*(.+)$/
// intExt 映射增加：'内.'→INT, '外.'→EXT, '内外.'→INT_EXT
```

- [ ] **Step 4: 运行通过 + 幂等验证**

Run: `pnpm --filter @dreamloom/screenplay-react test -- src/test/format.test.ts`
确认 `renderSceneHeadingText('内. 旧货码头仓库 - 夜', 'hollywood') === '内. 旧货码头仓库 - 夜'`（幂等），补一条断言。

- [ ] **Step 5: 提交**

```bash
git add packages/screenplay-react/src/editor/format.ts packages/screenplay-react/src/test/format.test.ts
git commit -m "feat: parse the rendered short-marker heading form idempotently"
```

---

### Task 3: 编辑字段应用逻辑（纯函数 + 常量）

**Files:**
- Create: `packages/screenplay-react/src/extensions/heading-editor/constants.ts`
- Create: `packages/screenplay-react/src/extensions/heading-editor/apply-fields.ts`
- Test: `packages/screenplay-react/src/test/heading-editor.test.ts`
- Modify: `packages/screenplay-react/src/index.ts`（如需导出测试辅助）

**Interfaces:**
- Produces:
  ```ts
  export const INT_EXT_OPTIONS: { label: string; value: IntExt }[]
  export const TIME_OF_DAY_OPTIONS: string[]
  export type HeadingLocationRef = { id: LocationId } | { name: string }
  export function applySceneHeadingFields(
    editor: Editor,
    pos: number,
    fields: { intExt: IntExt; location: HeadingLocationRef; timeOfDay: string },
    dictionary: EntityDictionary,
  ): void
  export function applyCharacterCueFields(
    editor: Editor,
    pos: number,
    character: { id: CharacterId } | { name: string },
    dictionary: EntityDictionary,
  ): void
  ```

- [ ] **Step 1: 定义常量**

```ts
export const INT_EXT_OPTIONS: { label: string; value: IntExt }[] = [
  { label: '内', value: 'INT' },
  { label: '外', value: 'EXT' },
  { label: '内外', value: 'INT_EXT' },
]
export const TIME_OF_DAY_OPTIONS = ['日', '夜', '黄昏', '黎明', '清晨', '午后']
```

- [ ] **Step 2: 写失败测试（apply-fields 数据流）**

用 `createScriptEditor` + `createMemoryEntityDictionary` 构造真实编辑器，验证：
- `applySceneHeadingFields(editor, headingPos, { intExt: 'EXT', location: { name: '新码头' }, timeOfDay: '日' }, dict)` 后：节点 attrs `intExt='EXT'`、`locationId` 指向新字典地点、`text === '外. 新码头 - 日'`、`dict.getLocations()` 含新地点。
- 选中已有地点 `{ id: 'location_001' }`：`locationId === 'location_001'`，text 用 `dict.getLocation('location_001').name`。
- `applyCharacterCueFields` 同理（新角色入字典 + `characterId` + text）。

（`headingPos` 用 `findCurrentScene` 或 `doc.descendants` 定位第一个 sceneHeading 的位置。）

- [ ] **Step 3: 运行确认失败**

Run: `pnpm --filter @dreamloom/screenplay-react test -- src/test/heading-editor.test.ts`
Expected: FAIL（函数不存在）

- [ ] **Step 4: 实现 apply-fields**

```ts
export function applySceneHeadingFields(editor, pos, fields, dictionary) {
  // 1) 地点：新建文本 → dictionary.upsertLocation + 取 id；已有 id → 直接用。
  let locationId: LocationId | null
  let locationName: string
  if ('name' in fields.location) {
    locationId = createId('location') as LocationId
    dictionary.upsertLocation({ id: locationId, name: fields.location.name, createdAt: Date.now() })
    locationName = fields.location.name
  } else {
    locationId = fields.location.id
    locationName = dictionary.getLocation(locationId)?.name ?? ''
  }
  const text = `${shortMarker(fields.intExt)}. ${locationName} - ${fields.timeOfDay}`
  // 2) 在 editor.commands.command 里：
  //    - tr.setNodeMarkup(pos, undefined, { ...node.attrs, intExt, locationId, timeOfDay })
  //    - 替换节点文本：resolve content 起点，删旧 text 节点，插 schema.text(text)
  // 3) 返回 true
}
```

`applyCharacterCueFields` 同理：新角色 → upsertCharacter；text = 角色名；`characterId` 写 attrs。

文本替换细节（PM）：`$pos = tr.doc.resolve(pos + 1)`；`start = $pos.start()`（inline content 起点）、`end = $pos.end()`；`tr.replaceWith(start, end, schema.text(text))`。若 content 为空或结构变化，用 `tr.insertText` / `tr.replaceWith` 兼容。

- [ ] **Step 5: 运行通过**

Run: `pnpm --filter @dreamloom/screenplay-react test -- src/test/heading-editor.test.ts`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add packages/screenplay-react/src/extensions/heading-editor packages/screenplay-react/src/test/heading-editor.test.ts
git commit -m "feat: apply structured heading/cue fields to attrs, text, and dictionary"
```

---

### Task 4: React 编辑组件（select / 复合输入）

**Files:**
- Create: `packages/screenplay-react/src/extensions/heading-editor/EntityPickerInput.tsx`
- Create: `packages/screenplay-react/src/extensions/heading-editor/SceneHeadingEditor.tsx`
- Create: `packages/screenplay-react/src/extensions/heading-editor/CharacterCueEditor.tsx`
- Test: `packages/screenplay-react/src/test/heading-editor.test.tsx`

**Interfaces:**
- Consumes: `applySceneHeadingFields` / `applyCharacterCueFields`、`INT_EXT_OPTIONS`、`TIME_OF_DAY_OPTIONS`、`EntityDictionary`。
- Produces:
  ```tsx
  <SceneHeadingEditor node={PMNode} getPos={() => number | undefined} editor={Editor} dictionary={EntityDictionary} session={WorkspaceSession} />
  <CharacterCueEditor node={PMNode} getPos={...} editor={Editor} dictionary={EntityDictionary} />
  ```

- [ ] **Step 1: EntityPickerInput（复合输入）**

文本输入框 + 下拉建议（字典条目）。输入文本且命中字典条目时显示建议；选择建议 → 选中该 id；未选择直接失焦 → 视为新建文本。Props：
```tsx
type Props = {
  dictionary: EntityDictionary
  kind: 'locations' | 'characters'
  value: { id: string } | { name: string } | null
  onChange: (value: { id: string } | { name: string } | null) => void
  placeholder?: string
}
```
用原生 `<input>` + `<datalist>`（或受控下拉列表）实现；实现细节可选，保证「文本新建 / 字典选择」两种结果经 `onChange` 上报。

- [ ] **Step 2: SceneHeadingEditor**

从 `node` attrs/text 初始化三字段值；渲染 I/O `<select>`（`INT_EXT_OPTIONS`）、`<EntityPickerInput kind="locations">`、时间 `<select>`（`TIME_OF_DAY_OPTIONS`）。任一字段变更 → 组装 `fields` → `applySceneHeadingFields(editor, getPos(), fields, dictionary)`。

初值来源：`intExt` 从 `node.attrs.intExt`；时间从 `node.attrs.timeOfDay`（或解析 text 回退）；地点用 `node.attrs.locationId`（若有）或解析 text 的地点文本。

- [ ] **Step 3: CharacterCueEditor**

角色 `<EntityPickerInput kind="characters">`；变更 → `applyCharacterCueFields`。

- [ ] **Step 4: 写组件渲染测试**

`heading-editor.test.tsx`：渲染 `SceneHeadingEditor`（用真实 editor + 内存字典 + 一个 sceneHeading 节点），断言 select 初值正确；触发 onChange 后节点 attrs/text 更新（复用 Task 3 的 apply 断言）。`EntityPickerInput` 的字典建议出现。

- [ ] **Step 5: 运行通过**

Run: `pnpm --filter @dreamloom/screenplay-react test`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add packages/screenplay-react/src/extensions/heading-editor packages/screenplay-react/src/test/heading-editor.test.tsx
git commit -m "feat: render structured heading and cue editors"
```

---

### Task 5: SceneHeadingNodeView 改为 React NodeView

**Files:**
- Modify: `packages/screenplay-react/src/extensions/screenplay-nodes.ts`

**Interfaces:**
- Consumes: `SceneHeadingEditor`、`ReactNodeViewRenderer`、`NodeViewWrapper`、`NodeViewContent`。
- Produces: `SceneHeading` 节点的 `addNodeView` 用 `ReactNodeViewRenderer(SceneHeadingView)`。

- [ ] **Step 1: 写 React 组件 `SceneHeadingView`**

从 `editor.extensionStorage.screenplaySessionBridge` 拿 `{ session, dictionary }`；从 `props`（node、getPos、editor）驱动。编辑态判定沿用现有逻辑（选区在节点内 + `editor.isFocused`），通过 `useEditorState`/`useState` + `editor.on('selectionUpdate')` 订阅。

DOM 结构（延续现有 class 与 CSS）：
```tsx
<NodeViewWrapper as="div" className="dl-scene-heading" data-block-type="scene-heading">
  <span className="dl-scene-no" contentEditable={false}>{sceneNumber}</span>
  <span className="dl-scene-heading-area">
    {editing ? (
      <SceneHeadingEditor node={node} getPos={getPos} editor={editor} session={session} dictionary={dictionary} />
    ) : (
      <span className="dl-scene-heading-formatted" contentEditable={false}>
        {renderSceneHeadingText(node.textContent, session.getPreferredFormat())}
      </span>
    )}
    <NodeViewContent as="span" className="dl-scene-heading-content" style={{ color: 'transparent' }} />
  </span>
</NodeViewWrapper>
```

场号 `sceneNumber` 逻辑（`computeSceneNumber`）从旧类迁移为纯函数或在组件内复算（用 `editor.state.doc` + `session.getFormatConfig()`）。

- [ ] **Step 2: 迁移 `update` / 订阅逻辑**

React 组件里用 `useEditorState` 订阅：`selection` 变化 → 重算 `editing`；`session.subscribe` → 重算格式化文本与场号。`update()` 返回 true（React 组件自行反映 node 变化）。

- [ ] **Step 3: 接线 `addNodeView`**

`SceneHeading` 节点的 `addNodeView`：从 storage 拿 session（无 session 返回 null，逻辑保留），返回 `ReactNodeViewRenderer(SceneHeadingView)`。

- [ ] **Step 4: 更新/验证既有 NodeView 测试**

`editor.test.ts` 的标题相关断言（formatted 文本、focus 切换、场号）应保持通过；必要时调整选择器/时序。

- [ ] **Step 5: 运行测试**

Run: `pnpm --filter @dreamloom/screenplay-react test`、`lint`
Expected: PASS（浏览器手动验证编辑态 select 渲染 + 位置一致）

- [ ] **Step 6: 提交**

```bash
git add packages/screenplay-react/src/extensions/screenplay-nodes.ts
git commit -m "feat: render scene heading node view in React with structured editing"
```

---

### Task 6: CharacterCueNodeView 改为 React NodeView

**Files:**
- Modify: `packages/screenplay-react/src/extensions/screenplay-nodes.ts`

**Interfaces:**
- Consumes: `CharacterCueEditor`、`ReactNodeViewRenderer`。
- Produces: `CharacterCue` 节点 `addNodeView` 用 `ReactNodeViewRenderer(CharacterCueView)`。

- [ ] **Step 1: 写 `CharacterCueView` 组件**

非编辑态保持 `dl-character-cue-content` 文本 + 亚洲冒号（`renderCharacterCueText(node.textContent, format)`）；编辑态渲染 `<CharacterCueEditor>`。`editing` 判定同标题（选区在节点内 + focused）。

- [ ] **Step 2: 接线 addNodeView**

从 storage 拿 session；返回 `ReactNodeViewRenderer(CharacterCueView)`。

- [ ] **Step 3: 更新既有测试（cue 冒号、hidden）**

`editor.test.ts` 的 cue 相关断言保持通过。

- [ ] **Step 4: 运行测试 + lint**

Run: `pnpm --filter @dreamloom/screenplay-react test`、`lint`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/screenplay-react/src/extensions/screenplay-nodes.ts
git commit -m "feat: render character cue node view in React with structured editing"
```

---

### Task 7: E2E 验证 + 回归

**Files:**
- Modify: `packages/screenplay-react/playground/e2e/format-rendering.spec.ts`（如需）
- Create: `packages/screenplay-react/playground/e2e/structured-heading.spec.ts`

- [ ] **Step 1: 新增 E2E（结构化编辑 → 位置一致）**

```ts
test('structured heading editing keeps render position', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText('内. 旧货码头仓库 - 夜')
  // 点击标题进入编辑态
  await page.locator('.dl-scene-heading-area').first().click()
  // 编辑态出现 I/O select；改外 → 失焦
  await page.locator('.dl-scene-heading select').first().selectOption('外')
  // 失焦后渲染与编辑值一致（外. 旧货码头仓库 - 夜）
  await page.locator('.dl-scene-heading-content').first().click()  // 聚焦其他块以失焦
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText('外. 旧货码头仓库 - 夜')
})
```

（选择器按 Task 5/6 实际 DOM 调整。）

- [ ] **Step 2: 运行 E2E**

Run: `npx playwright test format-rendering.spec.ts structured-heading.spec.ts`
Expected: PASS

- [ ] **Step 3: 全量回归**

Run: `pnpm test`、`npx playwright test`、各包 lint
Expected: 全绿

- [ ] **Step 4: 提交**

```bash
git add packages/screenplay-react/playground/e2e
git commit -m "test: cover structured heading editing position consistency in E2E"
```

---

## Self-Review

**1. Spec coverage：**
- 完全结构化编辑（I/O select + 地点复合 + 时间 select）→ Task 4 组件、Task 5/6 NodeView 集成。
- 时间 select 固定枚举 → Task 3 `TIME_OF_DAY_OPTIONS`、Task 4。
- I/O select 映射 intExt → Task 3 `INT_EXT_OPTIONS` + apply。
- 地点/角色复合 + 字典联动（新建入库 + 引用）→ Task 3 apply-fields、Task 4 EntityPickerInput。
- NodeView React 化 → Task 5（标题）、Task 6（cue）。
- text 重建渲染形式 + 幂等 → Task 2（parseHeadingFields）、Task 3（apply）。
- 渲染不变（好莱坞 `内.`、亚洲冒号）→ 各任务保留现有 render 调用。
- 字典注入 NodeView → Task 1 bridge。
- 无字典禁用 → Global Constraints；Task 4/5 组件在 `dictionary` 缺失时 disabled。

**2. Placeholder scan：** 无 TBD；每任务含失败测试、实现、运行命令、提交。Task 4 的 `EntityPickerInput` 实现（input+datalist）留有选择空间，但验收标准明确（两种结果经 onChange 上报）。

**3. Type consistency：**
- `applySceneHeadingFields(editor, pos, fields, dictionary)`、`applyCharacterCueFields(editor, pos, character, dictionary)` 在 Task 3 定义、Task 4 组件调用一致。
- `SceneHeadingEditor` / `CharacterCueEditor` props `{ node, getPos, editor, session?, dictionary }` 在 Task 4/5/6 一致。
- `SessionBridgeExtension(session, dictionary?)`、`createScreenplayExtensions({ session, episodeId, dictionary? })` 在 Task 1 定义、Task 5/6 消费一致。
- `INT_EXT_OPTIONS` / `TIME_OF_DAY_OPTIONS` 名称跨 Task 3/4 一致。
