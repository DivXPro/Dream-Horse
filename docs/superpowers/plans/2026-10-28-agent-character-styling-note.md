# Agent 人物服化道描述读写与定妆生成 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 Agent 能持久化维护人物 `stylingNote`，并在定妆照提示词中自动携带它，同时保证形象图不携带服化道描述。

**Architecture:** 复用现有 `upsert_character` 与 `generate_character_image`，不增加新工具或数据库字段。人物工具负责局部更新合并；生图工具按 `avatar` / `styling` 分支组装提示词；常驻系统指南向模型明确字段及两类图片的不同规则。

**Tech Stack:** TypeScript、AI SDK `tool`、Zod、Drizzle ORM、Vitest、pnpm workspace。

## Global Constraints

- 设计依据：`docs/superpowers/specs/2026-10-28-agent-character-styling-note-design.md`。
- 不修改数据库结构、普通实体路由、网页端编辑行为或图片回填逻辑。
- `stylingNote` 未传时保留，非空白文本写入，空串或纯空白清空。
- `slot=avatar` 不自动拼接 `appearance` 或 `stylingNote`；`slot=styling` 自动拼接两者中的非空值。
- 当次生图 `prompt` 不自动回写人物资料。
- 保留当前工作区已有未提交修改，只编辑本计划列出的文件；不自动执行 `git commit`。

---

### Task 1: 开放人物服化道描述的 Agent 写入能力

**Files:**
- Modify: `apps/server/src/agent/tools/entities.ts:11-20,75-110`
- Test: `apps/server/test/agent-tools-entities.test.ts:51-80`

**Interfaces:**
- Consumes: 现有 `Character.stylingNote?: string`、`AgentApi.listCharacters()`、`AgentApi.upsertCharacter(character)`。
- Produces: `upsert_character` 接受可选 `stylingNote: string`，并按未传保留、空白清空、非空白覆盖的规则返回完整 `Character`。

- [ ] **Step 1: 写入失败的人物字段集成测试**

在 `apps/server/test/agent-tools-entities.test.ts` 的人物测试区域加入：

```ts
test('upsert_character writes, preserves, and clears stylingNote', async () => {
  const created = (await callTool('upsert_character', {
    name: '林晓',
    appearance: '鹅蛋脸,杏眼,黑色长发',
    stylingNote: '青色长衫,袖口绣云纹',
  })) as { character: { id: string; stylingNote?: string } }
  expect(created.character.stylingNote).toBe('青色长衫,袖口绣云纹')

  const updated = (await callTool('upsert_character', {
    id: created.character.id,
    name: '林晓',
    bio: '药铺掌柜',
  })) as { character: { bio?: string; stylingNote?: string } }
  expect(updated.character.bio).toBe('药铺掌柜')
  expect(updated.character.stylingNote).toBe('青色长衫,袖口绣云纹')

  const restyled = (await callTool('upsert_character', {
    id: created.character.id,
    name: '林晓',
    stylingNote: '青色长衫,袖口绣云纹,腰悬玉佩',
  })) as { character: { stylingNote?: string } }
  expect(restyled.character.stylingNote).toBe('青色长衫,袖口绣云纹,腰悬玉佩')

  const cleared = (await callTool('upsert_character', {
    id: created.character.id,
    name: '林晓',
    stylingNote: '   ',
  })) as { character: { stylingNote?: string } }
  expect(cleared.character.stylingNote).toBeUndefined()

  const got = (await callTool('get_character', { id: created.character.id })) as {
    character: { stylingNote?: string } | null
  }
  expect(got.character?.stylingNote).toBeUndefined()
})
```

- [ ] **Step 2: 运行测试并确认因字段未开放而失败**

Run: `pnpm --filter @dreamloom/server exec vitest run test/agent-tools-entities.test.ts`

Expected: FAIL；新建返回的 `character.stylingNote` 为 `undefined`，而测试期望 `青色长衫,袖口绣云纹`。

- [ ] **Step 3: 扩展输入 schema 与局部更新合并逻辑**

在 `apps/server/src/agent/tools/entities.ts` 的 `characterInputSchema` 中，于 `appearance` 后加入：

```ts
  stylingNote: z.string().optional(),
```

将 `upsert_character.description` 调整为：

