# 剧本与视频分镜道具引用 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在剧本编辑器和视频分镜中，通过统一的 `@` 面板搜索、插入和维护道具引用，同时保持现有角色引用、文本导出与视频生成参考行为兼容。

**Architecture:** 将现有零宽 `InlineMention` 扩展为角色/道具联合类型，剧本 Loro 文档和视频分镜快照都保存稳定 ID、名称快照与 UTF-16 偏移。共享 Tiptap suggestion 负责“全部 / 角色 / 道具”选择，两个编辑器复用道具节点、名称解析和键盘行为；web 宿主通过注册动作打开现有道具详情和完整创建抽屉。

**Tech Stack:** TypeScript、React 19、Tiptap 3、Loro/ProseMirror、Base UI、Tailwind v4、Vitest、Testing Library、Playwright、pnpm workspace。

**Spec:** `docs/superpowers/specs/2026-11-04-prop-mentions-design.md`

## Global Constraints

- 两个编辑器共享核心引用能力，不复制两套近似实现。
- 道具关联依据是稳定 `PropId`；字典命中时显示最新名称，失效时使用创建/替换引用保存的 `name` 快照，同名新道具不得自动接管。
- 不改变现有角色无匹配时 `Enter` 保留 `@查询词` 原文的行为；只有显式选择“新建道具”才进入创建流程。
- 不改变现有角色标签的 hover/点击操作，不把角色引用重写成新交互。
- 视频生成 brief 继续只把角色 mention 作为人物参考；道具只按名称进入文本，不注入道具描述、设定图或生成任务关联。
- Agent 客户端写入工具和自动建道具不在本次范围；`parseMentionMarkers` 的现有签名和未知角色校验保持不变。
- 道具创建复用完整 `EntityEditDrawer kind="prop"`；保存后插入，取消后恢复原编辑位置，均不丢失正文。
- 使用现有 UI、CSS 变量和动效模式，不新增编辑器框架或数据库依赖；不新增裸 SQL 或服务端写入。
- 工作区已有 seedance、场地卡片及其他文档改动；只修改本计划文件，不还原或混入用户改动。
- 不自动提交或推送，除非用户另行明确要求。

## Review Focus

- 中文输入法 composition、无匹配 Enter 与删除 `@`：不得误插入、丢正文或改变既有角色路径；Task 3 的交互测试覆盖。
- 同名道具、缺失字典、改名与删除：必须按 ID 关联并保留名称快照；Task 1、Task 2 的模型和生命周期测试覆盖。
- 剧本与视频分镜的撤销/重做、快照恢复、复制和导出：不得丢节点、泄漏 ID 或改变相邻文本；Task 2、Task 4、Task 5 分别覆盖。
- 混合结果中的键盘顺序、Tab/Shift+Tab 和抽屉焦点恢复：不得出现焦点陷阱或按键永久被接管；Task 3、Task 6 覆盖。
- 视频 brief 与 Agent 兼容：道具不得被误当角色参考，未知 `@名字` 校验不得静默放宽；Task 5 覆盖。

---

### Task 1: 扩展共享 InlineMention 模型与 Loro 往返

**Files:**
- Modify: `packages/script-core/src/schema.ts:173-184`
- Modify: `packages/script-core/src/drama.ts:125-155,1240-1273`
- Modify: `packages/script-core/src/index.ts`
- Create: `packages/script-core/src/inline-mentions.ts`
- Test: `packages/script-core/test/schema.test.ts`
- Test: `packages/script-core/test/inline-mention.test.ts`
- Test: `packages/script-core/test/production-rolls.test.ts`
- Test: `packages/script-core/test/mention-markers.test.ts`

**Interfaces:**
- Produces: `InlineMention = { characterId: CharacterId; index: number } | { propId: PropId; name: string; index: number }`；旧角色快照无需迁移。
- Produces: `resolveInlineMentionText(text: string, mentions: readonly InlineMention[] | undefined, dictionary: EntityDictionary | undefined, options?: { missingCharacter?: 'unknown' | 'skip' }): string`，按偏移插回名称；道具缺失时使用其 `name` 快照。
- Keeps: `parseMentionMarkers(description, characters)` 的签名、角色结果和 `unknownNames` 行为不变。

- [ ] **Step 1: 写联合 Schema、快照往返与 Agent 兼容失败测试**

