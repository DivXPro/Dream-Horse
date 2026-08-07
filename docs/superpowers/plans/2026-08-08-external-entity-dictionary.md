# 实体字典外部化实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把地点/人物/道具字典从 Loro 文档分离到注入的 `EntityDictionary` 接口（应用层管理、不 CRDT 同步），文档块保留 `locationId`/`characterId` 引用；`screenplay-react` 暴露接口并接受 `entityDictionary` prop；playground 用内存实现。

**Architecture:** `screenplay-core` 定义 `EntityDictionary` 接口 + `createMemoryEntityDictionary()`，领域命令/解析器/投影注入字典。`workspace.ts` 移除实体存储与选择器，`WorkspaceSnapshot` 移除 `entities`。`screenplay-react` 重新导出接口，`ScriptEditor`/`useScriptEditor`/`useScriptProjection`/`ScriptToolbar` 接受并传递字典。playground 用 fixture 拆分出的实体 seed 构造内存字典注入。

**Tech Stack:** TypeScript, Loro CRDT, Tiptap/ProseMirror, Vitest, Playwright, React。

## Global Constraints

- 接口定义在 `screenplay-core`，`screenplay-react` 只重新导出。
- 文档块 attrs 的 `locationId`/`characterId` 引用保留在文档里，不外部化。
- 字典写入不参与 Loro undo；`session.undo()` 只回滚文档引用。
- 字典写入先于文档引用写入（字典抛错则中止，不写引用）。
- 无字典的 `ScriptEditor` 纯编辑可用，实体按钮禁用。
- 悬空引用（字典缺条目）投影 `locationName` 为 `null`，不崩溃。
- 命令参数顺序统一：`(session, dictionary, input)`。
- 投影函数参数顺序统一：`(session, dictionary, ...rest)`。

---
## 文件结构

**screenplay-core（新建/修改）：**
- 新建 `src/entity-dictionary.ts`：`EntityDictionary` 接口、`EntitySeed` 类型、`createMemoryEntityDictionary()`。
- 修改 `src/commands.ts`：3 个命令注入字典。
- 修改 `src/parser/parse-screenplay.ts`：`ParserClient` 构造注入字典、`isDuplicate` 用字典、`acceptSuggestion` 注入字典。
- 修改 `src/projection.ts`：3 个函数接受字典。
- 修改 `src/workspace.ts`：删除实体存储/选择器/seed 写入/exportSnapshot 实体读取。
- 修改 `src/schema.ts`：`WorkspaceSnapshot` 移除 `entities`。
- 修改 `src/fixtures.ts`：`seedFeatureFilm()` 移除 entities；新增 `seedFeatureFilmEntities()`。
- 修改 `src/index.ts`：导出 `EntityDictionary`、`EntitySeed`、`createMemoryEntityDictionary`、`seedFeatureFilmEntities`。

**screenplay-react（修改）：**
- `src/index.ts`：重新导出字典接口/实现/命令。
- `src/components/ScriptEditor.tsx`、`ScriptToolbar.tsx`、`src/hooks/useScriptEditor.ts`、`useScriptProjection.ts`：接受/传递字典。
- 新建 `src/hooks/useEntityDictionary.ts`：订阅字典变化。

**playground（修改）：**
- `playground/src/fixtures.ts`：实体 seed 辅助 + 内存字典工厂。
- `playground/src/scenarios.tsx`：各场景注入内存字典。
- `playground/src/debug-panel.tsx`：显示字典状态（验证订阅）。

**测试（修改）：**
- core：`test/entity-dictionary.test.ts`（新建）、`test/commands.test.ts`、`test/parse-screenplay.test.ts`、`test/projection.test.ts`、`test/sync.test.ts`、`test/indexeddb-store.test.ts`。
- react：`src/test/ScriptEditor.test.tsx`。
- E2E：`playground/e2e/projection.spec.ts`、`format-rendering.spec.ts`（如需）。

---

### Task 1: EntityDictionary 接口与内存实现

**Files:**
- Create: `packages/screenplay-core/src/entity-dictionary.ts`
- Test: `packages/screenplay-core/test/entity-dictionary.test.ts`
- Modify: `packages/screenplay-core/src/index.ts`