```ts
      description:
        '新建或更新人物。新建时不传 id;更新时传 id 与要覆盖的字段。stylingNote 是服化道描述(妆造/服装/配饰/整体造型),不传保留旧值,传空白清空。颜色用预设色名(amber/gold/tangerine/copper/clay/brown/crimson/cherry/rose/pink/magenta/plum/violet/purple/indigo/azure/ocean/cerulean/sky/cyan/teal/emerald/forest/moss/sage/olive/slate/charcoal);省略时自动随机分配一个未占用的颜色。',
```

把构造 `Character` 时只保留旧值的这一行：

```ts
          ...(prior?.stylingNote != null ? { stylingNote: prior.stylingNote } : {}),
```

替换为：

```ts
          ...(input.stylingNote !== undefined
            ? input.stylingNote.trim() === ''
              ? {}
              : { stylingNote: input.stylingNote }
            : prior?.stylingNote != null
              ? { stylingNote: prior.stylingNote }
              : {}),
```

该分支必须位于 `avatarAssetId` 保留逻辑之后、`stylingAssetId` 保留逻辑之前；空白输入进入显式清空分支，不回退到 `prior`。

- [ ] **Step 4: 运行人物工具测试并确认通过**

Run: `pnpm --filter @dreamloom/server exec vitest run test/agent-tools-entities.test.ts`

Expected: PASS；既有创建、更新、颜色、删除、场地、道具和世界观测试均无回归。

---

### Task 2: 定妆照携带服化道，形象图排除服化道

**Files:**
- Modify: `apps/server/src/agent/tools/generation.ts:36-82`
- Test: `apps/server/test/agent-tools-gen.test.ts:89-125`

**Interfaces:**
- Consumes: Task 1 已可持久化的 `Character.stylingNote`；数据库列 `characters.stylingNote`。
- Produces: `generate_character_image` 在 `styling` 下生成 `形象描述:...\n服化道描述:...\n<当次 prompt>`，在 `avatar` 下原样使用当次 prompt。

- [ ] **Step 1: 强化现有生图集成测试**

在 `generate_character_image(avatar)` 测试中，紧跟 `insertCharacter` 后增加服化道资料：

```ts
    await ctx.db
      .update(characters)
      .set({ stylingNote: '不应进入形象图的红色斗篷' })
      .where(eq(characters.id, 'character_gen_1'))
```

在该测试取得 `row` 后增加：

```ts
    const job = (await ctx.db.select().from(imageGenJobs)).find((r) => r.id === out.jobId)
    const request = job?.requestJson as { prompt: string }
    expect(request.prompt).toBe('码头边的少女,晨雾')
```

在 `generate_character_image(styling)` 测试中，将更新人物资料的调用改为：

```ts
    await ctx.db
      .update(characters)
      .set({
        appearance: '清瘦少年,眉眼锋利,短寸黑发',
        stylingNote: '窄袖劲装,皮质护腕,银灰腰封',
      })
      .where(eq(characters.id, 'character_gen_1'))
```

将该测试的提示词断言改为：

```ts
    expect(request.prompt).toBe(
      '形象描述:清瘦少年,眉眼锋利,短寸黑发\n服化道描述:窄袖劲装,皮质护腕,银灰腰封\n三视图定妆照,纯色背景',
    )
```

- [ ] **Step 2: 运行生图工具测试并确认定妆提示词失败**

Run: `pnpm --filter @dreamloom/server exec vitest run test/agent-tools-gen.test.ts`

Expected: FAIL；实际定妆提示词缺少 `服化道描述:窄袖劲装,皮质护腕,银灰腰封`。形象图断言应通过，确认需要改变的是 `styling` 分支而不是 `avatar`。

- [ ] **Step 3: 按 slot 组装提示词并更新工具契约**

将 `generate_character_image.description` 改为：

```ts
      description:
        '为角色生成或重新生成形象图(slot=avatar)或定妆照/三视图(slot=styling)。' +
        '任务完成后服务端自动替换角色的对应图片字段并回收旧图,无需再调用任何回填/更新工具。' +
        'avatar 只使用当次画面提示词,不自动携带服化道;styling 以既有形象图为参考图,自动携带角色已保存的形象描述与服化道描述(image-to-image),需角色已有形象图。',
```

将 `prompt` 输入说明改为：

```ts
        prompt: z.string().min(1).max(4000).describe('画面提示词;styling 可写构图/视角或临时造型补充,已保存的形象与服化道由系统自动携带'),
```

