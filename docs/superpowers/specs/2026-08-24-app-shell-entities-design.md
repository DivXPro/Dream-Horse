# 应用壳与实体管理（剧本/人物/场地）设计

> 日期：2026-08-24
> 状态：待评审
> 前置参考：`docs/laper-reference.md`（功能地图与领域模型）、laper.ai 已登录界面布局调研（2026-08-24）

## 目标与范围

剧本编辑器内核已完成，本次在其上构建**应用级外壳**，参考 laper 实现三个部分的主要功能：

- **剧本（写作区）**：嵌入现有编辑器 + 场次大纲侧栏 + 格式设置入口 + 导出（.txt/.md）
- **人物**：卡片总览、编辑抽屉（含角色颜色）、头像上传、关联统计（出场场次/台词数）、手动维护的关系图谱
- **场地**：卡片总览、编辑抽屉、图片上传、关联统计（关联场次/人物数）、手动维护的关系图谱、地点分组

**明确的范围外**（对应参考文档 P1/P2，不在本次实现）：

- 多项目、多剧集管理（单 workspace + 硬编码 `episode_001`）
- 选角、堪景表、AI 生成形象、协作 tab、剧本/封面切换、大纲/分镜/场次子视图
- 道具视图（schema 中保留 `Prop`，字典用内存实现即可）
- 鉴权、多人协作、远端同步（`LocalOnlyTransport` 维持现状）

## 架构决策：接口抽象 + 本地后端服务

不使用浏览器 IndexedDB 作为应用持久化。存储定义为接口，第一个实现是本地 Node 服务 + SQLite —— 这是桌面应用（Electron 壳/本地 server）与 SaaS（上云 + 鉴权，可换 Postgres）两条演进路径的公约数，前端在两条路径下零改动。

```
┌─ apps/web (React) ─────────────────────────┐
│  只依赖接口：                                  │
│  WorkspaceStore / EntityStore / AssetStore   │
└──────────────┬───────────────────────────────┘
               │ HTTP (fetch, 开发期经 Vite proxy)
┌──────────────▼───────────────────────────────┐
│  apps/server (新): Node + Fastify + SQLite     │
│  Drizzle ORM + better-sqlite3                   │
│  · workspace 快照/updates/preferences         │
│  · characters / locations / relations        │
│  · assets: 文件存 data/assets/，元数据入库      │
└──────────────────────────────────────────────┘
```

演进路径：

| 阶段 | 做法 | 前端改动 |
| --- | --- | --- |
| 现在 | `pnpm dev` 并行起 server + web，SQLite 落 `data/app.db` | — |
| 桌面应用 | Electron 壳 / 或纯本地 server + 浏览器打开 localhost（将来再定，不用 Tauri） | 零 |
| SaaS | 同一 server 上云 + 鉴权；Drizzle 换 Postgres 方言只改连接配置 | 加 token 头 |

关键决策：

1. **IndexedDB 全面退场**：workspace 文档的快照/updates/preferences 改走 server（`HttpWorkspaceStore` 实现现有 `WorkspaceStore` 接口）。现有 Dexie 实现保留在仓库中，作为测试替身与参考实现，不再被 app 使用。
2. **编辑链路零改动**：编辑器包（script-react）继续只依赖 `EntityDictionary` 接口；新实现 `HttpEntityStore` 满足同一接口（加 `ready: Promise<void>`），内部内存缓存 + write-through 异步写回。
3. **离线语义**：本地 server 即离线可用（数据在本机）；浏览器直连远端时的离线编辑属协作/同步话题，本次不碰。
4. **代价**：开发时多一个进程；多一层 HTTP 序列化。换来桌面/SaaS 双腿可走、可备份的 SQLite 数据文件。

## 数据模型（server 端 SQLite）

workspace 文档三张表 schema 从现有 Dexie 定义平移（仅换存储介质）：

- `workspace_snapshot(workspaceId, doc, version, createdAt)`
- `workspace_updates(workspaceId, sequence, update, createdAt)`
- `local_preferences(workspaceId, key, value)`

新增实体表：

