# 本地优先剧本编辑器设计

## 目标与边界

本规格定义 DreamLoom 的第一项可交付能力：运行在 Web 的本地优先剧本编辑器。

- 编辑器支持好莱坞与亚洲剧本格式，但使用同一份语义化文档。
- 浏览器离线时可新建、编辑、关闭并恢复剧本。
- 用户通过显式编辑器命令新建/选择场次、人物、地点、道具时，结构化数据立即更新。
- 后续支持多人协作；第一阶段协作策略是“同一场次同时只允许一个写入者”。
- 当前不实现认证、协作服务、AI 生成、知识库、分镜、制片、视频生成或计费。

## 技术决策

| 层 | 选择 | 原因 |
| --- | --- | --- |
| CRDT | `loro-crdt` | 离线修改、增量同步、合并、Undo/Redo 与可独立传输的二进制更新。 |
| 编辑器内核 | ProseMirror，通过 `loro-prosemirror` 与 Loro 绑定 | 成熟的富文本交易模型，同时可自定义剧本语义节点。 |
| React 集成 | Tiptap 3 与 `@tiptap/react` | 提供 React 生命周期、组件、状态 Hook 及 ProseMirror 扩展机制。 |
| 本地存储 | IndexedDB | Web 第一版的持久化层；存储 Loro 快照、增量和本地偏好。 |
| 解析 | Web Worker | 解析/建议生成不阻塞输入和 Loro 事务。 |

## Monorepo 包边界

只维护两个可发布包，避免为尚未独立演进的内部模块增加版本、依赖和开发成本。

```text
apps/web
packages/screenplay-core
packages/screenplay-react
  └─ playground
```

| 包 | 职责 | 发布形态 |
| --- | --- | --- |
| `screenplay-core` | 领域类型、Zod 校验、Loro 文档映射、领域命令、Undo/Redo、IndexedDB 存储、解析 Worker 协议、投影、同步传输接口与默认 LocalOnly 实现 | 框架无关的 TypeScript ESM 包 |
| `screenplay-react` | Tiptap Extensions、Loro-ProseMirror 适配、`ScriptEditor`、工具栏、Outline 与 React Hooks；包内 `playground/` 供演示与端到端测试使用 | React 包；依赖 `screenplay-core`，peer 依赖 React/Tiptap |
| `apps/web` | 路由、页面布局、应用装配、具体产品页面和未来的服务端连接配置 | 不发布 |

`screenplay-core` 内部按 `schema/`、`crdt/`、`storage/`、`parser/`、`projection/`、`sync/` 分目录，而非立即成为独立包。只有当其中一个模块有独立使用者、独立发布节奏或明确的跨项目复用需求时，才从内核提取。

包的公共 API 以 TypeScript ESM 为目标。React 使用者只需安装 `screenplay-react`；应用可以通过该包传入 `screenplay-core` 创建的 `WorkspaceSession`。

## Playground 设计

`packages/screenplay-react/playground/` 是 `screenplay-react` 包内的交互式验证台，不作为顶层 workspace 或发布产物。它不承载生产业务页面，也不向核心包反向注入测试逻辑。它直接通过该包的公共 API 装配真实的 `screenplay-core` 和 `screenplay-react`，确保演示和测试验证的是使用者实际会依赖的接口。

Playground 至少提供下列可切换场景：

| 场景 | 验证内容 |
| --- | --- |
| `blank` | 空白剧本、两种格式、节点输入和快捷键。 |
| `feature-film` | 含场次、人物、地点、道具的固定样例，用于大纲、列表、统计与格式切换。 |
| `offline-reload` | 输入、关闭会话、重新装载，验证 IndexedDB 恢复与未压缩增量。 |
| `projection` | 从编辑器显式创建/选择地点和人物，验证结构化数据与统计即时变化。 |
| `parser-suggestions` | 粘贴自由文本，验证建议展示、接受、拒绝与过期建议清理。 |
| `sync-simulator` | 内存中创建两个或多个 Loro 会话，模拟乱序、重复、断网和恢复后的更新交换。 |
| `lock-simulator` | 模拟场次租约持有、拒绝、到期和恢复草稿；不依赖真实协作服务。 |

