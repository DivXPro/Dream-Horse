# Agent 生图模式（智能参考）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 全部生图入口默认改走 Agent 模式：提交前由 headless Agent 按提示词检索相关实体（角色/场地/道具），把实体绑定图作为参考图附加后生图；规划失败自动降级为机械模式。

**Architecture:** 新增 `AgentImagePlanner`（run-once，不落会话）：给 Agent 三个只读实体列表工具 + 一个参数受限的 `submit_image_job` 工具，Agent 只能选实体 id，入口参数（prompt/binding/size 等）由服务端注入。参考合并用纯函数按优先级（入口锚定 > 角色 > 场地 > 道具）去重截断，最终仍走 `ImageGenService.createJob`。

**Tech Stack:** TypeScript ESM、Fastify、drizzle（better-sqlite3 / 可移植子集）、ai SDK v7（`generateText` + `stepCountIs` + `ai/test` 的 `MockLanguageModelV4`）、vitest。

**Spec:** `docs/superpowers/specs/2026-10-28-agent-image-gen-design.md`

## Global Constraints

- 包管理器 pnpm@10；测试运行 `npx vitest run <file>`（在对应 app 目录下）。
- Server 侧 import 一律带 `.js` 后缀（ESM）；db 查询用 drizzle 可移植子集，不新增裸 SQL、不用 `.run()`。
- 所有实体查询必须带 `workspaceId` 条件；写操作不直写库（planner 的最终写走 `ImageGenService.createJob`）。
- 代码注释用简体中文、风格与所在文件一致；提交信息用简体中文 conventional commits（参照仓库历史）。
- 单机/SaaS 无分支：LLM provider 复用 `app.agentLlm`（env 配置），不新增环境判断。

---

### Task 1: 参考合并纯函数 `mergeAgentReferences`

**Files:**
- Create: `apps/server/src/imagegen/agent-references.ts`
- Test: `apps/server/test/imagegen-agent-references.test.ts`

**Interfaces:**
- Consumes: 无（纯函数）。
- Produces:
  ```ts
  export type CollectedReference = { assetId: string; label: string }
  export function mergeAgentReferences(args: {
    anchorAssetIds: string[]   // 入口锚定参考(机械模式 body 原有的 referenceAssetIds)
    anchorLabels: string[]     // 与 anchorAssetIds 同序的标签(brief.references,可能为空数组)
    collected: CollectedReference[]  // Agent 选中实体展开出的候选参考
    maxReferences: number      // provider 能力上限
  }): { referenceAssetIds: string[]; referenceLabels: string[] }
  ```
  语义：按 anchor → collected 顺序合并，按 assetId 去重（先出现者胜出），两数组同步截断到 `maxReferences`。`anchorLabels` 短于 `anchorAssetIds` 时缺的标签补空字符串 `''`（不外推、不编造）。

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, test } from 'vitest'
import { mergeAgentReferences } from '../src/imagegen/agent-references.js'