在 `schema.test.ts` 和 `production-rolls.test.ts` 分别让 `Shot` / `ProductionShot` 接受：
```ts
mentions: [{ propId: 'prop_1', name: '旧怀表', index: 2 }]
```
在 `inline-mention.test.ts` 给同一 action 放入一个角色和一个道具，断言 `export → seed → export` 后文本、两个 ID、名称快照及偏移完全相等。保留现有角色断言。运行 `mention-markers.test.ts`，确认后续改动不得改变其当前结果。

- [ ] **Step 2: 运行测试并确认联合类型尚未支持**

Run: `npx vitest run --project script-core packages/script-core/test/schema.test.ts packages/script-core/test/inline-mention.test.ts packages/script-core/test/production-rolls.test.ts packages/script-core/test/mention-markers.test.ts`

Expected: 新增道具用例 FAIL；既有角色和 Agent marker 用例 PASS。

- [ ] **Step 3: 实现联合 Schema 与 Loro 双向编码**

将 `InlineMentionSchema` 改为上述两个对象的 `z.union`。`getNodeMentions` 同时识别 `characterMention` 和 `propMention`；后者读取 `propId`、`name`。`writeNodeContent` 按联合分支写对应 `nodeName` 和 attrs，保持原子零宽、按 `index` 排序及既有边界夹紧逻辑。更新注释，不再把 `mentions` 描述为仅角色。

- [ ] **Step 4: 写共享文本解析失败测试并实现**

新增 `inline-mentions.test.ts`，用混合且乱序的 mention 验证：
```ts
resolveInlineMentionText('拿起并看向', [
  { characterId: 'character_1', index: 4 },
  { propId: 'prop_1', name: '旧怀表', index: 2 },
], dictionary)
```
输出包含当前位置的正确名称；道具改名后用最新名，删除后用快照；角色缺失在默认模式为“未知角色”，在 `missingCharacter:'skip'` 模式为空串。随后在 `inline-mentions.ts` 实现并从 core index 导出。

- [ ] **Step 5: 运行 core 回归与类型检查**

Run: `npx vitest run --project script-core packages/script-core/test/schema.test.ts packages/script-core/test/inline-mention.test.ts packages/script-core/test/inline-mentions.test.ts packages/script-core/test/production-rolls.test.ts packages/script-core/test/mention-markers.test.ts && pnpm --filter @dreamloom/script-core lint`

Expected: PASS，类型检查 exit 0。

---

### Task 2: 新增道具内联节点、生命周期与操作卡片

