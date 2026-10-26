# 剧本世界观功能设计

## 目标

为 DreamLoom 的每个剧本增加独立、可持久化的世界观设定集合，覆盖参考 Laper 页面已确认的条目计数、官方模板、自定义条目与排序能力，并保持现有人物/场地数据流、项目视觉体系及未来 SaaS 多工作区隔离兼容。

## 参考证据与边界

2026-10-25 通过内置浏览器只读查看用户提供的 Laper `worldview` 页面，确认存在世界观导航、条目计数、官方模板、设定条目列表和空状态。参考页面当时处于未登录/本地编辑状态，没有开放新增或模板操作，因此本文不推断其私有 API 或未显示的编辑行为。仓库 `docs/laper-reference.md` 另记录自定义设定字段、排序以及短剧/故事片官方模板。

## 功能范围

- 在剧本顶部模块导航中增加“世界观”，显示实时条目数。
- 使用 `#/scripts/:workspaceId/worldview` 路由。
- 每条设定包含名称和多行内容；名称去除首尾空白后必填。
- 支持新建、编辑、删除和上下移动排序。
- 新建先打开本地草稿，只有保存才写入；取消不产生条目。
- 删除前显示二次确认。
- 提供内置“短剧”和“故事片”模板。模板由设定名称及填写提示组成，应用后从当前列表末尾追加为普通可编辑条目，不覆盖或清空已有内容。
- Agent 可列出、查询、新建、局部更新和删除设定；其他客户端或 Agent 的修改通过 SSE 刷新到当前页面。

本期不包含拖拽排序、AI 自动生成设定、在线模板管理，也不会把全部世界观自动注入所有生图或视频提示词。

## 数据模型

在 `packages/script-core/src/schema.ts` 增加 `WorldSettingId` 和严格的 `WorldSettingSchema`：

```text
WorldSetting {
  id: string
  name: string
  content: string
  sortOrder: number (非负整数)
  createdAt: number
}
```

服务端新增 `world_settings` 表：

```text
id              text primary key
workspaceId     text not null
name            text not null
content         text not null
sortOrder       integer not null
createdAt       integer not null
updatedAt       integer not null
```

所有读取和修改均限定 `workspaceId`。使用 Drizzle 可移植子集及 `onConflictDoUpdate`，不新增裸 SQL 或 SQLite 专属终结符。通过项目既有 `db:generate` 生成下一份 migration 和 snapshot。

## 架构与数据流

### Core 与 HTTP Store

`EntityStore` 增加世界观读取、单条查询、upsert、delete，并将 `worldSettings` 加入 `EntityRefreshKind`。内存实现用于测试和本地运行时；HTTP 实现增加独立 Map、loader 和 `/world-settings` 路由适配。

写入沿用现有 write-through 语义：先同步更新本地缓存并通知订阅者，再后台持久化；同一 ID 的服务端写入串行执行，最新写入失败后通过 `refresh(['worldSettings'])` 与服务端重新对齐、再次通知并触发 `onWriteError`，版本快照保护刷新期间产生的较新写入。`refresh(['worldSettings'])` 以服务端列表整体替换无本地未确认写入的缓存，从而传播其他来源的更新和删除。

世界观不加入 `EntityDictionary`，不修改剧本 CRDT，也不新增 TipTap mention 或剧本块引用。

### Server

在现有 `entityRoutes` 中增加：

- `GET /api/workspaces/:workspaceId/world-settings`：按 `sortOrder`、`createdAt` 升序返回 `{ worldSettings }`。
- `PUT /api/workspaces/:workspaceId/world-settings/:id`：校验完整 DTO 后 upsert，成功返回 204。
- `DELETE /api/workspaces/:workspaceId/world-settings/:id`：按工作区和 ID 删除，成功返回 204。

每次成功写入发布 `entities.changed`，`kinds` 为 `['worldSettings']`。`EntityChangeKind` 和 Web 的已知事件类别同步扩展。

`AgentApi` 增加 list/upsert/delete 方法，inject 适配器继续调用上述真实业务路由。Agent 工具增加 `list_world_settings`、`get_world_setting`、`upsert_world_setting`、`delete_world_setting`；更新时先读取旧条目，只覆盖显式提交字段，保留 `createdAt` 和未提交内容。同步更新 Agent persona 与 `system-operation.md` 的视图地图。

### Web

新增独立 `WorldviewView` 和轻量编辑 Sheet，不复用耦合形象、统计和关系图谱的 `EntityEditDrawer`。

页面自上而下包含：

1. 标题、条目数和“新建设定”按钮。
2. 官方模板区：两张模板卡片，说明用途并提供应用按钮。
3. 设定条目列表：按 `sortOrder` 展示名称、内容摘要、编辑、删除、上移和下移操作。
4. 空状态：没有条目时引导新建或应用模板。

编辑 Sheet 仅包含名称、内容和保存操作。排序采用上下按钮，不引入拖拽依赖；首尾禁用无效方向，移动后规范化连续 `sortOrder`。模板和重排的纯数据操作放在独立模块，便于测试，React 页面只管理草稿和 Store 调用。

## 模板行为

模板定义是随应用发布的本地常量，不新建模板数据库或后台。短剧模板侧重核心冲突、故事规则、人物关系秩序、场景与时代约束；故事片模板侧重时代背景、地理环境、社会制度、历史文化、力量/技术体系和势力格局。每项只提供空内容或简短填写提示，不自动编造用户故事设定。

应用模板时为每项生成新 ID，保留当前所有条目，并从当前最大 `sortOrder` 后连续追加。重复应用会再次追加，不隐式去重或覆盖；用户可自行编辑或删除。

## 错误处理与一致性

- 空白名称禁止保存，并在表单附近提示。
- Store 写失败沿用统一回滚和错误通知，不显示虚假的成功状态。
- 模板追加不删除旧数据；某一项写失败时按现有 Store 机制回滚该项并报告错误。
- 删除需要确认，取消不改变数据。
- 列表始终以 `sortOrder`、`createdAt` 稳定排序，避免仅依赖 Map 插入顺序。
- 跨工作区访问由路由查询条件和隔离测试防止。

## 测试与验收

### 自动化

- Core Store 契约：读取、创建、覆盖更新、删除、订阅、排序字段、HTTP refresh 与失败回滚。
- Server 路由：CRUD、非法 body 400、稳定排序、跨工作区隔离、SSE 类别。
- Agent 工具：列表、查询、新建、局部更新保留旧内容、删除及不存在 ID。
- Web 路由与导航：`worldview` hash 解析/生成、工作区 ID 继承、导航计数与页面分发。
- 页面：空态、新建取消/保存、编辑、删除确认、上下排序、模板追加且保留原条目。

### 端到端

运行相关 Vitest、`pnpm lint` 和 `pnpm build`。随后启动真实应用，通过内置浏览器完成“进入世界观 → 应用模板/新建 → 编辑与排序 → 刷新后数据仍在”，并检查空态及删除确认。
