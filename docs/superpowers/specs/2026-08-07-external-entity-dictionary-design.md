# 实体字典外部化设计

## 目标与边界

把地点/人物/道具的**字典数据**（`characters` / `locations` / `props`）从 Loro 文档中
**彻底分离**到外部存储：文档只保留块的引用（`sceneHeading.locationId`、
`characterCue.characterId`），字典实体本身由宿主应用通过注入的 `EntityDictionary`
接口提供。`screenplay-react` 暴露读/写接口；playground 用内存实现测试用字典。

已确认的决策：

| 决策点 | 结论 |
| --- | --- |
| 同步模型 | 应用层管理，**不参与 CRDT 同步**（宿主内存/DB/远程 API 各自负责） |
| 引用位置 | 引用**留在文档块 attrs**，实体外部化 |
| 接口归属 | 接口定义在 `screenplay-core`，`screenplay-react` 重新导出并注入 |
| undo/redo | 文档引用可 undo；**字典写入不参与 undo**（孤立实体由应用层清理） |
| 变更通知 | 接口带 `subscribe`，内存实现用 `useSyncExternalStore` 接 React |

硬约束：

- 引用一致性与正文在同一份数据中演化（`locationId` 引用仍在文档里）。
- 纯编辑（不改实体）不依赖字典：无字典的 `ScriptEditor` 仍可编辑文档。
- 悬空引用（字典缺条目）宽容处理，不崩溃。

## 数据流

```
ScriptToolbar「新建地点」按钮
  → createLocationAndAssignToScene(session, dictionary, { sceneId, name })
      → dictionary.upsertLocation({ id, name, createdAt })  外部字典（订阅者收到通知）
      → session.transaction(setSceneLocationRef)            Loro 文档写 locationId 引用
  → attachPersistence 持久化（快照+updates）只含文档，不含实体
```

## EntityDictionary 接口（core）

新增 `packages/screenplay-core/src/entity-dictionary.ts`：

```ts
export interface EntityDictionary {
  // 读 —— 返回只读快照
  getCharacters(): readonly Character[]
  getCharacter(id: CharacterId): Character | undefined
  getLocations(): readonly Location[]
  getLocation(id: LocationId): Location | undefined
  getProps(): readonly Prop[]
  getProp(id: PropId): Prop | undefined
  // 写
  upsertCharacter(character: Character): void
  upsertLocation(location: Location): void
  upsertProp(prop: Prop): void
  // 外部字典变更时通知（playground 内存实现用它接 useSyncExternalStore）
  subscribe(listener: () => void): () => void
}
```

同文件提供 `createMemoryEntityDictionary(seed?)`：用 `Map` 存储的内存实现，
写时更新并通知订阅者，读时返回只读快照。core 测试与 playground 均使用它。

## 命令改动（commands.ts）

命令多传一个 `dictionary` 参数，**先写字典、成功后再写文档引用**：

```ts
createLocationAndAssignToScene(session, dictionary, { sceneId, name }): LocationId
createCharacterAndAssignCue(session, dictionary, { blockId, name }): CommandResult<CharacterId>
acceptSuggestion(session, dictionary, suggestion, store): CommandResult<string | undefined>
```

- 字典写入抛错（如无效输入）则中止，不写引用。
- `createScene` 不写实体，签名不变。
- undo：`session.undo()` 只回滚文档引用；字典条目保留（孤立实体）。

## workspace / schema / 快照

`workspace.ts` 删除：

- `setEntity`、`removeEntity`
- `getLocation(s)` / `getCharacter(s)` / `getProp(s)`
- 私有 `entitiesStore()`
- `seed()` 中的实体写入
- `exportSnapshot()` 中的 entities 读取

保留：块 attrs 引用、`getScene`（读 locationId）、`setSceneLocationRef`、
`setBlockCharacterRef`。

`schema.ts`：`WorkspaceSnapshot` 移除 `entities` 字段；`Character` / `Location` /
`Prop` 类型与 ID 品牌保留（字典用）。`WorkspaceSnapshotSchema` 同步移除；
zod 默认剥离多余字段，旧快照（含 entities）读取时兼容。

持久化（`indexeddb-store.ts` / `attachPersistence`）：无逻辑改动；
`exportSnapshot()` 不再含实体，快照/updates 自然只存文档。

## 投影（projection.ts）

函数加 `dictionary` 参数，用字典把引用解析成名字：

- `getEpisodeProjection(session, dictionary, episodeId)` — `locationName` 取自
  `dictionary.getLocation(id)?.name ?? null`
- `getWorkspaceStats(session, dictionary)` — 实体数量从字典
- `getSceneProjection(...)` 同样传字典

调用方（`useScriptProjection`、DebugPanel、测试）都传字典。

## screenplay-react

- `index.ts` 重新导出 `EntityDictionary` 类型、`createMemoryEntityDictionary`、
  实体命令（`createLocationAndAssignToScene` 等）。
- `ScriptEditor` / `useScriptEditor` 增加 `entityDictionary?: EntityDictionary` prop。
- `useScriptProjection(session, episodeId)` → 接受字典。
- `ScriptToolbar`：「新建地点」命令传字典；无字典时按钮禁用。
- 新增 `useEntityDictionary(dictionary)` hook（`useSyncExternalStore` 订阅，
  供未来人物表/地点选择器等 UI 使用）。

## playground / fixture

- `seedFeatureFilm()` 等 snapshot fixture **移除 `entities` 字段**（纯文档）。
- 新增实体 seed（如 `seedFeatureFilmEntities()`）返回
  `{ characters, locations, props }`，作为 `createMemoryEntityDictionary(seed)` 的输入。
- `FeatureFilmScenario`（及 blank/offline/sync 等所有用 `ScriptEditor` 的场景）
  创建内存字典并注入。
- DebugPanel 可选显示字典状态。

## 测试更新

| 层级 | 改动 |
| --- | --- |
| core `commands.test.ts` | 命令传字典；用 `dictionary.getLocation(id)` 断言 |
| core `parse-screenplay.test.ts` | `acceptSuggestion` 传字典；用字典断言 |
| core `indexeddb-store.test.ts` | 快照恢复不再含实体；改为断言文档/引用恢复 |
| core `sync.test.ts` | 涉及实体合并的用例改字典 |
| core `projection.test.ts` | 投影函数传字典 |
| react `ScriptEditor.test.tsx` | 注入内存字典；用字典断言 |
| E2E `projection.spec.ts` | 注入内存字典；`locationName` 来自字典 |

## 边界情况

- **悬空引用**：文档 `locationId` 在字典中不存在 → 投影 `locationName` 为 `null`，
  不崩溃。
- **无字典的 ScriptEditor**：纯编辑可用，新建地点等实体按钮禁用。
- **既有持久化数据**：实体从快照中移除属破坏性变更，旧实体数据需由应用层
  迁入外部字典（playground 用内存 seed 重建，不迁移旧数据）。

## 非目标

- 不实现外部字典的 CRDT 同步、冲突解决。
- 不做外部字典的后端 API / 索引 DB 实现（只提供接口 + 内存实现）。
- 不实现"接受解析器建议 → 创建人物"的 React UI（`acceptSuggestion` 保持 core
  命令形态，UI 接入留待后续）。
- 不清理孤立实体（应用层职责）。