| 表 | 字段 | 说明 |
| --- | --- | --- |
| `characters` | `id`, `workspaceId`, `name`, `bio`, `attributesJson`, `color`, `avatarAssetId?`, `createdAt`, `updatedAt` | 与 `CharacterSchema` 对齐，加 `color`（预设色板）、`updatedAt`、`avatarAssetId` |
| `locations` | `id`, `workspaceId`, `name`, `description`, `groupName?`, `imageAssetId?`, `createdAt`, `updatedAt` | `groupName` 直接存字符串，不建 group 表（YAGNI） |
| `character_relations` | `id`, `workspaceId`, `fromCharacterId`, `toCharacterId`, `label`, `createdAt` | 无向关系；from/to 仅存储顺序 |
| `location_relations` | `id`, `workspaceId`, `fromLocationId`, `toLocationId`, `label`, `createdAt` | 同上 |
| `assets` | `id`, `workspaceId`, `type`(`character_avatar`/`location_image`), `storagePath`, `mimeType`, `width?`, `height?`, `createdAt` | 文件存 `data/assets/<id>`，元数据入库 |

刻意的裁剪：

- 不建 `project`/`episode` 表（单项目单剧集范围）
- 统计不落库，由前端从 projection 实时算（关联数据本来就在 Loro 文档中）
- 关系改标签 = 删除重建（关系仅 3 字段，不做 UPDATE）

`schema.ts` 同步更新：`CharacterSchema` 增加 `color`（必填，预设色板枚举）与 `avatarAssetId?`；`LocationSchema` 增加 `imageAssetId?`，`groupId` 改为 `groupName?`（字符串）。

## 前端技术选型

- **React 19 + Vite**（apps/web 现状，延续）
- **shadcn/ui（基于 Base UI 原语）**：组件源码拷贝进 `apps/web/src/components/ui/`（shadcn 的一贯方式，非 npm 依赖）；抽屉（Sheet）、表单控件、Toast、下拉等直接取用并按需改造
- **Tailwind CSS**：shadcn 的样式基础，随之一并引入，作为应用壳（图标轨道、面板、卡片、抽屉）的样式方案，替代现有裸 `app.css`
- **边界**：`script-react` 编辑器包**不引入** Tailwind/shadcn —— 编辑器保持自己的注入式样式体系（纸张排版样式与 app 皮肤解耦）；shadcn/Tailwind 只用于 apps/web 应用壳

## Server API（apps/server）

技术栈：Fastify + Drizzle ORM + better-sqlite3（TS 声明式表结构，drizzle-kit 生成迁移，启动时执行）。包结构：

```
apps/server/src/
  index.ts        # 入口，Fastify，端口可配（默认 4173）
  db.ts           # Drizzle 实例 + 启动时建表迁移
  routes/
    workspace.ts  # 快照/updates/偏好
    entities.ts   # 人物/场地/关系
    assets.ts     # 图片上传下载
data/             # gitignore：app.db + assets/
```

所有路由以 `/api/workspaces/:workspaceId` 为前缀：

| 方法 & 路径 | 对应前端接口 | 说明 |
| --- | --- | --- |
| `GET /snapshot` | `WorkspaceStore.readSnapshot` | 最新快照（含 version） |
| `PUT /snapshot` | `writeSnapshot` | compaction 后整体写入 |
| `GET /updates?since=<seq>` | `readUpdates` | 增量拉取 |
| `POST /updates` | `appendUpdates` | 追加 Loro updates（`application/octet-stream`） |
| `GET /updates/meta` | `updateCount` / `updateBytes` / `maxSequence` | 返回 `{ count, bytes, maxSequence }`，compaction 决策用 |
| `DELETE /updates` | `deleteAllUpdates` | compaction 后清空 |
| `GET/PUT /preferences/:key` | `get/putPreference` | 格式配置等 |
| `GET/POST/PUT/DELETE /characters[/:id]` | `EntityStore` | 人物 CRUD |
| `GET/POST/PUT/DELETE /locations[/:id]` | 同上 | 场地 CRUD |
| `GET/POST/DELETE /characters/relations`、`/locations/relations` | 同上 | 关系只增删 |
| `POST /assets`（multipart） | `AssetStore.upload` | 返回 assetId，server 提取宽高 |
| `GET /assets/:id` | `AssetStore.url` | 图片二进制，前端 `<img src>` 直指 |