每个场景必须支持“重置数据”，并展示调试信息：workspace/scene/block ID、Loro frontier、未持久化更新数、持久化状态、派生投影与当前租约。调试信息仅存在于 Playground，不进入生产编辑器默认 UI。

自动化测试复用这些场景的 fixture 和断言：`screenplay-core` 的单元测试调用领域命令；`screenplay-react` 的 Playwright 测试通过包内 Playground 运行编辑、重载、拖拽和模拟同步流程。这样演示数据、人工验收和端到端测试共享同一套可复现输入。

## 文档与领域模型

第一版采用**每项目一个 `ProjectWorkspaceDoc`**。共享资产与剧集剧本位于同一个 Loro 文档，使跨域编辑可在一个 Loro transaction 内完成。

```text
ProjectWorkspaceDoc
├─ projectMeta
├─ entities
│  ├─ characters: Map<CharacterId, Character>
│  ├─ locations: Map<LocationId, Location>
│  └─ props: Map<PropId, Prop>
├─ episodes
│  └─ Map<EpisodeId, Episode>
│     ├─ metadata
│     ├─ scriptTree
│     └─ sceneIndex
└─ settings
```

`scriptTree` 是 Tiptap/ProseMirror 文档，与 Loro 绑定。剧本语义节点如下：

```text
screenplay
├─ sceneHeading { blockId, sceneId, intExt, locationRef, timeOfDay }
├─ action       { blockId }
├─ characterCue { blockId, characterRef }
├─ parenthetical { blockId }
├─ dialogue     { blockId }
├─ transition   { blockId }
└─ note         { blockId, visibility }
```

所有节点均具备不可变 `blockId`；`sceneHeading` 还具备稳定的 `sceneId`。实体 ID 与块 ID 不依赖位置、场次编号、展示格式或锁策略。

最小实体：

- `Character`: `id`, `name`, `bio`, `attributes`, `createdAt`。
- `Location`: `id`, `name`, `description`, `groupId?`, `createdAt`。
- `Prop`: `id`, `name`, `description`, `category?`, `createdAt`。
- `Scene`: `id`, `episodeId`, `headingBlockId`, `locationId?`, `order`, `status`。

## 领域命令、投影与解析建议

编辑器不能通过随意修改 JSON 改变领域状态。它应调用 `screenplay-core` 的领域命令，例如：

```ts
createScene({ episodeId, afterSceneId, heading })
setSceneLocation({ sceneId, locationId })
createLocationAndAssignToScene({ sceneId, name })
createCharacterAndAssignCue({ blockId, name })
moveBlock({ blockId, fromSceneId, toSceneId, afterBlockId })
```

显式命令在同一个 Loro transaction 中完成：创建或更新实体、更新剧本节点引用、更新 `sceneIndex`。所以用户从场景标题中新建地点后，地点页和统计会立即可见。

`screenplay-core` 内的 projection 模块从已确认引用构建查询视图，包含 `scene_projection`、`scene_character`、`scene_prop` 和派生统计。它可被重建，不能成为唯一真相来源。

用户的自由输入或粘贴文本可由 `screenplay-core` 内的 parser Worker 分析。解析器只输出建议（例如“可能是新角色：林萧”），不自动创建实体。用户点击接受后，UI 将建议转换为上述显式领域命令。解析失败不阻塞编辑。

## 双格式支持

好莱坞与亚洲格式不是两种文档，也不触发文档迁移。它们是同一语义树上的配置：

- 输入规则：回车、Tab、快捷键和粘贴识别规则。
- 渲染规则：节点字体、缩进、对齐、分页、场号和标题格式。
- 导出规则：PDF/文本导出使用所选格式的 renderer。

格式切换不得创建新节点、改变 `blockId` 或实体引用；测试应验证切换前后语义 JSON 完全相同。

## 本地优先持久化

```text
IndexedDB
├─ workspace_snapshot(workspaceId, snapshotBytes, frontier, createdAt)
├─ workspace_updates(workspaceId, sequence, updateBytes, createdAt)
├─ parser_suggestions(workspaceId, blockId, payload, sourceVersion)
└─ local_preferences(workspaceId, key, value)
```

启动流程：加载最近快照，按序导入其后的增量，再打开编辑器。写入流程：先提交内存中的 Loro transaction，再把增量写入 IndexedDB。若持久化失败，保持编辑器内存状态并显示可恢复的本地保存失败提示。