describe('mergeAgentReferences', () => {
  test('锚定参考优先,collected 去重追加', () => {
    const out = mergeAgentReferences({
      anchorAssetIds: ['a1'],
      anchorLabels: ['角色「阿黎」形象图'],
      collected: [
        { assetId: 'a1', label: '重复,应被去重' },
        { assetId: 'p1', label: '道具「青铜罗经」设定图' },
      ],
      maxReferences: 4,
    })
    expect(out.referenceAssetIds).toEqual(['a1', 'p1'])
    expect(out.referenceLabels).toEqual(['角色「阿黎」形象图', '道具「青铜罗经」设定图'])
  })

  test('按 maxReferences 同步截断,尾部先丢', () => {
    const out = mergeAgentReferences({
      anchorAssetIds: ['a1', 'a2'],
      anchorLabels: ['锚1', '锚2'],
      collected: [
        { assetId: 'c1', label: '角色图' },
        { assetId: 'l1', label: '场地图' },
        { assetId: 'p1', label: '道具图' },
      ],
      maxReferences: 3,
    })
    expect(out.referenceAssetIds).toEqual(['a1', 'a2', 'c1'])
    expect(out.referenceLabels).toEqual(['锚1', '锚2', '角色图'])
  })

  test('anchorLabels 缺失时补空字符串,保持同序', () => {
    const out = mergeAgentReferences({
      anchorAssetIds: ['a1', 'a2'],
      anchorLabels: ['锚1'],
      collected: [],
      maxReferences: 4,
    })
    expect(out.referenceLabels).toEqual(['锚1', ''])
  })

  test('空输入返回空数组', () => {
    expect(
      mergeAgentReferences({ anchorAssetIds: [], anchorLabels: [], collected: [], maxReferences: 4 }),
    ).toEqual({ referenceAssetIds: [], referenceLabels: [] })
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd apps/server && npx vitest run test/imagegen-agent-references.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

```ts
/**
 * Agent 生图参考合并:锚定参考(机械模式 body 原有)优先,Agent 检索结果为
 * 增量补充;按 assetId 去重(先出现者胜出),id 与标签同步截断保持同序——
 * 与 generate_storyboard_image 的 push() 截断约定一致。
 */
export type CollectedReference = { assetId: string; label: string }

export function mergeAgentReferences(args: {
  anchorAssetIds: string[]
  anchorLabels: string[]
  collected: CollectedReference[]
  maxReferences: number
}): { referenceAssetIds: string[]; referenceLabels: string[] } {
  const seen = new Set<string>()
  const referenceAssetIds: string[] = []
  const referenceLabels: string[] = []
  const push = (assetId: string, label: string) => {
    if (seen.has(assetId) || referenceAssetIds.length >= args.maxReferences) return
    seen.add(assetId)
    referenceAssetIds.push(assetId)
    referenceLabels.push(label)
  }
  args.anchorAssetIds.forEach((id, index) => push(id, args.anchorLabels[index] ?? ''))
  for (const ref of args.collected) push(ref.assetId, ref.label)
  return { referenceAssetIds, referenceLabels }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `cd apps/server && npx vitest run test/imagegen-agent-references.test.ts`
Expected: PASS（4 个测试）

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/imagegen/agent-references.ts apps/server/test/imagegen-agent-references.test.ts
git commit -m "feat(server): 生图参考合并纯函数(锚定优先/去重/同序截断)"
```

---

### Task 2: `ImageBrief` 增加 `note` 字段

Agent 的规划说明与降级原因需要一个落点；`brief.references` 每一项都会被
`composeImageBrief` 编号成「参考图N」，塞说明文字会被误标为参考图，所以扩展一个独立的 `note` 字段。

**Files:**
- Modify: `apps/server/src/imagegen/service.ts`（`ImageBrief` 类型、`BRIEF_NOTE_MAX`、`briefString` 解析、`composeImageBrief`）
- Modify: `apps/web/src/imagegen/api.ts`（`ImageBrief` 类型）
- Test: `apps/server/test/imagegen-brief-note.test.ts`

**Interfaces:**
- Consumes: 无。
- Produces:
  - `ImageBrief` 增加可选字段 `note?: string`（≤200 字）。
  - `composeImageBrief` 输出在「镜头N」行之后、「内容:」之前插入一行 `规划说明:${note}`（有 note 时）。

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, test } from 'vitest'
import { composeImageBrief } from '../src/imagegen/service.js'

describe('composeImageBrief note', () => {
  test('note 追加在镜头行之后、内容行之前', () => {
    const prompt = composeImageBrief(
      { characters: ['阿黎'], shots: ['全景,码头'], note: '选中了道具「青铜罗经」' },
      '黄昏的码头',
    )
    expect(prompt).toBe(
      ['角色:阿黎', '镜头1:全景,码头', '规划说明:选中了道具「青铜罗经」', '内容:黄昏的码头'].join('\n'),
    )
  })

  test('无 note 时输出与现状一致', () => {
    const prompt = composeImageBrief({ characters: ['阿黎'] }, '黄昏的码头')
    expect(prompt).toBe(['角色:阿黎', '内容:黄昏的码头'].join('\n'))
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd apps/server && npx vitest run test/imagegen-brief-note.test.ts`
Expected: FAIL（`note` 未生效——第一例期望含「规划说明:」行）

- [ ] **Step 3: 实现**

`apps/server/src/imagegen/service.ts`：

```ts
export type ImageBrief = {
  artStyle?: string
  location?: string
  characters?: string[]
  shots?: string[]
  references?: string[]
  /** Agent 规划说明 / 降级原因(≤200 字);不参与「参考图N」编号。 */
  note?: string
}
```

```ts
const BRIEF_REFERENCES_MAX = 16
const BRIEF_NOTE_MAX = 200
```

`parseImageBrief` 内（紧跟 references 解析之后）：

```ts
  const note = briefString(b['note'], 'note', BRIEF_NOTE_MAX)
  return {
    ...(artStyle !== undefined ? { artStyle } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(characters !== undefined ? { characters } : {}),
    ...(shots !== undefined ? { shots } : {}),
    ...(references !== undefined ? { references } : {}),
    ...(note !== undefined ? { note } : {}),
  }
```

`composeImageBrief` 内（`brief.shots?.forEach` 之后、`内容:` 之前）：

```ts
  if (brief.note) lines.push(`规划说明:${brief.note}`)
```

`apps/web/src/imagegen/api.ts` 的 `ImageBrief` 同步加 `note?: string`（注释同上，简体）。

- [ ] **Step 4: 运行确认通过**

Run: `cd apps/server && npx vitest run test/imagegen-brief-note.test.ts`
Expected: PASS（2 个测试）

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/imagegen/service.ts apps/server/test/imagegen-brief-note.test.ts apps/web/src/imagegen/api.ts
git commit -m "feat(server): ImageBrief 增加 note 字段(规划说明/降级审计落点)"
```

---

### Task 3: `AgentImagePlanner` 核心

**Files:**
- Create: `apps/server/src/imagegen/agent-planner.ts`
- Test: `apps/server/test/agent-image-planner.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `mergeAgentReferences`/`CollectedReference`；Task 2 的 `ImageBrief.note`；既有 `ImageGenService`（`createJob(workspaceId, body: unknown): Promise<JobDto>`）、`ImageGenEnvConfig`、`AgentLlmEnvConfig`（`agent/llm/types.js`：`providers: Map<string, AgentLlmProvider>`，`AgentLlmProvider.model(modelId?): LanguageModel`）、`EventBus`、`ObjectStorage`、`Db`。
- Produces:
  ```ts
  export class AgentImagePlanner {
    constructor(deps: {
      db: Db
      storage: ObjectStorage
      imageGen: ImageGenEnvConfig
      llm: AgentLlmEnvConfig
      events?: EventBus
      /** 规划超时毫秒数,默认 60000(测试可注入小值)。 */
      planTimeoutMs?: number
    })
    /** 与机械模式同一返回形状;规划失败/超时一律降级为直接提交。 */
    createAgentJob(workspaceId: string, body: unknown): Promise<JobDto>
  }
  ```

实现要点（写代码前必读）：

- **body 预校验**（与 `ImageGenService.createJob` 同款错误码）：`prompt` 为 1..4000 字符串、`targetAssetType` 通过 `isAssetType`，否则抛 `ImageGenError('INVALID_REQUEST', ...)`。
- **短路降级**（不进 LLM，直接 `imageService.createJob(workspaceId, withNote(body, reason))`）：
  1. 解析 provider（`body.provider ?? imageGen.defaultProvider`，查 `imageGen.providers`，逻辑参照 service 的 `providerFor`）失败 → 交给 service 抛错（直接透传 body，不加 note）。
  2. provider 不支持 `image_to_image` 或 `maxReferences === 0` → 短路，note=`(规划跳过:provider ${provider.id} 不支持参考图)`。
  3. `llm.defaultProvider` 未配置 → 短路，note=`(规划降级:未配置 Agent LLM)`。
- **工具集**（全部闭包 workspaceId）：
  - `list_characters` / `list_locations` / `list_props`：直接 drizzle 查本 workspace（只读，参照 `agent/tools/assets.ts` 的写法），返回 `{ id, name }` 数组（locations/props 附带 `description`，characters 附带 `appearance`——帮助模型按语义匹配，如「祖传的刀」对得上 description）。
  - `submit_image_job`：
    ```
    input = { characterIds?: string[], locationIds?: string[], propIds?: string[], note?: string(≤200) }
    ```
    行为：按 id 查库校验（不存在则 `throw new Error('character not found: ${id}')`，AI SDK 会把工具错误回喂模型自我纠正）；展开候选参考（角色→形象图+定妆照，场地→堪景图，道具→设定图，标签格式与 `generate_storyboard_image` 一致：`角色「名」形象图` 等）；调 `mergeAgentReferences`（anchors = body 原有 `referenceAssetIds` 与 `brief.references`，max = provider.maxReferences）；以合并结果调 `imageService.createJob`（`mode` = 合并后非空 ? `'image_to_image'` : `body.mode ?? 'text_to_image'`；`brief` = 原 brief 字段保留 + `references` 覆盖为合并标签（非空时）+ `note` 覆盖为 input.note）；把返回的 JobDto 存进闭包变量，execute 返回 `{ jobId, status }`。重复调用第二次起直接 `throw new Error('submit_image_job 只能调用一次')`。
- **LLM 循环**：
  ```ts
  const result = await generateText({
    model: llmProvider.model(),
    system: PLANNER_SYSTEM,
    prompt: `要生成的画面提示词:\n${prompt}`,
    tools: { list_characters, list_locations, list_props, submit_image_job },
    stopWhen: stepCountIs(4),
    maxRetries: 1,
    abortSignal: AbortSignal.timeout(this.planTimeoutMs),
  })
  ```
  结束后从 `result.steps.flatMap((s) => s.toolCalls)` 找 `toolName === 'submit_image_job'`：找到 → 返回闭包里的 JobDto；未找到 → 降级 note=`(规划降级:Agent 未提交生图请求)`。`generateText` 抛错（含超时 AbortError）→ catch 降级 note=`(规划降级:规划失败 ${err.message})`，`console.error` 记录。
- `PLANNER_SYSTEM`：
  ```
  你是生图参考图规划器。用户要生成一张图,提示词由用户给定,你的唯一任务是判断提示词中提到了哪些已登记的角色、场地、道具,然后调用 submit_image_job 提交生图。
  规则:
  - 先调用 list_characters / list_locations / list_props 查看已登记的实体(可只查你判断相关的类别)。
  - 只选提示词中明确出现、或指代能唯一对应的实体;没有把握就不选,宁缺毋滥。
  - 提示词提到的实体不存在时,不要编造,直接不选。
  - 不要改写用户提示词,不要调用 submit_image_job 之外的任何写操作;一次任务只调用一次 submit_image_job。
  - submit 后用一句话说明选了哪些实体、为什么。
  ```

- [ ] **Step 1: 写失败测试**

`apps/server/test/agent-image-planner.test.ts` 骨架（fixtures 参照 `test/agent-tools-gen.test.ts`）：

```ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import type { LanguageModelV4GenerateResult } from '@ai-sdk/provider'
import { createDb } from '../src/db/index.js'
import { characters, imageGenJobs, locations, props } from '../src/db/schema.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { AgentImagePlanner } from '../src/imagegen/agent-planner.js'
import type { AgentLlmProvider } from '../src/agent/llm/types.js'
import type { ImageGenProvider } from '../src/imagegen/types.js'

const WS = 'workspace_agent_img'
const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

const USAGE: LanguageModelV4GenerateResult['usage'] = {
  inputTokens: { total: 0, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 0, text: undefined, reasoning: undefined },
}

function toolCallStep(input: Record<string, unknown>): LanguageModelV4GenerateResult {
  return {
    content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'submit_image_job', input }],
    finishReason: { unified: 'tool-calls', raw: undefined },
    usage: USAGE,
    warnings: [],
  }
}
const textStep = (text: string): LanguageModelV4GenerateResult => ({
  content: [{ type: 'text', text }],
  finishReason: { unified: 'stop', raw: undefined },
  usage: USAGE,
  warnings: [],
})

function fakeImageGen(maxReferences = 4): {
  providers: Map<string, ImageGenProvider>
  defaultProvider: string
} {
  return {
    providers: new Map([
      [
        'fake',
        {
          id: 'fake',
          capabilities: {
            modes: ['text_to_image', 'image_to_image'],
            sizeHandling: 'arbitrary',
            maxReferences,
            supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
            execution: 'sync',
          },
          async generate() {
            return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
          },
        } satisfies ImageGenProvider,
      ],
    ]),
    defaultProvider: 'fake',
  }
}

function fakeLlm(steps: LanguageModelV4GenerateResult[]): AgentLlmProvider {
  const model = new MockLanguageModelV4({ doGenerate: steps })
  return {
    id: 'mock',
    capabilities: { models: ['mock'], toolCalling: true },
    model: () => model,
  }
}

let tmp: string
let db: ReturnType<typeof createDb>

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-agent-img-'))
  db = createDb(join(tmp, 'app.db'), migrationsFolder)
})

afterAll(() => rmSync(tmp, { recursive: true, force: true }))

/** 造一个实体并把一张资产绑到它的图片字段。 */
async function seedEntityImage(
  kind: 'character' | 'location' | 'prop',
  id: string,
  name: string,
  field: 'avatarAssetId' | 'stylingAssetId' | 'imageAssetId',
) {
  const base = { id, workspaceId: WS, name, createdAt: 1, updatedAt: 1 }
  if (kind === 'character') {
    await db.insert(characters).values({ ...base, color: 'slate' })
  } else if (kind === 'location') {
    await db.insert(locations).values(base)
  } else {
    await db.insert(props).values(base)
  }
  const { assetId } = await storeAsset(
    { db, storage: createLocalObjectStorage(join(tmp, 'assets')) },
    { workspaceId: WS, type: 'reference_image', buffer: TINY_PNG, mimeType: 'image/png' },
  )
  if (kind === 'character') await db.update(characters).set({ [field]: assetId }).where(eq(characters.id, id))
  else if (kind === 'location') await db.update(locations).set({ [field]: assetId }).where(eq(locations.id, id))
  else await db.update(props).set({ [field]: assetId }).where(eq(props.id, id))
  return assetId
}
```

注意两点（实现时按实际类型修正）：

1. `storeAsset` 的 `type` 需为合法 `AssetType`；若 `reference_image` 不存在，改用既有类型（如 `character_avatar` 以外的合适值，可先 `grep "ASSET_TYPES" apps/server/src/storage/assets.ts` 确认）。
2. `MockLanguageModelV4` 的 `doGenerate` 数组按调用顺序返回；工具报错回喂后的第二次 `doGenerate` 取数组下一项。若 `MockLanguageModelV4` 对数组耗尽后的行为是复用最后一项，测试里注意步骤数。

测试用例：

```ts
test('Agent 选中实体:参考图含角色/场地/道具绑定图,mode=image_to_image,brief 标签同序', async () => {
  const charAsset = await seedEntityImage('character', 'character_p1', '阿黎', 'avatarAssetId')
  const locAsset = await seedEntityImage('location', 'location_p1', '旧货码头', 'imageAssetId')
  const propAsset = await seedEntityImage('prop', 'prop_p1', '青铜罗经', 'imageAssetId')
  const plan = new AgentImagePlanner({
    db, storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([[
        'mock',
        fakeLlm([
          toolCallStep({ characterIds: ['character_p1'], locationIds: ['location_p1'], propIds: ['prop_p1'], note: '提示词提到了三者' }),
          textStep('已提交'),
        ]),
      ]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '黄昏,阿黎站在旧货码头,掏出青铜罗经',
    targetAssetType: 'storyboard_shot',
    size: { width: 1920, height: 1080 },
  })
  expect(job.status).toBe('succeeded')
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  const req = row!.requestJson as {
    mode: string
    referenceAssetIds: string[]
    brief?: { references?: string[]; note?: string }
  }
  expect(req.mode).toBe('image_to_image')
  expect(req.referenceAssetIds).toEqual([charAsset, locAsset, propAsset])
  expect(req.brief?.references).toEqual(['角色「阿黎」形象图', '场地「旧货码头」堪景图', '道具「青铜罗经」设定图'])
  expect(req.brief?.note).toBe('提示词提到了三者')
})

test('Agent 空选择:退化为 text_to_image', async () => {
  const plan = new AgentImagePlanner({
    db, storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: fakeImageGen(),
    llm: { providers: new Map([['mock', fakeLlm([toolCallStep({}), textStep('无相关实体')])]]), defaultProvider: 'mock' },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '一杯咖啡的静物照', targetAssetType: 'prop_image' })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { mode: string }).mode).toBe('text_to_image')
})

test('LLM 抛错:降级机械模式并写入 note', async () => {
  const failing = new MockLanguageModelV4({
    doGenerate: async () => {
      throw new Error('provider exploded')
    },
  })
  const plan = new AgentImagePlanner({
    db, storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => failing }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image' })
  expect(job.status).toBe('succeeded')
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  const req = row!.requestJson as { brief?: { note?: string } }
  expect(req.brief?.note).toContain('规划降级')
})

test('LLM 超时:降级机械模式', async () => {
  const hanging = new MockLanguageModelV4({
    doGenerate: () => new Promise<LanguageModelV4GenerateResult>(() => {}),
  })
  const plan = new AgentImagePlanner({
    db, storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => hanging }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 100,
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image' })
  expect(job.status).toBe('succeeded')
})

test('Agent 未调用 submit_image_job:降级并记录 note', async () => {
  const plan = new AgentImagePlanner({
    db, storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: fakeImageGen(),
    llm: { providers: new Map([['mock', fakeLlm([textStep('我不知道该怎么办')])]]), defaultProvider: 'mock' },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image' })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { brief?: { note?: string } }).brief?.note).toContain('未提交生图请求')
})

test('provider 不支持参考图:跳过 LLM 直接提交,body 原有 referenceAssetIds 不动', async () => {
  const noRefImageGen = {
    providers: new Map<string, ImageGenProvider>([
      ['fake', {
        id: 'fake',
        capabilities: {
          modes: ['text_to_image'],
          sizeHandling: 'arbitrary',
          maxReferences: 0,
          supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
          execution: 'sync',
        },
        async generate() {
          return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
        },
      }],
    ]),
    defaultProvider: 'fake',
  }
  let generateCalls = 0
  const counting = new MockLanguageModelV4({
    doGenerate: async () => {
      generateCalls += 1
      return textStep('不该被调用')
    },
  })
  const plan = new AgentImagePlanner({
    db, storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: noRefImageGen,
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => counting }]]),
      defaultProvider: 'mock',
    },
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image', referenceAssetIds: ['asset_anchor'] })
  expect(job.status).toBe('succeeded')
  expect(generateCalls).toBe(0)
})

test('未配置 LLM:降级并记录 note', async () => {
  const plan = new AgentImagePlanner({
    db, storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: fakeImageGen(),
    llm: { providers: new Map() },
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image' })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { brief?: { note?: string } }).brief?.note).toContain('未配置 Agent LLM')
})

test('无效实体 id:工具报错回喂,Agent 修正后成功', async () => {
  const propAsset = await seedEntityImage('prop', 'prop_p2', '黄铜怀表', 'imageAssetId')
  const plan = new AgentImagePlanner({
    db, storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([[
        'mock',
        fakeLlm([
          toolCallStep({ propIds: ['prop_missing'] }),
          toolCallStep({ propIds: ['prop_p2'] }),
          textStep('已修正'),
        ]),
      ]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '黄铜怀表特写', targetAssetType: 'prop_image' })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { referenceAssetIds: string[] }).referenceAssetIds).toEqual([propAsset])
})

test('入口锚定与 Agent 选择合并去重,超上限按优先级截断', async () => {
  const charA = await seedEntityImage('character', 'character_p3', '老周', 'avatarAssetId')
  await seedEntityImage('character', 'character_p4', '阿May', 'avatarAssetId')
  const plan = new AgentImagePlanner({
    db, storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: fakeImageGen(1), // maxReferences=1:只留锚定
    llm: {
      providers: new Map([[
        'mock',
        fakeLlm([toolCallStep({ characterIds: ['character_p3', 'character_p4'] }), textStep('ok')]),
      ]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '定妆照,加入一点码头气质',
    targetAssetType: 'character_styling',
    mode: 'image_to_image',
    referenceAssetIds: [charA],
    brief: { references: ['角色「老周」形象图'] },
    binding: { entity: 'character', entityId: 'character_p3', field: 'stylingAssetId' },
  })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  const req = row!.requestJson as { referenceAssetIds: string[]; brief?: { references?: string[] } }
  expect(req.referenceAssetIds).toEqual([charA])
  expect(req.brief?.references).toEqual(['角色「老周」形象图'])
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd apps/server && npx vitest run test/agent-image-planner.test.ts`
Expected: FAIL（`agent-planner` 模块不存在）

- [ ] **Step 3: 实现 `apps/server/src/imagegen/agent-planner.ts`**

```ts
import { generateText, stepCountIs, tool } from 'ai'
import type { Tool } from 'ai'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { AgentLlmEnvConfig } from '../agent/llm/types.js'
import type { Db } from '../db/index.js'
import { characters, locations, props } from '../db/schema.js'
import type { EventBus } from '../realtime/event-bus.js'
import { isAssetType } from '../storage/assets.js'
import type { ObjectStorage } from '../storage/types.js'
import { ImageGenError } from './errors.js'
import type { ImageGenEnvConfig } from './index.js'
import { ImageGenService } from './service.js'
import type { JobDto } from './service.js'
import { mergeAgentReferences } from './agent-references.js'
import type { CollectedReference } from './agent-references.js'

const PLANNER_SYSTEM = [
  '你是生图参考图规划器。用户要生成一张图,提示词由用户给定,你的唯一任务是判断提示词中提到了哪些已登记的角色、场地、道具,然后调用 submit_image_job 提交生图。',
  '规则:',
  '- 先调用 list_characters / list_locations / list_props 查看已登记的实体(可只查你判断相关的类别)。',
  '- 只选提示词中明确出现、或指代能唯一对应的实体;没有把握就不选,宁缺毋滥。',
  '- 提示词提到的实体不存在时,不要编造,直接不选。',
  '- 不要改写用户提示词,不要调用 submit_image_job 之外的任何写操作;一次任务只调用一次 submit_image_job。',
  '- submit 后用一句话说明选了哪些实体、为什么。',
].join('\n')

export class AgentImagePlanner {
  private imageService: ImageGenService
  private planTimeoutMs: number

  constructor(
    private deps: {
      db: Db
      storage: ObjectStorage
      imageGen: ImageGenEnvConfig
      llm: AgentLlmEnvConfig
      events?: EventBus
      planTimeoutMs?: number
    },
  ) {
    this.imageService = new ImageGenService({
      db: deps.db,
      storage: deps.storage,
      config: deps.imageGen,
      ...(deps.events ? { events: deps.events } : {}),
    })
    this.planTimeoutMs = deps.planTimeoutMs ?? 60_000
  }

  /** 规划失败/超时的统一出口:带审计 note 走机械模式,能出图先出图。 */
  private async directCreate(workspaceId: string, body: Record<string, unknown>, note?: string) {
    const withNote = note ? { ...body, brief: { ...((body['brief'] as object | undefined) ?? {}), note } } : body
    return this.imageService.createJob(workspaceId, withNote)
  }

  private resolveImageProvider(body: Record<string, unknown>) {
    const id = typeof body['provider'] === 'string' ? (body['provider'] as string) : this.deps.imageGen.defaultProvider
    return id ? (this.deps.imageGen.providers.get(id) ?? null) : null
  }

  async createAgentJob(workspaceId: string, body: unknown): Promise<JobDto> {
    const b = body as Record<string, unknown>
    if (typeof b !== 'object' || b === null) {
      throw new ImageGenError('INVALID_REQUEST', 'job body must be an object')
    }
    if (typeof b['prompt'] !== 'string' || b['prompt'].length < 1 || b['prompt'].length > 4000) {
      throw new ImageGenError('INVALID_REQUEST', 'prompt is required (1..4000 chars)')
    }
    if (!isAssetType(b['targetAssetType'])) {
      throw new ImageGenError('INVALID_REQUEST', 'targetAssetType must be a valid asset type')
    }

    const provider = this.resolveImageProvider(b)
    // provider 解析失败交给 service 抛同款错误(可能是未配置,应暴露而非降级)。
    if (provider && (!provider.capabilities.modes.includes('image_to_image') || provider.capabilities.maxReferences === 0)) {
      return this.directCreate(workspaceId, b, `(规划跳过:provider ${provider.id} 不支持参考图)`)
    }
    const llmProviderId = this.deps.llm.defaultProvider
    const llmProvider = llmProviderId ? this.deps.llm.providers.get(llmProviderId) : undefined
    if (!llmProvider) {
      return this.directCreate(workspaceId, b, '(规划降级:未配置 Agent LLM)')
    }

    const anchorAssetIds = Array.isArray(b['referenceAssetIds']) ? (b['referenceAssetIds'] as string[]) : []
    const anchorLabels = (b['brief'] as { references?: string[] } | undefined)?.references ?? []
    const maxReferences = provider?.capabilities.maxReferences ?? Number.POSITIVE_INFINITY
    const db = this.deps.db
    let submitted: JobDto | null = null

    const submitTool = tool({
      description:
        '提交生图任务。入参是提示词中相关实体的 id;prompt/尺寸/回填绑定等由系统按原请求注入,不要关心。' +
        '未登记的实体不要编造。一次任务只能调用一次本工具。',
      inputSchema: z.object({
        characterIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        locationIds: z.array(z.string().min(1).max(100)).max(4).optional(),
        propIds: z.array(z.string().min(1).max(100)).max(8).optional(),
        note: z.string().max(200).optional().describe('你对本次选择的简要说明(≤200字)'),
      }),
      execute: async (input) => {
        if (submitted) throw new Error('submit_image_job 只能调用一次')
        const collected: CollectedReference[] = []
        for (const id of input.characterIds ?? []) {
          const row = (
            await db
              .select()
              .from(characters)
              .where(and(eq(characters.id, id), eq(characters.workspaceId, workspaceId)))
          )[0]
          if (!row) throw new Error(`character not found: ${id}(先用 list_characters 确认 id)`)
          if (row.avatarAssetId) collected.push({ assetId: row.avatarAssetId, label: `角色「${row.name}」形象图` })
          if (row.stylingAssetId) collected.push({ assetId: row.stylingAssetId, label: `角色「${row.name}」定妆照` })
        }
        for (const id of input.locationIds ?? []) {
          const row = (
            await db.select().from(locations).where(and(eq(locations.id, id), eq(locations.workspaceId, workspaceId)))
          )[0]
          if (!row) throw new Error(`location not found: ${id}(先用 list_locations 确认 id)`)
          if (row.imageAssetId) collected.push({ assetId: row.imageAssetId, label: `场地「${row.name}」堪景图` })
        }
        for (const id of input.propIds ?? []) {
          const row = (await db.select().from(props).where(and(eq(props.id, id), eq(props.workspaceId, workspaceId))))[0]
          if (!row) throw new Error(`prop not found: ${id}(先用 list_props 确认 id)`)
          if (row.imageAssetId) collected.push({ assetId: row.imageAssetId, label: `道具「${row.name}」设定图` })
        }
        const merged = mergeAgentReferences({ anchorAssetIds, anchorLabels, collected, maxReferences })
        const priorBrief = (b['brief'] as Record<string, unknown> | undefined) ?? {}
        submitted = await this.imageService.createJob(workspaceId, {
          ...b,
          referenceAssetIds: merged.referenceAssetIds,
          mode: merged.referenceAssetIds.length > 0 ? 'image_to_image' : ((b['mode'] as string | undefined) ?? 'text_to_image'),
          brief: {
            ...priorBrief,
            ...(merged.referenceLabels.length > 0 ? { references: merged.referenceLabels } : {}),
            ...(input.note ? { note: input.note } : {}),
          },
        })
        return { jobId: submitted.id, status: submitted.status }
      },
    })

    const readTools: Record<string, Tool> = {
      list_characters: tool({
        description: '列出工作区已登记的角色(返回 id、名字、形象描述)',
        inputSchema: z.object({}),
        execute: async () => ({
          characters: (
            await db
              .select({ id: characters.id, name: characters.name, appearance: characters.appearance })
              .from(characters)
              .where(eq(characters.workspaceId, workspaceId))
          ).map((c) => ({ ...c, appearance: c.appearance ?? undefined })),
        }),
      }),
      list_locations: tool({
        description: '列出工作区已登记的场地(返回 id、名字、描述)',
        inputSchema: z.object({}),
        execute: async () => ({
          locations: (
            await db
              .select({ id: locations.id, name: locations.name, description: locations.description })
              .from(locations)
              .where(eq(locations.workspaceId, workspaceId))
          ).map((l) => ({ ...l, description: l.description ?? undefined })),
        }),
      }),
      list_props: tool({
        description: '列出工作区已登记的道具(返回 id、名字、描述)',
        inputSchema: z.object({}),
        execute: async () => ({
          props: (
            await db
              .select({ id: props.id, name: props.name, description: props.description })
              .from(props)
              .where(eq(props.workspaceId, workspaceId))
          ).map((p) => ({ ...p, description: p.description ?? undefined })),
        }),
      }),
    }

    try {
      const result = await generateText({
        model: llmProvider.model(),
        system: PLANNER_SYSTEM,
        prompt: `要生成的画面提示词:\n${b['prompt'] as string}`,
        tools: { ...readTools, submit_image_job: submitTool },
        stopWhen: stepCountIs(4),
        maxRetries: 1,
        abortSignal: AbortSignal.timeout(this.planTimeoutMs),
      })
      const call = result.steps.flatMap((s) => s.toolCalls).find((tc) => tc.toolName === 'submit_image_job')
      if (!call || !submitted) {
        return this.directCreate(workspaceId, b, '(规划降级:Agent 未提交生图请求)')
      }
      return submitted
    } catch (err) {
      console.error('[imagegen] agent planning failed, falling back to direct submit:', err)
      return this.directCreate(workspaceId, b, `(规划降级:规划失败 ${err instanceof Error ? err.message : String(err)})`)
    }
  }
}
```

- [ ] **Step 4: 运行确认通过**

Run: `cd apps/server && npx vitest run test/agent-image-planner.test.ts`
Expected: PASS（9 个测试）。若 `MockLanguageModelV4` 的类型签名与计划有出入（如 `doGenerate` 单对象而非数组），按 `node_modules/.pnpm/ai@*/node_modules/ai/dist/test/index.d.ts` 的实际定义微调测试，**不改被测代码来迁就 mock**。

- [ ] **Step 5: Typecheck**

Run: `cd apps/server && pnpm run lint`
Expected: 无类型错误

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/imagegen/agent-planner.ts apps/server/test/agent-image-planner.test.ts
git commit -m "feat(server): AgentImagePlanner——生图参考图智能规划与自动降级"
```

---

### Task 4: `POST /image-gen/agent-jobs` 路由

**Files:**
- Modify: `apps/server/src/routes/imagegen.ts`
- Test: `apps/server/test/imagegen-routes.test.ts`（追加 describe）

**Interfaces:**
- Consumes: Task 3 的 `AgentImagePlanner`（`new AgentImagePlanner({ db, storage, imageGen, llm, events })`）。
- Produces: `POST /api/workspaces/:workspaceId/image-gen/agent-jobs`，请求体与 `POST /jobs` 相同，响应 `{ job }` 同形状；错误包与机械模式一致（复用 `errorEnvelope`）。

- [ ] **Step 1: 写失败测试**

在 `apps/server/test/imagegen-routes.test.ts` 追加（fixtures 复用该文件已有的 `fakeSyncProvider`、`registerTestWorkspaces`、`buildServer` 模式；文件顶部按需 import `MockLanguageModelV4`）：

```ts
describe('POST /image-gen/agent-jobs', () => {
  test('LLM 空选择时按 text_to_image 建 job', async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'submit_image_job', input: {} }],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage: USAGE,
          warnings: [],
        },
        { content: [{ type: 'text', text: 'ok' }], finishReason: { unified: 'stop', raw: undefined }, usage: USAGE, warnings: [] },
      ],
    })
    const app = await buildServer({
      dbPath: join(tmp, 'route-agent.db'),
      storage: createLocalObjectStorage(join(tmp, 'route-agent-assets')),
      imageGen: { providers: new Map([['fake', fakeSyncProvider()]]), defaultProvider: 'fake' },
      agentLlm: {
        providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
        defaultProvider: 'mock',
      },
    })
    await registerTestWorkspaces(app, ['w-agent'])
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w-agent/image-gen/agent-jobs',
      payload: { prompt: '一杯咖啡', targetAssetType: 'prop_image' },
    })
    expect(res.statusCode).toBe(200)
    const job = res.json().job
    expect(job.status).toBe('succeeded')
    expect(job.request.mode).toBe('text_to_image')
  })

  test('缺 prompt 返回 400 INVALID_BODY', async () => {
    const app = await buildServer({
      dbPath: join(tmp, 'route-agent2.db'),
      storage: createLocalObjectStorage(join(tmp, 'route-agent2-assets')),
      imageGen: { providers: new Map([['fake', fakeSyncProvider()]]), defaultProvider: 'fake' },
      agentLlm: { providers: new Map() },
    })
    await registerTestWorkspaces(app, ['w-agent2'])
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w-agent2/image-gen/agent-jobs',
      payload: { targetAssetType: 'prop_image' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  })
})
```

注意：`buildServer` 的 opts 形状、db 初始化方式以该文件现有用例为准（先读文件头部再写）；`USAGE` 常量从 Task 3 测试复制。

- [ ] **Step 2: 运行确认失败**

Run: `cd apps/server && npx vitest run test/imagegen-routes.test.ts`
Expected: FAIL（404——路由不存在）

- [ ] **Step 3: 实现路由**

`apps/server/src/routes/imagegen.ts`：

```ts
import { AgentImagePlanner } from '../imagegen/agent-planner.js'

export function imageGenRoutes(app: FastifyInstance) {
  const service = new ImageGenService({ db: app.db, storage: app.storage, config: app.imageGen, events: app.events })
  const planner = new AgentImagePlanner({
    db: app.db,
    storage: app.storage,
    imageGen: app.imageGen,
    llm: app.agentLlm,
    events: app.events,
  })

  // ……既有路由不动……

  // POST /api/workspaces/:workspaceId/image-gen/agent-jobs
  // Agent 模式:规划参考图后提交;规划失败自动降级为机械模式,故失败面与 /jobs 相同。
  app.post('/api/workspaces/:workspaceId/image-gen/agent-jobs', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    try {
      const job = await planner.createAgentJob(workspaceId, request.body)
      return { job }
    } catch (err) {
      if (isImageGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })
}
```

- [ ] **Step 4: 运行确认通过**

Run: `cd apps/server && npx vitest run test/imagegen-routes.test.ts`
Expected: 全文件 PASS（新旧用例）

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/routes/imagegen.ts apps/server/test/imagegen-routes.test.ts
git commit -m "feat(server): image-gen/agent-jobs 路由——Agent 生图模式入口"
```

---

### Task 5: Web 侧切换到 Agent 模式

**Files:**
- Modify: `apps/web/src/imagegen/api.ts`（新增 `createAgentJob`；`createImageJob` 保留不删）
- Modify: `apps/web/src/imagegen/useImageGenJobs.ts`（`createJob` 改调 `createAgentJob`）
- Test: `apps/web/src/imagegen/useImageGenJobs.test.ts`（POST URL 同步）

**Interfaces:**
- Consumes: Task 4 的路由。
- Produces:
  ```ts
  export async function createAgentJob(
    baseUrl: string,
    workspaceId: string,
    body: CreateImageJobBody,
    fetchFn: typeof fetch = fetch,
  ): Promise<ImageGenJobDto>   // POST {base}/agent-jobs
  ```
  hook 的 `createJob(body)` 签名与返回不变（所有入口零改动）。

- [ ] **Step 1: 改测试（失败先行）**

`apps/web/src/imagegen/useImageGenJobs.test.ts`：把所有「POST /jobs」分支改为 `/agent-jobs`（三处：`url.includes('/jobs?')` 的列表分支不动；POST 分支 `url.includes('/image-gen/jobs')` → `url.includes('/image-gen/agent-jobs')`；第三例拒绝路径同理）。若断言了具体 URL 字符串一并更新。

- [ ] **Step 2: 运行确认失败**

Run: `cd apps/web && npx vitest run src/imagegen/useImageGenJobs.test.ts`
Expected: FAIL（hook 仍 POST /jobs，mock 等的是 /agent-jobs）

- [ ] **Step 3: 实现**

`apps/web/src/imagegen/api.ts`（放在 `createImageJob` 之后）：

```ts
/**
 * Agent 模式建任务:服务端先用 Agent 检索相关实体参考图再提交;
 * 规划失败自动降级为直接生成,返回形状与 createImageJob 完全一致。
 */
export async function createAgentJob(
  baseUrl: string,
  workspaceId: string,
  body: CreateImageJobBody,
  fetchFn: typeof fetch = fetch,
): Promise<ImageGenJobDto> {
  const payload = await request<{ job: ImageGenJobDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, workspaceId)}/agent-jobs`,
    body,
  )
  return payload.job
}
```

`apps/web/src/imagegen/useImageGenJobs.ts`：import 换为 `createAgentJob`，`createJob` 内部调用替换（乐观占位逻辑不动）：

```ts
      const job = await createAgentJob(c.baseUrl, c.workspaceId, body, c.fetchFn ?? fetch)
```

- [ ] **Step 4: 运行确认通过**

Run: `cd apps/web && npx vitest run src/imagegen/useImageGenJobs.test.ts`
Expected: PASS

- [ ] **Step 5: 全量 Web 测试 + typecheck**

Run: `cd apps/web && npx vitest run`
Expected: 全 PASS（若 `ProductionView.test.tsx` 等因 POST URL 变化挂 mock，在其 `fakeApi` 增加 `/image-gen/agent-jobs` 分支，回显 body 为 `request` 的 job，参照它对 `/video-gen/jobs` 的写法）
Run: `cd apps/web && pnpm run lint`（或 package.json 里等价的 typecheck 脚本）
Expected: 无类型错误

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/imagegen/api.ts apps/web/src/imagegen/useImageGenJobs.ts apps/web/src/imagegen/useImageGenJobs.test.ts
git commit -m "feat(web): 生图入口默认走 Agent 模式(createAgentJob),机械模式客户端保留"
```

---

### Task 6: 全量验证与收尾

**Files:**
- 无新文件；按验证结果修补。

- [ ] **Step 1: Server 全量测试 + typecheck**

Run: `cd apps/server && npx vitest run && pnpm run lint`
Expected: 全 PASS、无类型错误

- [ ] **Step 2: Web 全量测试 + typecheck**

Run: `cd apps/web && npx vitest run && pnpm run lint`
Expected: 全 PASS、无类型错误

- [ ] **Step 3: 手动验收（需本地起服务,有 LLM key 与生图 provider key）**

1. `pnpm dev` 起服务；创建一个道具「黄铜怀表」并生成设定图。
2. 角色定妆入口:提示词写「老周掏出黄铜怀表看了一眼」→ 提交。
3. 查 job 的 `requestJson.referenceAssetIds` 应包含怀表设定图资产 id,`brief.references` 含「道具「黄铜怀表」设定图」标签。
4. 分镜入口同样验证一次多实体场景。
5. 临时把 `AGENT_LLM_DEFAULT_PROVIDER` 指向未配置的 provider 重启 → 提交应无感降级,job `brief.note` 含「规划降级」。

- [ ] **Step 4: 更新 AGENTS.md（如需要）**

若实现中改变了 AGENTS.md 描述的既有约定（如写路径收口范围），更新对应段落；本设计未改变任何约定时跳过。

- [ ] **Step 5: 收尾 commit（如有修补）**

```bash
git add -A
git commit -m "chore: Agent 生图模式全量验证修补"
```