**Files:**
- Create: `packages/script-react/src/extensions/prop-name.ts`
- Create: `packages/script-react/src/extensions/prop-mention.tsx`
- Modify: `packages/script-react/src/component-registry.ts`
- Modify: `packages/script-react/src/extensions/script-nodes.ts`
- Modify: `packages/script-react/src/index.ts`
- Modify: `packages/script-react/src/styles.css`
- Test: `packages/script-react/src/test/prop-mention.test.tsx`
- Test: `packages/script-react/src/test/character-mention.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 `PropId` 与道具字典现有方法。
- Produces: `PropMention` Tiptap inline atom，attrs 为 `{ propId: PropId; name: string }`，DOM 为 `.dl-prop-mention[data-mention-prop-id]`。
- Produces: `resolvePropName(dictionary: EntityDictionary | undefined, propId: PropId, snapshotName: string): string`。
- Produces: 注册表 `propActions.openProp(propId)` 与 `propActions.createProp({ name, onCreated, onClose })`；Task 3 和 Task 6 使用同一接口。

- [ ] **Step 1: 写道具节点改名、删除和同名隔离失败测试**

在 `prop-mention.test.tsx` 用最小 Tiptap schema 和 `createMemoryEntityStore` 插入 `{ propId:'prop_1', name:'旧怀表' }`。断言初始显示 `@旧怀表` 的视觉结构、字典改名后立即显示新名、删除后仍显示 `旧怀表` 且保留 `propId`；创建另一个同名但不同 ID 的道具不得改变原节点。缺失字典时仍渲染快照，不抛错。

- [ ] **Step 2: 写操作卡片、复制和撤销失败测试**

单击标签后断言出现“查看道具 / 替换引用 / 取消引用”：
- “查看道具”调用 `openProp('prop_1')`。
- 替换列表只含道具；选择后原位更新 `propId/name`。
- “取消引用”把 atom 替换为当前解析名称的普通文本。
- 外部纯文本复制为 `@当前名称`，不含内部 ID。
- 剧本编辑器中插入、替换、取消后分别 `undo()` / `redo()`，节点与相邻正文恢复。
- 光标在道具 atom 后第一次 Backspace 为 NodeSelection，第二次才删除；现有角色测试不变。

- [ ] **Step 3: 运行测试并确认节点不存在**

Run: `npx vitest run --project script-react packages/script-react/src/test/prop-mention.test.tsx packages/script-react/src/test/character-mention.test.tsx`

Expected: 新测试因 `PropMention` 和 `propActions` 未定义而 FAIL；既有角色用例保持 PASS。

- [ ] **Step 4: 实现 PropMention 与名称解析**

`prop-name.ts` 实现字典最新名优先、快照兜底。`prop-mention.tsx` 实现 atom 的 HTML parse/render、按 ID 订阅字典、单击操作卡片、固定为道具的替换列表、查看/取消操作和 `renderText` 的 `@名称` 输出。替换使用 `updateAttributes`，取消用当前节点范围插入文本，使现有编辑器历史记录事务。

在 `component-registry.ts` 加入上述动作类型及合并/恢复逻辑；在 `ScriptNodes` 注册并从包入口导出。无宿主动作时隐藏“查看/新建”，替换和取消仍可用。

- [ ] **Step 5: 实现道具视觉与状态样式**

在 `styles.css` 复用角色 atom 的布局与 `@` 前缀方式，增加暖色低透明背景、图标、选中焦点环、失效虚线/警告状态；标签不撑高行。操作卡片使用现有 popover 变量、圆角和阴影。增加 `motion-reduce` 等价规则，不改变角色 CSS。

- [ ] **Step 6: 运行 script-react 回归与类型检查**

Run: `npx vitest run --project script-react packages/script-react/src/test/prop-mention.test.tsx packages/script-react/src/test/character-mention.test.tsx && pnpm --filter @dreamloom/script-react lint`

Expected: PASS，类型检查 exit 0。

---

### Task 3: 把 @ Suggestion 升级为统一实体选择器

**Files:**
- Create: `packages/script-react/src/extensions/entity-mention-popup.ts`
- Create: `packages/script-react/src/extensions/entity-mention-suggestion.ts`
- Modify: `packages/script-react/src/extensions/character-mention.tsx`
- Modify: `packages/script-react/src/styles.css`
- Test: `packages/script-react/src/test/character-mention.test.tsx`
- Test: `packages/script-react/src/test/prop-mention.test.tsx`

**Interfaces:**
- Consumes: Task 2 的 `PropMention`、`propActions.createProp`。
- Produces: `EntityMentionSuggestion`；保留 `CharacterMentionSuggestion` 作为兼容别名，保留 `mentionSuggestionPluginKey` 供 `ShotDescriptionEditor` 检查激活状态。
- Selection: `{ kind:'character'; id:CharacterId } | { kind:'prop'; id:PropId; name:string }`。

- [ ] **Step 1: 写分类、混合搜索和键盘失败测试**

基于现有 `@林` 测试扩展：
- 默认“全部”，空查询按角色后道具分组；输入名称跨类型过滤。
- `Tab / Shift+Tab` 在全部、角色、道具间循环并保留 query。
- `↑ / ↓` 只遍历当前分类的可见项，Enter 插入当前选中实体。
- 道具插入产生 `propMention` 和名称快照，角色仍产生原 `characterMention`。
- email-like `john@` 不触发；Esc/点击外部保留原文；删除触发用的 `@` 后退出 suggestion 且后续输入不立即重开。
- `event.isComposing` 时不拦截 Enter 或导航键。

- [ ] **Step 2: 写无匹配与显式创建失败测试**

无匹配时直接 Enter 仍保留 `@查询词` 且不新建。全部/道具分类显示“新建道具「查询词」”，角色分类不显示；通过方向键或鼠标显式选择才调用 `createProp`。创建回调返回道具后，用保存的 range 插入；取消调用恢复原编辑器焦点。切换分类不得清空查询。

- [ ] **Step 3: 运行测试并确认当前只支持角色**

Run: `npx vitest run --project script-react packages/script-react/src/test/character-mention.test.tsx packages/script-react/src/test/prop-mention.test.tsx`

Expected: 分类、道具插入、Tab 和创建用例 FAIL；角色插入、无匹配原文、email 和 Esc 旧用例 PASS。

- [ ] **Step 4: 拆分并实现共享 suggestion/popup**

将现有 suggestion 移到 `entity-mention-suggestion.ts`，保留原文件 re-export。`entity-mention-popup.ts` 沿用当前 body portal、caret 跟踪和编辑器焦点模型，增加查询镜像、三个分类、分组标题、结果行、固定快捷键 footer 与显式创建项。列表导航以“可见实体 + 可选创建项”为单一顺序；无结果时默认不高亮创建项，因此直接 Enter 仍走原文路径。

命令按 selection 类型插入对应 atom，并保留现有尾随空格与光标位置。只有弹窗激活时接管设计列出的按键，退出后全部恢复。

- [ ] **Step 5: 完成面板视觉、定位与可访问性**

按 spec 设置 `336px` 宽、`360px` 最大高、40px 查询区、32px 分类、44px 结果行和固定 footer；使用现有 popover/accent/muted 变量。空间不足时上翻，水平方向至少留 8px。增加 open `150–180ms`、close `100–120ms`、选中 `80–100ms` 及减少动态效果规则。

弹层使用 listbox/option 或等价语义，编辑器通过 `aria-expanded`、`aria-controls`、`aria-activedescendant` 表达当前状态；分类有选中语义。节点卸载和 suggestion exit 都清理监听器、RAF 与 aria 属性。

- [ ] **Step 6: 运行共享编辑器回归**

Run: `npx vitest run --project script-react packages/script-react/src/test/character-mention.test.tsx packages/script-react/src/test/prop-mention.test.tsx packages/script-react/src/test/block-convert.test.ts && pnpm --filter @dreamloom/script-react lint`

Expected: PASS，类型检查 exit 0。

---

### Task 4: 接通剧本块转换、复制与纯文本导出

**Files:**
- Modify: `packages/script-react/src/extensions/block-convert.ts:65-90`
- Modify: `packages/script-react/src/editor/format.ts:103-144`
- Test: `packages/script-react/src/test/block-convert.test.ts`
- Test: `packages/script-react/src/test/format.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `resolveInlineMentionText` 和 Task 2 的 `resolvePropName`。
- Produces: `resolvedBlockText` 与 `renderEpisodeText` 对角色/道具使用一致名称规则；道具导出不带 ID，失效时使用快照。