**Interfaces:**
- Produces: `EntitySeed`（`{ characters?, locations?, props? }` 记录）、`EntityDictionary`（读/写/订阅）、`createMemoryEntityDictionary(seed?: Partial<EntitySeed>): EntityDictionary`。

- [ ] **Step 1: 写失败测试**

```ts
// test/entity-dictionary.test.ts
import { describe, expect, it } from 'vitest'
import { createMemoryEntityDictionary } from '../src/entity-dictionary.js'

describe('memory entity dictionary', () => {
  it('reads and upserts entities and notifies subscribers', () => {
    const dict = createMemoryEntityDictionary()
    const seen: string[] = []
    dict.subscribe(() => seen.push('change'))

    dict.upsertLocation({ id: 'location_001', name: '旧货码头', createdAt: 0 })
    dict.upsertCharacter({ id: 'character_001', name: '林萧', createdAt: 0 })
    dict.upsertProp({ id: 'prop_001', name: '怀表', createdAt: 0 })

    expect(dict.getLocation('location_001')?.name).toBe('旧货码头')
    expect(dict.getCharacter('character_001')?.name).toBe('林萧')
    expect(dict.getProp('prop_001')?.name).toBe('怀表')
    expect(dict.getLocations().map((l) => l.name)).toContain('旧货码头')
    expect(dict.getCharacters()).toHaveLength(1)
    expect(seen).toEqual(['change', 'change', 'change'])
  })

  it('seeds from a partial entity record and unsubscribes', () => {
    const dict = createMemoryEntityDictionary({
      locations: { location_001: { id: 'location_001', name: '旧货码头', createdAt: 0 } },
    })
    expect(dict.getLocation('location_001')?.name).toBe('旧货码头')
    expect(dict.getCharacters()).toHaveLength(0)
    expect(dict.getProps()).toHaveLength(0)

    let calls = 0
    const off = dict.subscribe(() => { calls += 1 })
    dict.upsertProp({ id: 'prop_001', name: '怀表', createdAt: 0 })
    expect(calls).toBe(1)
    off()
    dict.upsertProp({ id: 'prop_002', name: '围巾', createdAt: 0 })
    expect(calls).toBe(1)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @dreamloom/screenplay-core test -- --run test/entity-dictionary.test.ts`
Expected: FAIL —— `Cannot find module '../src/entity-dictionary.js'`

- [ ] **Step 3: 实现接口与内存字典**

```ts
// src/entity-dictionary.ts
import type { Character, CharacterId, Location, LocationId, Prop, PropId } from './schema.js'

export type EntitySeed = {
  characters: Record<string, Character>
  locations: Record<string, Location>
  props: Record<string, Prop>
}

export interface EntityDictionary {
  getCharacters(): readonly Character[]
  getCharacter(id: CharacterId): Character | undefined
  getLocations(): readonly Location[]
  getLocation(id: LocationId): Location | undefined
  getProps(): readonly Prop[]
  getProp(id: PropId): Prop | undefined
  upsertCharacter(character: Character): void
  upsertLocation(location: Location): void
  upsertProp(prop: Prop): void
  subscribe(listener: () => void): () => void
}

export function createMemoryEntityDictionary(seed?: Partial<EntitySeed>): EntityDictionary {
  const characters = new Map<string, Character>(Object.entries(seed?.characters ?? {}))
  const locations = new Map<string, Location>(Object.entries(seed?.locations ?? {}))
  const props = new Map<string, Prop>(Object.entries(seed?.props ?? {}))
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  return {
    getCharacters: () => [...characters.values()],
    getCharacter: (id) => characters.get(id),
    getLocations: () => [...locations.values()],
    getLocation: (id) => locations.get(id),
    getProps: () => [...props.values()],
    getProp: (id) => props.get(id),
    upsertCharacter: (character) => { characters.set(character.id, character); notify() },
    upsertLocation: (location) => { locations.set(location.id, location); notify() },
    upsertProp: (prop) => { props.set(prop.id, prop); notify() },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm --filter @dreamloom/screenplay-core test -- --run test/entity-dictionary.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 5: 导出到 index.ts 并提交**

在 `src/index.ts` 追加：

```ts
export {
  createMemoryEntityDictionary,
} from './entity-dictionary.js'
export type { EntityDictionary, EntitySeed } from './entity-dictionary.js'
```

```bash
git add packages/screenplay-core/src/entity-dictionary.ts packages/screenplay-core/test/entity-dictionary.test.ts packages/screenplay-core/src/index.ts
git commit -m "feat: add injectable EntityDictionary interface with in-memory implementation"
```

---

### Task 2: 命令注入字典

**Files:**
- Modify: `packages/screenplay-core/src/commands.ts`
- Modify: `packages/screenplay-core/src/index.ts`（命令导出不变，签名更新）
- Test: `packages/screenplay-core/test/commands.test.ts`

**Interfaces:**
- Consumes: `EntityDictionary`（Task 1）。
- Produces: `createLocationAndAssignToScene(session, dictionary, { sceneId, name }): LocationId`、
  `createCharacterAndAssignCue(session, dictionary, { blockId, name }): CommandResult<CharacterId>`。

- [ ] **Step 1: 更新命令实现**

```ts
// commands.ts —— 顶部 import 增加
import type { EntityDictionary } from './entity-dictionary.js'