当增量的数量或累计字节数超过阈值时，Worker 生成新快照；快照成功写入后才删除已覆盖的增量。恢复过程中校验更新导入失败时，保留最后有效快照并报告损坏范围。

## 后期协作与写锁

Loro 负责离线编辑、重放和同步后的收敛；写锁由协作服务管理，不能作为文档内容或 CRDT 状态。

```ts
type LockScope =
  | { kind: 'episode'; id: EpisodeId }
  | { kind: 'scene'; id: SceneId }
  | { kind: 'block'; id: BlockId }
  | { kind: 'entity'; id: EntityId }

type WriteLease = {
  scope: LockScope
  holderId: UserId
  leaseId: string
  expiresAt: number
}
```

第一阶段协作策略：修改场次内任意块，必须持有 `scene:{sceneId}` 独占租约；其他协作者可查看但不可编辑。后续策略可收细为 `block:{blockId}`，不需要迁移文档。跨场次移动块、合并/拆分场次时，必须同时持有涉及场次的租约；剧集级批量格式化或重编号使用 `episode:{episodeId}` 租约；直接编辑人物/地点资料使用 `entity:{entityId}` 租约。

租约由服务端签发并包含持有者、过期时间和心跳续期。连接断开后到期释放；管理员可回收。第一期 `LocalOnlyTransport` 不启用租约，始终允许本地单人写入。

离线协作的默认策略：未持有有效租约的场次只读。客户端可继续编辑已持有且尚未过期的场次；恢复联网后，如服务器拒绝续约，客户端必须保留本地更改为恢复草稿，而不是静默合并到已由他人修改的场次。

同步边界：

```ts
interface ScriptSyncTransport {
  connect(workspaceId: string): Promise<void>
  sendUpdate(update: Uint8Array): void
  onUpdate(listener: (update: Uint8Array) => void): () => void
  disconnect(): void
}
```

后续的 `WebSocketTransport` 只传输 Loro 更新和临时 Presence 更新。服务端在接受写入前验证成员权限与对应租约，但不解释剧本语义。光标、选区、在线状态不写入快照或版本历史。

## React API

`screenplay-react` 提供面向 React 应用的公共入口：

```tsx
<ScriptEditor
  session={workspaceSession}
  episodeId={episodeId}
  format="hollywood"
  onSuggestionsChange={setSuggestions}
/>
```

```ts
const editor = useScriptEditor({ session, episodeId, format })
const projection = useScriptProjection(session, episodeId)
const lock = useWriteLease({ scope: { kind: 'scene', id: sceneId } })
```

`ScriptEditor` 仅通过 `WorkspaceSession` 读取和提交领域命令，不将 Loro 容器泄漏到业务 UI。工具栏和大纲通过 `useScriptEditorState` 订阅最小必要状态，避免每次 ProseMirror transaction 都触发整棵 React 树重新渲染。

## 测试与验收

| 层级 | 验收 |
| --- | --- |
| Schema | 所有节点和命令通过验证；迁移保持 ID 与引用。 |
| CRDT | 快照+增量往返一致；重复/乱序更新收敛；Undo/Redo 正确。 |
| 领域命令 | 创建地点并关联场次在单次 transaction 中完成；失败时不出现半更新。 |
| 投影/解析 | 显式操作即时更新投影；自由文本建议未经接受不创建实体。 |
| 格式 | 切换两种格式不改变语义树、块 ID 或实体引用。 |
| Storage | 关闭重开恢复；压缩后恢复；IndexedDB 写失败可感知且不丢内存编辑。 |
| React | 中文输入、粘贴、拖拽、快捷键、节点视图和最小重渲染可用。 |
| 协作 | 场次写租约排他；跨场次操作需多租约；租约过期后的恢复草稿可见。 |

## 非目标与后续演进

- 大型项目的按剧集文档分片不属于第一版。仅在单项目 Loro 文档的加载、存储或协作规模成为可量化瓶颈后再实施。
- 分镜、胶卷、图片和视频资产可通过 `sceneId`、`blockId` 和 `entityId` 集成，但不在本规格交付范围内。
- 服务端可保存更新日志和周期快照；认证、组织、权限和账本是协作阶段的独立规格。