- [ ] **Step 1: 写混合引用转换和导出失败测试**

在 action 中构造“正文 + characterMention + propMention + 正文”，断言 prose→prose 保留两个 atom；转换到需要文本的路径时使用最新角色名和道具名。`renderEpisodeText` 对带 mentions 的 block 必须插回名称而不是只输出 `block.text`；道具改名后输出新名，删除后输出快照，相邻标点不变，输出不包含 `prop_`。

- [ ] **Step 2: 运行测试并确认道具被遗漏**

Run: `npx vitest run --project script-react packages/script-react/src/test/block-convert.test.ts packages/script-react/src/test/format.test.ts`

Expected: 新增道具转换和 mixed mention 导出 FAIL。

- [ ] **Step 3: 实现统一文本解析**

`resolvedBlockText` 增加 `propMention` 分支。`renderEpisodeText` 对普通 prose block 调用 `resolveInlineMentionText(block.text, block.mentions, dictionary)`；角色缺失保持“未知角色”，道具缺失由共享函数使用快照。不要给结构化块手工拼接额外名称。

- [ ] **Step 4: 运行剧本完整相关回归**

Run: `npx vitest run --project script-react packages/script-react/src/test/block-convert.test.ts packages/script-react/src/test/format.test.ts packages/script-react/src/test/character-mention.test.tsx packages/script-react/src/test/prop-mention.test.tsx && pnpm --filter @dreamloom/script-react lint`

Expected: PASS，类型检查 exit 0。

---

### Task 5: 接入剧本分镜与制片视频分镜

**Files:**
- Modify: `apps/web/src/components/ShotDescriptionEditor.tsx`
- Modify: `apps/web/src/imagegen/references.ts`
- Modify: `apps/web/src/videogen/brief.ts`
- Modify: `apps/web/src/views/ProductionView.tsx:125-149`
- Modify: `apps/web/src/production/flow-model.ts:191-206`
- Modify: `apps/web/src/production/nodes.tsx:470-490`
- Test: `apps/web/test/shot-description-editor.test.tsx`
- Test: `apps/web/src/imagegen/references.test.ts`
- Test: `apps/web/test/videogen-brief.test.ts`
- Test: `apps/web/src/production/flow-model.test.ts`
- Test: `apps/web/src/agent/client-tools.test.ts`