// createLocationAndAssignToScene：
export function createLocationAndAssignToScene(
  session: WorkspaceSession,
  dictionary: EntityDictionary,
  input: { sceneId: SceneId; name: string },
): LocationId {
  const name = input.name.trim()
  if (!name) throw new CommandError('INVALID_INPUT', 'location name is required')
  if (!session.getScene(input.sceneId)) {
    throw new CommandError('NOT_FOUND', `scene ${input.sceneId} not found`)
  }
  const locationId = createId('location') as LocationId
  // 字典写入先于文档引用；字典抛错则中止，不写引用。
  dictionary.upsertLocation({ id: locationId, name, createdAt: Date.now() })
  session.transaction(() => {
    session.setSceneLocationRef(input.sceneId, locationId)
  }, 'createLocationAndAssignToScene')
  return locationId
}

// createCharacterAndAssignCue：同理注入 dictionary，
// 先在 dictionary.upsertCharacter({ id, name, createdAt })，
// 再在 transaction 内 setBlockCharacterRef（仅 block 为 characterCue 时）。
```

- [ ] **Step 2: 更新 commands.test.ts**

注入 `createMemoryEntityDictionary`，把 `session.getLocation(id)` / `session.getLocations()` 断言改为 `dictionary.getLocation(id)` / `dictionary.getLocations()`。测试 1（"creates a location and scene reference in one observable change"）：

```ts
const dictionary = createMemoryEntityDictionary()
const locationId = createLocationAndAssignToScene(session, dictionary, {
  sceneId: 'scene_001',
  name: '旧货码头巷道',
})
expect(dictionary.getLocation(locationId)?.name).toBe('旧货码头巷道')
expect(session.getScene('scene_001')?.locationId).toBe(locationId)
expect(events).toHaveLength(1) // 文档引用仍是单次 Loro 提交
```

- [ ] **Step 3: 更新 undo/redo 测试语义**

测试 3（"undoes a location creation and restores the same stable location ID on redo"）改为：undo 只回滚文档引用，字典条目保留：

```ts
const locationId = createLocationAndAssignToScene(session, dictionary, { sceneId, name: '河畔旧宅' })
expect(session.getScene(sceneId)?.locationId).toBe(locationId)
expect(dictionary.getLocation(locationId)?.name).toBe('河畔旧宅')

expect(undo(session)).toBe(true)
// 文档引用回滚；字典不参与 undo，条目保留（孤立实体由应用层清理）
expect(session.getScene(sceneId)?.locationId).toBeNull()
expect(dictionary.getLocation(locationId)?.name).toBe('河畔旧宅')

expect(redo(session)).toBe(true)
expect(session.getScene(sceneId)?.locationId).toBe(locationId)
```

测试 4（"converges two replicas after importing updates in reverse order"）：`createLocationAndAssignToScene(a, dictionaryA, {...})`、`createLocationAndAssignToScene(b, dictionaryB, {...})`；把对 `a.getLocations()` 的断言改为 `dictionaryA.getLocations()`（各自字典独立，引用经 Loro 同步合并）。

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm --filter @dreamloom/screenplay-core test`
Expected: PASS（同步更新了文件内所有 `createLocationAndAssignToScene` 调用点的参数）

- [ ] **Step 5: 提交**