错误约定：错误响应统一 `{ error: { code, message } }`，HTTP 状态用语义化 400/404/409/500；前端 store 层翻译为领域错误，UI 层 toast 提示、不 crash。

前端实现（`script-core/src/storage/` 新增，纯 fetch、无 Node 依赖，保持包的前端可用性）：

- `createHttpWorkspaceStore(baseUrl)` — 实现现有 `WorkspaceStore` 接口
- `createHttpEntityStore(baseUrl)` — 实现 `EntityDictionary` 接口 + `ready`；内存缓存 + `subscribe()`；CRUD 走 write-through（先改缓存并 notify，再异步写 server，失败回滚缓存并上报）
- `createHttpAssetStore(baseUrl)` — `upload(file)` / `url(assetId)`

开发体验：根 `dev` 脚本并行起 server + web；Vite proxy 把 `/api` 转发到 server，前端只写相对路径。

## 应用壳与三视图（apps/web）

布局按 laper 实际界面复刻（2026-08-24 已登录界面调研）：图标轨道 + 上下文面板，而非平铺三视图。

```
┌────┬──────────┬─────────────────────┬──────────┐
│ 图  │ 上下文面板 │      主区域           │ 右侧面板  │
│ 标  │(仅写作区有)│                     │(写作区/   │
│ 轨  │          │                     │ 编辑抽屉) │
│ 道  │          │                     │          │
└────┴──────────┴─────────────────────┴──────────┘
```

**图标轨道**：写作 / 人物 / 场地（实体图标带数量徽章，同 laper）。结构可扩展，将来加道具/世界观只是加图标。

**写作区**（四栏）：

- 第二栏：工作区名 → 剧本子导航（本次只有「剧本」，占位大纲/分镜/场次扩展点）→ 场次列表（场号 + 内外 + 地点 + 时间，数据来自 `getEpisodeProjection`，点击滚动定位到对应 heading block）
- 中间：现有 `ScriptEditor` 原样嵌入
- 右侧面板：剧本格式（好莱坞/亚洲 + FormatPanel 完整配置）、剧本数据（场景数/字数/角色数/场地数）、导出按钮（.txt/.md，前端从 projection 拼接生成，不经 server）

**人物区 / 场地区**（同构，全宽点阵画布）：

- 顶部中央 tabs：总览 / 关系图谱；右上角新建按钮
- 总览 = 卡片网格：头像/图片（无图时人物显示角色色渐变占位、场地显示虚线占位）、名字、统计徽章（人物：N场 M句；场地：N场 N人）、简介预览、编辑/上传按钮
- 编辑 = 右侧抽屉：人物（名称、角色颜色[预设色板 8~10 色，新建按序分配]、简介、自定义属性、关系管理）；场地（名称、分组、描述、关系管理）；底部 删除/保存
- 关系图谱 = 点阵画布 + 节点 + 关系连线；节点用角色色（场地统一中性色）；点击节点打开编辑抽屉；空态显示引导文案但节点全部展示

**导航**：自写 ~20 行 `useHashRoute`（`#/script`、`#/characters`、`#/locations`），刷新停留当前视图，不引 react-router。

**数据流**：boot 时并行起 server store、恢复 workspace session、加载实体字典（`ready`），三者就绪才渲染壳。视图组件经 React context 拿 `session` / `entityStore` / `assetStore`。

**删除保护**：删除仍被剧本引用的实体时弹确认（「该人物在 N 场中出场，删除后引用将显示为未知」），确认后删除；剧本内容不动，渲染处走既有缺失降级（`MISSING_LOCATION` warning 为先例）。

组件结构：

```
apps/web/src/
  App.tsx               # 应用壳：boot + 图标轨道 + 路由
  router.ts             # useHashRoute
  views/
    ScriptView.tsx      # 写作区
    CharactersView.tsx  # 人物区（总览 + 图谱 tabs）
    LocationsView.tsx   # 场地区（总览 + 图谱 tabs）
  components/
    SceneOutline.tsx    # 场次列表（第二栏）
    ScriptInfoPanel.tsx # 右侧面板：格式/数据/导出
    EntityCardGrid.tsx  # 人物/场地共用卡片网格
    EntityEditDrawer.tsx# 共用编辑抽屉（字段配置驱动）
    RelationGraph.tsx   # 共用 SVG 关系图谱
    ImageUpload.tsx     # 图片上传 + 预览
```