**Interfaces:**
- Consumes: Task 1–3 的联合 `InlineMention`、`PropMention`、统一 suggestion 和文本解析函数。
- Keeps: `ShotDescriptionEditorProps.onCommit(text, mentions)` 签名；`mentions` 现在可含两种实体。
- Produces: `videoTimeline(shots, { keyframes?, dictionary? })`；`ProductionView` 调用传入 `entityStore`，旧调用可省略。

- [ ] **Step 1: 写 ShotDescriptionEditor 混合引用往返失败测试**

新增道具初始渲染、`@` 插入、blur commit 测试。构造多行且角色/道具混排的 JSON 往返，断言零宽 atom 不占偏移、`\n` 仍占一个 UTF-16 字符、ZWSP caret host 永不入库。段末道具同样获得 caret host；第一次 Backspace 选中、第二次删除，角色现有删除测试不回归。验证本地 undo/redo 可恢复道具插入、替换和取消。

- [ ] **Step 2: 写下游消费者失败测试**

- `shotMentionedCharacters` 和 video brief 遇到 prop mention 时跳过，不把它当角色。
- `shotPromptText` 在正确偏移插入道具最新名，删除后插入快照；角色缺失仍按原行为跳过。
- `videoTimeline` 传字典后把道具名称放入对应段文本，保留时长、顺序和 keyframe 字段。
- 原 Agent 测试继续断言只有角色 ID，并对未知 `@名字` 返回原错误。

- [ ] **Step 3: 运行 web 测试并确认联合类型尚未接通**

Run: `npx vitest run apps/web/test/shot-description-editor.test.tsx apps/web/src/imagegen/references.test.ts apps/web/test/videogen-brief.test.ts apps/web/src/production/flow-model.test.ts apps/web/src/agent/client-tools.test.ts`

Expected: 道具往返、prompt/timeline 新用例 FAIL；现有角色与 Agent 用例 PASS。

- [ ] **Step 4: 实现双类型编辑器序列化与 caret 处理**

在 `ShotDescriptionEditor` 注册 `PropMention` 并新增 `@tiptap/extensions` 的 UndoRedo 扩展；`buildContent` / `extractContent` 按 `'characterId' in mention` 分支生成或读取两种 atom。将段末 atom 判断抽成 `isInlineMentionNode`，同时服务 character/prop；道具 Backspace 使用 NodeSelection 两段删除，保留角色现有行为。保持 `onCommit`、blur、Enter/Shift+Enter 与 suggestion 激活检查不变。

- [ ] **Step 5: 更新所有 mention 消费者**

`ProductionView`、`shotMentionedCharacters`、`collectMentionedCharacters` 先用 `'characterId' in mention` 窄化，再读取角色 ID。`shotPromptText` 和 `videoTimeline` 使用共享文本解析；生成角色参考列表不加入道具。`ShotFlowNode` 计算 timeline 时传 `entityStore`，其余请求结构不变。

- [ ] **Step 6: 运行 web 相关回归与类型检查**

Run: `npx vitest run apps/web/test/shot-description-editor.test.tsx apps/web/test/canvas-shot-card.test.tsx apps/web/src/imagegen/references.test.ts apps/web/test/videogen-brief.test.ts apps/web/src/production/flow-model.test.ts apps/web/src/views/ProductionView.test.tsx apps/web/src/agent/client-tools.test.ts && pnpm --filter @dreamloom/web lint`

Expected: PASS，类型检查 exit 0。

---

### Task 6: 接入宿主道具创建、详情与焦点恢复

**Files:**
- Create: `apps/web/src/components/PropMentionBridge.tsx`
- Modify: `apps/web/src/components/EntityEditDrawer.tsx`
- Modify: `apps/web/src/App.tsx:176-193`
- Test: `apps/web/test/prop-mention-bridge.test.tsx`
- Test: `apps/web/test/entity-edit-drawer.test.tsx`

**Interfaces:**
- Consumes: Task 2/3 的 `propActions` 注册接口。
- Extends: `EntityEditDrawerProps` 增加可选 `initialName?: string`、`onSaved?: (entityId: string) => void`；现有调用不传时行为不变。
- Produces: `PropMentionBridge` 在 AppRuntime Provider 内注册动作并渲染唯一道具抽屉。