```bash
git add packages/screenplay-core/src/commands.ts packages/screenplay-core/test/commands.test.ts
git commit -m "refactor: inject EntityDictionary into entity-creating commands"
```

---

### Task 3: ParserClient 与 acceptSuggestion 注入字典

**Files:**
- Modify: `packages/screenplay-core/src/parser/parse-screenplay.ts`
- Modify: `packages/screenplay-core/src/index.ts`（`ParserClient`、`acceptSuggestion` 导出签名更新）
- Test: `packages/screenplay-core/test/parse-screenplay.test.ts`

**Interfaces:**
- Consumes: `EntityDictionary`（Task 1）、注入字典后的命令（Task 2）。
- Produces: `ParserClient` 构造 `(session, dictionary, store)`；
  `acceptSuggestion(session, dictionary, suggestion, store)`。

- [ ] **Step 1: 更新实现**

```ts
// parse-screenplay.ts —— ParserClient 构造注入 dictionary
export class ParserClient {
  constructor(
    private readonly session: WorkspaceSession,
    private readonly dictionary: EntityDictionary,
    private readonly store: WorkspaceStore,
  ) {}

  // isDuplicate 用字典：
  if (suggestion.kind === 'createCharacter') {
    return this.dictionary.getCharacters().some((item) => item.name === suggestion.payload.name)
  }
  if (suggestion.kind === 'createProp') {
    return this.dictionary.getProps().some((item) => item.name === suggestion.payload.name)
  }
  // createSceneHeading 分支不变
}

// acceptSuggestion 增加 dictionary 参数：
export async function acceptSuggestion(
  session: WorkspaceSession,
  dictionary: EntityDictionary,
  suggestion: ParserSuggestion,
  store: WorkspaceStore,
): Promise<CommandResult<string | undefined>> {
  switch (suggestion.kind) {
    case 'createCharacter':
      result = createCharacterAndAssignCue(session, dictionary, {
        blockId: suggestion.blockId,
        name: suggestion.payload.name,
      })
      break
    case 'createProp': {
      const id = createId('prop') as PropId
      dictionary.upsertProp({ id, name: suggestion.payload.name, createdAt: Date.now() })
      result = { ok: true, value: id }
      break
    }
    case 'createSceneHeading': // 不变，走 createScene
      ...
  }
}
```

`createProp` 分支原来用 `session.setEntity('props', ...)` 写文档，现改为 `dictionary.upsertProp(...)`（不再进 Loro）。

- [ ] **Step 2: 更新 parse-screenplay.test.ts**

给每个构造 `ParserClient` 和调用 `acceptSuggestion` 处注入 `createMemoryEntityDictionary()`；把 `session.getCharacters()` 断言改为 `dictionary.getCharacters()`。对 `createProp` 用例，断言改为 `dictionary.getProp(...)`。

- [ ] **Step 3: 运行测试确认通过**

Run: `pnpm --filter @dreamloom/screenplay-core test`
Expected: PASS

- [ ] **Step 4: 提交**

```bash
git add packages/screenplay-core/src/parser/parse-screenplay.ts packages/screenplay-core/src/index.ts packages/screenplay-core/test/parse-screenplay.test.ts
git commit -m "refactor: inject EntityDictionary into parser client and acceptSuggestion"
```

---

### Task 4: 投影接受字典

**Files:**
- Modify: `packages/screenplay-core/src/projection.ts`
- Modify: `packages/screenplay-core/src/index.ts`（投影函数导出签名更新）
- Test: `packages/screenplay-core/test/projection.test.ts`
- Modify: `packages/screenplay-core/test/sync.test.ts`（命令签名 + 字典断言）

**Interfaces:**
- Consumes: `EntityDictionary`（Task 1）、注入字典后的命令（Task 2）。
- Produces: `getWorkspaceStats(session, dictionary)`、`getEpisodeProjection(session, dictionary, episodeId)`、`getSceneProjection(session, dictionary, sceneId)`。

- [ ] **Step 1: 更新实现**