## 统计口径与关系图谱数据细节

统计全部在前端内存实时计算，不落库。`script-core` 新增纯函数模块 `entity-stats.ts`：

| 指标 | 口径 | 数据来源 |
| --- | --- | --- |
| 人物出场场次数 | 含该角色 ≥1 个 `characterCue` 块（`characterId` 匹配）的场次数 | 遍历 episode 块，按 sceneHeading 切场 |
| 人物台词数 | 该角色 cue 名下挂的 dialogue 块总数（cue 之后、下一个 cue/场标之前） | 同上 |
| 场地关联场次数 | `locationId` 等于该场地的场次数 | projection 的 scene 列表 |
| 场地关联人物数 | 这些场中出场过的去重 characterId 数 | 两者 join |

输出：`Map<CharacterId, { sceneCount, lineCount, scenes: { sceneId, sceneNo, heading }[] }>`（场地同构）。详情抽屉的出场场次列表点击跳回写作区——本期仅切换回写作区视图，场次定位（滚动到对应 heading）属后续迭代。

性能：O(n) 单次遍历（n=块数，长片约 2000 块），全量重算 <0.5ms，每次编辑后重算无感；store 层做浅比较保持引用稳定，避免无谓 React 重渲染。不建缓存表、不做增量（过早优化）。

关系图谱：

- 数据：`character_relations` / `location_relations`，无向，一边一标签
- 维护入口在编辑抽屉的「关系」区块：列出当前实体的全部关系（可删除）；添加 = 下拉选对方 + 填标签。画布不做拖拽连线编辑
- 渲染：SVG + 自写简单力导向布局（斥力+弹簧+中心引力，固定迭代静态输出，~60 行，不引 d3）

## 测试策略

所有新代码 TDD。五层：

1. **纯函数层**：`entity-stats` 用现有 `seedFeatureFilm` fixture 断言各指标与边界（无 cue 角色、无地点场景、空剧本）
2. **存储契约测试**（最关键）：把现有 `WorkspaceStore` 单测重构为契约套件 `describeWorkspaceStoreContract(makeStore)`，对 Dexie 实现（fake-indexeddb）、内存实现、HTTP 实现（真实 server + 临时 SQLite）各跑一遍，强制证明行为等价；`EntityStore`/`AssetStore` 同样各一套（内存 + HTTP）
3. **Server 路由测试**：`fastify.inject()` 无端口打路由：CRUD、400/404 校验、multipart 上传下载、迁移幂等；每测试文件独立临时 db
4. **React 组件层**：视图喂内存 store：列表渲染/搜索、抽屉提交/删除确认、统计徽章、图谱节点与边、空态；`App.test.tsx` 随应用壳重写
5. **E2E**：playwright `webServer` 同时起 server + web；新增主流程：boot → 新建人物 → 传头像 → 剧本写一场该角色的戏 → 人物区徽章变 1场 N句 → 加关系 → 图谱见边。现有编辑器 e2e 保持绿作为回归网

测试数据：`fixtures.ts` 补 `seedMultiEntityFilm`（多角色/多场地），供 1/2/4 复用。

## 已确认的用户决策记录

- 范围：单项目 + 三视图（不做多项目管理、不做剧集管理）
- 人物/场地功能子集：列表+详情、关联统计、图片上传、关系图谱（全选）
- 剧本视图：场次大纲侧栏、格式设置入口、导出（全选）
- 关系数据：手动维护（非自动共现推导）
- 持久化：不用浏览器数据库；本地 Node server + SQLite；桌面将来用 Electron 或纯本地 server（不用 Tauri）；SaaS 上云时同 server + 鉴权
- 布局：按 laper 实际界面（图标轨道 + 上下文面板），非平铺三视图
- 前端选型：React + Vite + shadcn/ui（Base UI 原语）+ Tailwind；编辑器包不引入
- 数据层：Drizzle ORM（声明式 schema + 自动迁移），非裸 SQL/查询构造器