- [ ] **Step 1: 写抽屉预填与保存回调失败测试**

`isNew kind="prop" initialName="青铜剑"` 打开后名称输入已预填；保存后 `onSaved` 收到实际新 prop ID，且 store 中名称/分类/描述完整。取消不写库、不调用 `onSaved`。现有角色、场地和道具抽屉用例保持原行为。

- [ ] **Step 2: 写宿主桥接失败测试**

模拟调用注册表的 `createProp`，断言打开完整抽屉并带入查询名；保存后调用 `onCreated(prop)`，由该回调完成插入并恢复编辑器焦点。取消只调用 `onClose` 恢复焦点。`openProp` 打开对应已有道具详情。卸载或 drama 切换时注销动作并清理 pending 回调，不把回调写入旧 drama。

- [ ] **Step 3: 运行测试并确认接口不存在**

Run: `npx vitest run apps/web/test/prop-mention-bridge.test.tsx apps/web/test/entity-edit-drawer.test.tsx`

Expected: 新接口和桥接用例 FAIL。

- [ ] **Step 4: 实现抽屉扩展与 PropMentionBridge**

抽屉在新建打开时应用 `initialName`，prop upsert 成功后调用 `onSaved(next.id)` 再关闭。桥接组件保存当前 pending 创建/查看状态及回调，用 `registerScriptComponents({ propActions })` 注册；关闭时只执行一次相应收尾，保存时先取得最新 prop 并调用 `onCreated`，随后恢复编辑器焦点。

在 `App.tsx` 的 Provider 内、AppShell 同级挂载桥接组件，使剧本、剧本分镜和制片分镜共享同一抽屉。

- [ ] **Step 5: 运行宿主与实体页回归**

Run: `npx vitest run apps/web/test/prop-mention-bridge.test.tsx apps/web/test/entity-edit-drawer.test.tsx apps/web/test/props-view.test.tsx && pnpm --filter @dreamloom/web lint`

Expected: PASS，类型检查 exit 0。

---

### Task 7: 真实浏览器验收与全量回归

**Files:**
- Create: `apps/web/e2e/prop-mentions.spec.ts`

**Interfaces:**
- Consumes: 前面任务的全部用户路径和现有 `props.spec.ts` / `character-reference-lifecycle.spec.ts` 的真实 server 落库门模式。

- [ ] **Step 1: 写真实浏览器道具引用验收**

新建独立道具和临时剧集，避免依赖共享播种内容：
1. 剧本 action 输入 `@`，验证分类、搜索和键盘插入；刷新后引用仍在。
2. 从全部/道具无结果状态显式新建道具，保存后直接插入；取消另一次创建后正文和焦点保留。
3. 在视频分镜 `ShotDescriptionEditor` 插入同一道具，验证标签、刷新恢复和文本提交。
4. 改名后两处显示最新名；删除后两处保留名称快照、失效状态和相同 prop ID；同名新建不接管。
5. 验证替换、取消引用、整体撤销/重做、复制文本不含 ID；结束时清理临时剧集和道具，并用 server 轮询确认落库/删除。

- [ ] **Step 2: 运行新 E2E 并修复真实浏览器差异**

Run: `pnpm test:e2e:app --grep "道具引用"`

Expected: PASS。若 jsdom 与 Chromium 的 caret/IME 行为不同，以真实 UI 路径修正，不用直接写文档绕过交互。

- [ ] **Step 3: 做视觉与边界手测**

在实际应用检查：光标下方/上方翻转、编辑器边缘 8px、长名称与空结果、键盘高亮、亮/暗主题、减少动态效果、中文输入法 composition，以及 React Flow 节点内弹层不会触发拖拽。记录任何无法自动化的结果。

- [ ] **Step 4: 运行全量检查**

Run:
```bash
pnpm test
pnpm lint
pnpm build
```

Expected: 全部 PASS / exit 0。另运行现有 `props` 与 `character-reference-lifecycle` E2E，确认资产库和角色生命周期不回归：
```bash
pnpm test:e2e:app --grep "道具主流|人物引用生命周期|道具引用"
```

- [ ] **Step 5: 汇总验证证据与未覆盖项**

报告实际通过的测试、浏览器验收和构建结果；若真实生成、中文 IME 或某浏览器未能验证，明确列出，不以单元测试冒充端到端结果。不提交或推送，等待用户检查工作区 diff。