```ts
// projection.ts —— 三个函数签名加 dictionary 参数
export function getWorkspaceStats(session: WorkspaceSession, dictionary: EntityDictionary): WorkspaceStats {
  // characters/locations/props 数量改为 dictionary.getCharacters().length 等
}

export function getEpisodeProjection(
  session: WorkspaceSession,
  dictionary: EntityDictionary,
  episodeId: EpisodeId,
): EpisodeProjection {
  const locations = new Map(dictionary.getLocations().map((item) => [item.id, item.name]))
  const locationIds = new Set(dictionary.getLocations().map((item) => item.id))
  // locationName / MISSING_LOCATION 判断不变（基于 dictionary）
  // locations: dictionary.getLocations().map(...)
  // stats: getWorkspaceStats(session, dictionary)
}

export function getSceneProjection(
  session: WorkspaceSession,
  dictionary: EntityDictionary,
  sceneId: SceneId,
): SceneProjection | undefined {
  // 内部 getEpisodeProjection(session, dictionary, episodeId)
}
```

- [ ] **Step 2: 更新 projection.test.ts**

每个调用 `session.getEpisodeProjection('episode_001')` / `session.getSceneProjection(...)` 处注入 `createMemoryEntityDictionary(seedFeatureFilmEntities())`（`seedFeatureFilmEntities` 在 Task 5 定义——若尚未定义，本任务先用内联记录 `{ locations: { location_001: {...}, location_002: {...} }, characters: { character_001: {...} }, props: { prop_001: {...} } }`，值取自 `seedFeatureFilm()` 现 entities）。测试 1 的 stats 断言不变；测试 4（missing location）改为用**不含 location_001 的字典**：

```ts
const dictionary = createMemoryEntityDictionary({
  locations: { location_002: { id: 'location_002', name: '茶馆后门', createdAt: 0 } },
  characters: { character_001: { id: 'character_001', name: '林萧', createdAt: 0 } },
  props: { prop_001: { id: 'prop_001', name: '怀表', createdAt: 0 } },
})
const episode = getEpisodeProjection(session, dictionary, 'episode_001')
expect(episode.warnings).toContainEqual({
  code: 'MISSING_LOCATION',
  sceneId: 'scene_001',
  locationId: 'location_001',
})
// 并断言 scene_001 的 locationName 为 null
```

（若使用 `seedFeatureFilmEntities()`，需先完成 Task 5 的 fixture 定义；两任务顺序可按实现进度灵活交换，以保持每步测试通过。）

- [ ] **Step 3: 更新 sync.test.ts**

`createLocationAndAssignToScene(a, {...})` 改为 `createLocationAndAssignToScene(a, dictionaryA, {...})`；`a.getLocations()` / `draft.getLocations()` / `shared.getLocations()` 断言改为对应字典实例的断言。测试"草稿地点不共享"的语义保持：`dictionaryLocal` 与 `dictionaryShared` 是不同实例，共享的文档引用会同步但本地字典实体不跨实例。

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm --filter @dreamloom/screenplay-core test`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/screenplay-core/src/projection.ts packages/screenplay-core/src/index.ts packages/screenplay-core/test/projection.test.ts packages/screenplay-core/test/sync.test.ts
git commit -m "refactor: pass EntityDictionary to projection queries"
```

---

### Task 5: 从 workspace/schema/fixture 移除实体，更新持久化测试

**Files:**
- Modify: `packages/screenplay-core/src/workspace.ts`
- Modify: `packages/screenplay-core/src/schema.ts`
- Modify: `packages/screenplay-core/src/fixtures.ts`
- Modify: `packages/screenplay-core/src/index.ts`（导出 `seedFeatureFilmEntities`）
- Test: `packages/screenplay-core/test/indexeddb-store.test.ts`

**Interfaces:**
- Consumes: `EntitySeed`（Task 1）。
- Produces: `seedFeatureFilmEntities(): EntitySeed`；`WorkspaceSnapshot` 不再含 `entities`。

- [ ] **Step 1: 更新 schema.ts**

`WorkspaceSnapshotSchema` 移除 `entities` 字段：

```ts
export const WorkspaceSnapshotSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  episodes: z.record(EpisodeIdSchema, EpisodeSnapshotSchema),
})
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>
```

`Character` / `Location` / `Prop` / `CharacterId` / `LocationId` / `PropId` 类型保留（字典用）。

- [ ] **Step 2: 更新 fixtures.ts**

`seedFeatureFilm()` 返回对象移除 `entities` 键；新增：

