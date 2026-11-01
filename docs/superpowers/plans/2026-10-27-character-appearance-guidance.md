# Agent 人物形象与括注导入指引 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让内置 Agent 生成以容貌为重点的人物形象描述，并在导入纯文本剧本时避免录入括注块的格式括号。

**Architecture:** 两份常驻 Markdown 指南由现有 `buildAgentSystemPrompt` 注入系统提示词，无需新增 Skill 包或修改工具代码。通过真实技能目录的 prompt 测试同时验证人物描写和括注导入规则。

**Tech Stack:** Markdown、TypeScript、Vitest

## Global Constraints

- 只修改 `apps/server/agent-skills/system-operation.md`、`apps/server/agent-skills/screenwriting.md` 和 `apps/server/test/agent-prompt.test.ts`。
- 不修改人物工具 schema、剧本块渲染代码、生图链路或数据库结构。
- 不改变“只有用户明确提出时才生图”的现有行为。
- 指南使用中文，保留现有标题结构与工具名称。
- 提交时只暂存本任务列出的文件，不带入工作区其他改动。

---

### Task 1: 常驻 Agent 指引与 prompt 覆盖

**Files:**
- Modify: `apps/server/agent-skills/system-operation.md:14-24`
- Modify: `apps/server/agent-skills/screenwriting.md:32-40`
- Test: `apps/server/test/agent-prompt.test.ts:8-19`

**Interfaces:**
- Consumes: 现有 `buildAgentSystemPrompt(skillsDir?: URL): string`，以及 `system-operation.md` 与 `screenwriting.md` 的常驻加载行为。
- Produces: 更新后的系统提示词文本；不新增或更改任何函数签名、工具 schema 或数据格式。

- [ ] **Step 1: 写入失败的 prompt 断言**

在 `apps/server/test/agent-prompt.test.ts` 的 `real skills dir: persona + two guides + storyboarding metadata only` 测试中，于现有 `expect(prompt).toContain('load_agent_skill')` 后加入：

```ts
    expect(prompt).toContain('人物形象描述')
    expect(prompt).toContain('年龄感、脸型、眉眼鼻唇等五官、肤色、发型与发色、体型')
    expect(prompt).toContain('括注正文')
    expect(prompt).toContain('不包含用于包裹正文的首尾格式括号')
```

- [ ] **Step 2: 运行测试并确认因缺少指引而失败**

Run: `npx vitest run apps/server/test/agent-prompt.test.ts`

Expected: FAIL；真实技能目录生成的 prompt 不包含上述新增人物形象和括注规则。

- [ ] **Step 3: 添加人物形象描述规范**

在 `apps/server/agent-skills/system-operation.md` 的“核心概念”中，于“人物颜色”标题前加入：

```markdown
- **人物形象描述**:生成或更新人物时,`appearance` 以容貌和可辨识外形为主,优先描述年龄感、脸型、眉眼鼻唇等五官、肤色、发型与发色、体型,以及伤疤、痣、眼镜等稳定且显著的辨识特征;使用具体、可视化的词句,避免空泛形容。性格、经历、职业和服装造型不要写成形象描述的主体,人物小传仍写入 `bio`,服化道要求仍由定妆生成时的 prompt 表达。
```

- [ ] **Step 4: 添加括注块导入规范**

将 `apps/server/agent-skills/screenwriting.md`“导入纯文本剧本”的第 2 步替换为：

```markdown
2. **逐场景落地**:先 create_scene 建场景标题(location 给地点名,系统会自动关联场地字典、不存在则创建),再 append_blocks 一次写入该场景的全部正文块(顺序:动作行 → characterCue → parenthetical → dialogue → transition)。`parenthetical` 的括号由系统渲染,录入时只写括注正文,不包含用于包裹正文的首尾格式括号——中文 `（…）` 和英文 `(…)` 都先去掉最外层格式括号再写入,避免显示为双层括号;正文内部具有实际含义的括号要保留。
```

- [ ] **Step 5: 运行测试并确认通过**

Run: `npx vitest run apps/server/test/agent-prompt.test.ts`

Expected: PASS，`buildAgentSystemPrompt` 的 3 个测试全部通过。

- [ ] **Step 6: 提交本任务改动**

```bash
git add apps/server/agent-skills/system-operation.md apps/server/agent-skills/screenwriting.md apps/server/test/agent-prompt.test.ts
git commit -m "docs: guide agent appearance and parenthetical text"
```