在数据库 `select` 中增加 `stylingNote`：

```ts
            .select({
              id: characters.id,
              avatarAssetId: characters.avatarAssetId,
              appearance: characters.appearance,
              stylingNote: characters.stylingNote,
            })
```

将现有 `appearance` / `prompt` 两行替换为：

```ts
        const appearance = row.appearance?.trim()
        const stylingNote = row.stylingNote?.trim()
        const prompt = isAvatar
          ? input.prompt
          : [
              ...(appearance ? [`形象描述:${appearance}`] : []),
              ...(stylingNote ? [`服化道描述:${stylingNote}`] : []),
              input.prompt,
            ].join('\n')
```

把超长错误改为同时反映两种人物资料：

```ts
          throw new Error(`形象描述 + 服化道描述 + prompt 超过 4000 字上限(当前 ${prompt.length}),请精简 prompt 或角色资料`)
```

同时把上方注释更新为：形象图与服化道文本参考只用于 `styling`，`avatar` 不拼接这些人物资料。

- [ ] **Step 4: 运行生图工具测试并确认通过**

Run: `pnpm --filter @dreamloom/server exec vitest run test/agent-tools-gen.test.ts`

Expected: PASS；定妆照包含外貌与服化道，形象图保持原始 prompt，既有参考图与图片回填断言不变。

---

### Task 3: 更新 Agent 常驻指南并完成回归验证

**Files:**
- Modify: `apps/server/agent-skills/system-operation.md:8,22-23`
- Test: `apps/server/test/agent-prompt.test.ts`（只运行现有加载测试，不新增文档字符串断言）

**Interfaces:**
- Consumes: Task 1 的人物写入规则与 Task 2 的生图规则。
- Produces: Agent 系统提示词明确 `stylingNote` 是持久化人物资料，定妆照自动携带服化道，形象图不携带服化道。

- [ ] **Step 1: 更新系统操作指南**

将人物视图地图一行改为：

```md
- **人物**:角色字典,含 bio、外貌、服化道描述、年龄、性别、职业、形象资产(avatar/styling)与人物关系图谱。
```

将“实体形象图”条目改为：

```md
- **实体形象图**:为角色/场地/道具生成或重新生成图片,必须用 generate_character_image / generate_location_image / generate_prop_image。任务完成后服务端自动替换实体的图片字段并回收旧图——不要、也不需要再用 upsert_character / upsert_location / upsert_prop 手动回填 assetId。角色需已有形象图才能生成定妆照;形象图不携带服化道,定妆照自动携带角色已保存的形象描述与服化道描述,当次 prompt 只补充画面、构图、视角或临时要求。
```

将“人物形象描述”条目改为两个条目：

```md
- **人物形象描述**:生成或更新人物时,`appearance` 以面部容貌和可辨识特征为主,优先描述年龄感、脸型、眉眼鼻唇等五官、肤色、发型与发色,以及伤疤、痣、眼镜等稳定且显著的辨识特征;使用具体、可视化的词句,避免空泛形容。体型只作简要补充,性格、经历、职业和服装造型不要写成形象描述的主体,人物小传仍写入 `bio`。
- **人物服化道描述**:妆造、服装、配饰与整体造型写入 `stylingNote`;创建或更新人物时可一并维护,局部更新只传要改的字段,传空白可清空。该字段是定妆照的默认提示词组成部分,不要只把用户要求长期保留的服化道设定留在当次生图 prompt 中。
```

不为文档文字新增字符串包含断言；字段读写与提示词组装由 Task 1、Task 2 的真实工具集成测试保护。

- [ ] **Step 2: 运行三组相关测试**

Run: `pnpm --filter @dreamloom/server exec vitest run test/agent-tools-entities.test.ts apps/server/test/agent-tools-gen.test.ts apps/server/test/agent-prompt.test.ts`

Expected: PASS，三组测试共同覆盖字段读写、清空、提示词分流和 Agent 指南加载。

- [ ] **Step 3: 运行项目标准验证**

依次运行：

```bash
pnpm test
pnpm lint
pnpm build
```

Expected: 三条命令均退出码 0。若失败，先区分本次改动回归与工作区既有问题；本次改动导致的失败必须修复后重跑，不得将未通过的实现标记为完成。