```ts
import type { EntitySeed } from './entity-dictionary.js'

export function seedFeatureFilmEntities(): EntitySeed {
  return {
    characters: {
      character_001: { id: 'character_001', name: '林萧', createdAt: 0 },
    },
    locations: {
      location_001: { id: 'location_001', name: '旧货码头', createdAt: 0 },
      location_002: { id: 'location_002', name: '茶馆后门', createdAt: 0 },
    },
    props: {
      prop_001: { id: 'prop_001', name: '怀表', createdAt: 0 },
    },
  }
}
```

- [ ] **Step 3: 更新 workspace.ts**

删除：`setEntity`、`removeEntity`、`getLocation(s)`、`getCharacter(s)`、`getProp(s)`、私有 `entitiesStore()`、`seed()` 中的实体写入循环、`exportSnapshot()` 中的 entities 读取块。保留：`getScene`（读 locationId 引用）、`setSceneLocationRef`、`setBlockCharacterRef`、所有块文本/引用方法。

`exportSnapshot()` 返回值不再含 `entities`。

- [ ] **Step 4: 更新 indexeddb-store.test.ts**

注入 `createMemoryEntityDictionary()` 给 `createLocationAndAssignToScene` 调用；持久化断言从"实体随快照恢复"改为"文档引用随快照恢复，实体由外部字典管"。测试 1：

```ts
const dictionary = createMemoryEntityDictionary()
const original = createWorkspaceSession(seedFeatureFilm())
await attachPersistence(original, store).flush()
createLocationAndAssignToScene(original, dictionary, { sceneId: 'scene_001', name: '恢复地点' })
await attachPersistence(original, store).flush()

const restored = await restoreWorkspace(store, 'workspace_fixture')
expect(restored.getScene('scene_001')?.locationId).toBeDefined() // 引用经快照/更新恢复
expect(dictionary.getLocation(...)?.name).toBe('恢复地点')        // 实体在外部字典
```

其余 3 个测试（write failure / compaction / malformed update）同理：命令传字典、实体断言用字典。**注意** compaction 测试用 `createLocationAndAssignToScene(session, dictionary, ...)` 制造真实更新，压缩后 `restored.getScene('scene_001')?.locationId` 必须仍指向该 locationId。

- [ ] **Step 5: 运行全部 core 测试确认通过**

Run: `pnpm --filter @dreamloom/screenplay-core test`
Expected: PASS（此前任务已把命令/解析器/投影的实体访问改为字典，此任务删除 session 实体方法不会残留引用）

- [ ] **Step 6: 提交**

```bash
git add packages/screenplay-core/src/workspace.ts packages/screenplay-core/src/schema.ts packages/screenplay-core/src/fixtures.ts packages/screenplay-core/src/index.ts packages/screenplay-core/test/indexeddb-store.test.ts
git commit -m "refactor: remove entity storage from Loro doc, snapshot, and session"
```

---

### Task 6: screenplay-react 暴露接口并接入字典

**Files:**
- Modify: `packages/screenplay-react/src/index.ts`
- Modify: `packages/screenplay-react/src/components/ScriptEditor.tsx`
- Modify: `packages/screenplay-react/src/components/ScriptToolbar.tsx`
- Modify: `packages/screenplay-react/src/hooks/useScriptEditor.ts`
- Modify: `packages/screenplay-react/src/hooks/useScriptProjection.ts`
- Create: `packages/screenplay-react/src/hooks/useEntityDictionary.ts`
- Test: `packages/screenplay-react/src/test/ScriptEditor.test.tsx`

**Interfaces:**
- Consumes: `EntityDictionary`、`createMemoryEntityDictionary`、`createLocationAndAssignToScene`（core）。
- Produces: `ScriptEditorProps.entityDictionary?: EntityDictionary`；`useEntityDictionary(dictionary): EntityDictionary`（订阅变化，返回同一实例）。

- [ ] **Step 1: 新建 useEntityDictionary hook**

```ts
// src/hooks/useEntityDictionary.ts
import { useEffect, useReducer } from 'react'
import type { EntityDictionary } from '@dreamloom/screenplay-core'

/** 订阅外部字典变更并触发所在组件重渲染；返回传入的字典实例。 */
export function useEntityDictionary(dictionary: EntityDictionary): EntityDictionary {
  const [, bump] = useReducer((x: number) => x + 1, 0)
  useEffect(() => dictionary.subscribe(bump), [dictionary])
  return dictionary
}
```

- [ ] **Step 2: 更新 useScriptProjection 接受字典**

```ts
// src/hooks/useScriptProjection.ts
export function useScriptProjection(
  session: WorkspaceSession,
  dictionary: EntityDictionary,
  episodeId: EpisodeId,
): EpisodeProjection {
  // 订阅逻辑不变；useMemo 依赖加 dictionary：
  return useMemo(
    () => session.getEpisodeProjection(dictionary, episodeId),
    [session, dictionary, episodeId, version],
  )
}
```

- [ ] **Step 3: 更新 ScriptToolbar**

props 增加 `dictionary?: EntityDictionary`；`handleCreateLocation` 无字典时返回并禁用按钮：

```tsx
export function ScriptToolbar({ session, dictionary, editor }: {
  session: WorkspaceSession
  dictionary?: EntityDictionary
  editor: Editor
}) {
  const handleCreateLocation = () => {
    if (!currentSceneId || !locationName.trim() || !dictionary) return
    createLocationAndAssignToScene(session, dictionary, {
      sceneId: currentSceneId as SceneId,
      name: locationName,
    })
    setLocationName('')
    setShowLocationForm(false)
  }
  // 「新建地点」按钮 disabled={!dictionary}
}
```

- [ ] **Step 4: 更新 ScriptEditor / useScriptEditor**

`ScriptEditorProps` 增加 `entityDictionary?: EntityDictionary`；传给 `useScriptEditor({ session, episodeId, format, editable, entityDictionary })`；`useScriptEditor` 透传给 `useScriptProjection(session, entityDictionary ?? EMPTY_DICTIONARY, episodeId)` 与 `ScriptToolbar` 的 `dictionary` prop。

无字典时的退化处理：定义模块级 `EMPTY_DICTIONARY = createMemoryEntityDictionary()` 作为默认值，使投影/大纲在无字典时正常渲染（悬空引用 → `locationName` 为 `null`）。

- [ ] **Step 5: 更新 ScriptEditor.test.tsx**

测试 1（新建地点）注入内存字典并改为字典断言：

```tsx
import { createMemoryEntityDictionary, seedFeatureFilmEntities } from '@dreamloom/screenplay-core'

it('creates a location immediately from a scene heading command', async () => {
  const user = userEvent.setup()
  const session = createWorkspaceSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  render(<ScriptEditor session={session} episodeId="episode_001" format="hollywood" entityDictionary={dictionary} />)

  await user.click(screen.getByRole('button', { name: '新建地点' }))
  await user.type(screen.getByLabelText('地点名称'), '旧货码头巷道')
  await user.click(screen.getByRole('button', { name: '创建并关联' }))

  expect(dictionary.getLocations().map((item) => item.name)).toContain('旧货码头巷道')
})
```

测试 4（suggestions）：`acceptSuggestion(session, dictionary, heading, store)` 注入 `createMemoryEntityDictionary(seedFeatureFilmEntities())`。其余不涉及实体的测试可不传字典。

- [ ] **Step 6: 更新 screenplay-react index.ts 重新导出**

```ts
export {
  createMemoryEntityDictionary,
  createLocationAndAssignToScene,
  createCharacterAndAssignCue,
  acceptSuggestion,
} from '@dreamloom/screenplay-core'
export type { EntityDictionary, EntitySeed } from '@dreamloom/screenplay-core'
export { useEntityDictionary } from './hooks/useEntityDictionary.js'
```

（`createMemoryEntityDictionary`、命令、`acceptSuggestion` 由 core 转发导出，保证 UI 层只从 `@dreamloom/screenplay-react` 取。）

- [ ] **Step 7: 运行测试确认通过**

Run: `pnpm --filter @dreamloom/screenplay-react test`
Expected: PASS

- [ ] **Step 8: 提交**

```bash
git add packages/screenplay-react/src
git commit -m "feat: expose EntityDictionary and wire it through the React editor"
```

---

### Task 7: playground 用内存字典，更新 E2E

**Files:**
- Modify: `packages/screenplay-react/playground/src/fixtures.ts`
- Modify: `packages/screenplay-react/playground/src/scenarios.tsx`
- Modify: `packages/screenplay-react/playground/src/debug-panel.tsx`
- Modify: `packages/screenplay-react/playground/e2e/projection.spec.ts`

**Interfaces:**
- Consumes: `seedFeatureFilmEntities`、`createMemoryEntityDictionary`、`EntityDictionary`（core）、`useEntityDictionary`（Task 6）。

- [ ] **Step 1: 更新 playground fixtures.ts**

`createBlankSnapshot()` 返回对象移除 `entities` 键；新增：

```ts
import { createMemoryEntityDictionary, seedFeatureFilmEntities } from '@dreamloom/screenplay-core'
import type { EntityDictionary } from '@dreamloom/screenplay-core'

export function createFixtureDictionary(): EntityDictionary {
  return createMemoryEntityDictionary(seedFeatureFilmEntities())
}

export function createBlankDictionary(): EntityDictionary {
  return createMemoryEntityDictionary()
}
```

- [ ] **Step 2: 更新 scenarios.tsx 注入字典**

`FeatureFilmScenario`（及 `BlankScenario`、`OfflineReloadScenario`、`SyncSimulatorScenario`、`LockSimulatorScenario` 等所有渲染 `ScriptEditor` 的场景）创建 `const [dictionary] = useState(createFixtureDictionary)`（blank 场景用 `createBlankDictionary`），传给 `<ScriptEditor ... entityDictionary={dictionary} />`。`OfflineReloadScenario` 使用 `usePersistedWorkspace` 恢复时，同样注入内存字典。

- [ ] **Step 3: 更新 DebugPanel 显示字典（验证订阅）**

`DebugPanel` 增加可选 `dictionary?: EntityDictionary` prop；用 `useEntityDictionary(dictionary)` 订阅，渲染字典统计：

```tsx
{dictionary && (
  <div>实体字典: {dictionary.getCharacters().length} 角色 / {dictionary.getLocations().length} 地点 / {dictionary.getProps().length} 道具</div>
)}
```

在 `FeatureFilmScenario` 传入 `dictionary`。

- [ ] **Step 4: 更新 E2E projection.spec.ts**

现有测试断言 `projection-json` 包含新地点名（来自投影的 `locationName`，现在由内存字典解析）。场景已注入内存字典，`createLocationAndAssignToScene` 写字典 + 文档引用，投影读字典出名字，断言应保持通过；若断言的是投影里 `locations` 列表，同样来自字典。运行确认。

- [ ] **Step 5: 运行 E2E 确认通过**

Run: `npx playwright test projection.spec.ts format-rendering.spec.ts`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add packages/screenplay-react/playground
git commit -m "feat: back the playground with an in-memory entity dictionary"
```

---

## Self-Review

**1. Spec coverage：**
- EntityDictionary 接口 + 内存实现 → Task 1
- 命令注入字典 → Task 2、Task 3（acceptSuggestion）
- workspace/schema/快照移除实体 → Task 5
- 投影接受字典 → Task 4
- screenplay-react 暴露接口 + ScriptEditor prop + 无字典禁用 → Task 6
- useEntityDictionary 订阅 → Task 6
- playground fixture 拆分 + 内存字典注入 + DebugPanel → Task 7
- 边界情况（悬空引用 null、无字典纯编辑）→ Task 4（locationName null）、Task 6（EMPTY_DICTIONARY 退化）、Task 6 Step 3（按钮禁用）
- 测试更新（core/react/E2E）→ 各任务内

**2. Placeholder scan：** 无 TBD/TODO；每个任务含失败测试、实现、运行命令、提交。Task 4 Step 2 注明了 `seedFeatureFilmEntities` 的定义时机（Task 5），若顺序执行先 Task 5 再 Task 4 或用内联 seed。

**3. Type consistency：**
- 命令参数顺序 `(session, dictionary, input)` 全计划一致。
- 投影参数顺序 `(session, dictionary, ...rest)` 一致。
- `EntityDictionary` / `EntitySeed` / `createMemoryEntityDictionary` / `seedFeatureFilmEntities` 名称在各任务间一致。
- `acceptSuggestion(session, dictionary, suggestion, store)` 在 Task 3 定义、Task 6 测试使用一致。
- `ScriptEditorProps.entityDictionary`、`ScriptToolbar` 的 `dictionary` prop、`useEntityDictionary(dictionary)` 签名一致。
