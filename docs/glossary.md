# DreamHorse 术语表

中文界面词与英文域名（代码标识、对外接口、未来英文 UI）的对照，以及已经定过案的用词取舍。
新增界面文案或英文命名前先查这里，避免同一实体出现第三、第四种叫法。

## 一、层级关系

```
Drama（剧目）
└── Episode（剧集）
    ├── Script（剧本）── Scene（场次）
    ├── Character / Set / Prop / Worldbuilding setting（角色 / 布景 / 道具 / 世界观）
    └── Storyboard → Shot（分镜 → 镜头）
        └── Production → Film roll → Cut（制片 → 胶片 → 成片）
```

「剧本」是 Drama 里的一份文档，不是容器。容器承载写作、资产、分镜、制片与视频生成，
所以容器不能叫 Script。

## 二、对照表

| 中文 | 英文 | 代码现状 |
| --- | --- | --- |
| 剧目 | **Drama** | 容器实体。表 `workspaces`、字段 `workspaceId`、API `/api/workspaces`（不迁移，见第四节） |
| 剧目库 | **Dramas** | 目录页，路由 `#/scripts` |
| 剧集 | Episode | `EpisodeId`、`EpisodeSwitcher`、`#/scripts/:id/episodes/:episodeId` |
| 剧本 | Script | `scriptTree`、`read_script`、`ScriptView`；行业同义词 screenplay |
| 场次 | Scene | `SceneId`、`sceneIndex`、`SceneRail` |
| 分镜 | Storyboard | `storyboard` 路由与标签页 |
| 镜头 | Shot | `Shot`（剧本侧分镜）、`ProductionShot`（制片侧镜头） |
| 胶片 | Film roll | `ProductionRoll`、`rollId` |
| 制片 | Production | `ProductionView`、`production` 路由 |
| 成片 | Cut | videogen 产出，落 `assets` |
| 角色 | Character | `characters` |
| 布景 | Set | `sets`、`setId`、`set_relations`；旧 `location*` 仅用于历史数据兼容 |
| 道具 | Prop | `props` |
| 世界观 | Worldbuilding setting | `worldbuilding_settings` |
| 3D 场景 | Stage | `stageGlobal`、`stageWorkspace`、`#/stage` |

## 三、用词取舍

**已选定：剧目 = Drama。** 理由：微短剧、网络视听行业里 short drama 就是标准说法，
Drama 天然表示「要拍出来的一部东西」，比 Work / Project 更具体，又不像 Screenplay 那样
只指文字。单部用 `Drama`，库用 `Dramas`（`All dramas`、`New drama`、`Switch drama`）。

**「制片」= Production 已占用。** `ProductionView`、`production` 路由、`ProductionRoll`
都在这一支上，因此 **不要** 再用 Production 指「剧目」。

剧本侧的 `storyboard` 视图称为 **「分镜 / Storyboard」**。制片胶片中的 `ProductionShot` 称为
**「镜头 / Shot」**，镜头列表标题为 **「镜头 / Shots」**，配图称为 **「镜头图 / Shot image」**。

**保留词：**

| 词 | 用途 |
| --- | --- |
| Work | 留给将来更上层的伞词（剧目 / 漫画 / 游戏 共有的「作品」），当前不使用 |
| Project | 不用。仓库里已有 workspace / script 两种叫法，再加 project 就是第三种 |
| Title | 内容目录的同义词，本系统**不采用**：既和 HTML/文档 `title` 混淆，也和 Comic/Game 这类类型轴不对齐 |

**别用：**

| 词 | 问题 |
| --- | --- |
| Scenario | 常见误译，意思是「情境/方案」，不是剧目 |
| Screenplay | 是「剧本」的英文，不是剧目 |
| Play / Stage play | 只指舞台剧 |
| Show | 偏剧集与综艺，单片电影不合适 |
| Repertoire | 是剧目库整体，不能指单部 |

## 四、代码约定

1. **DB / API / URL 一律 drama**：表是 `dramas`（原 `workspaces`）、列是 `dramaId`
   （原 `workspaceId`）、快照表 `drama_snapshot` / `drama_updates`、接口是
   `/api/dramas/:dramaId/**`。迁移 `0028_rename_to_drama` 只做 `ALTER TABLE ... RENAME`，
   不动数据。
2. **workspace 一词留给未来的租户**：当前系统里没有工作区/团队概念，剧目就是隔离域。
   等 SaaS 引入「一个工作区多部剧目」时，再加真正的 `workspaceId` 列，不要现在预留。
3. **新 id 不带前缀**：新建剧目用裸 `randomUUID()`；改名前的存量 id（`workspace_...`）
   原样保留，不迁移、不解析前缀。
4. **避免 `title` 作组件 prop**：会和 DOM `title` 属性冲突，需要时用 `dramaName`。
5. **路由已迁移**：目录与工作台统一为 `#/dramas[/...]`，例如
   `#/dramas/:id/production/:episodeId`；3D 场景入口是 `#/dramas/:id/stage`。
   旧 `#/scripts[/...]` 与 `#/workspaces/:id/stage` 由 `migrateLegacyHash`
   （`apps/web/src/router.ts`）在读取时 `replaceState` 就地改写到新路径，
   保留子路径与查询串，不额外留历史记录。不要再引入第三种路径。
6. **中文文案**：容器一律「剧目 / 剧目库」，文档一律「剧本」，不要互相串用
   （详见 2026-11-01 的容器改名：`apps/web/src/components/AppShell.tsx`、
   `apps/web/src/views/PortalView.tsx`）。
7. **内部标识一律 drama**：路由名 `{ name: 'dramas' }`、目录视图 `mode: 'dramas'`、
   对话框 `CreateDramaDialog` / `RenameDramaDialog`、领域类 `DramaSession` /
   `ProjectDramaDoc` / `DramaSnapshot`。代码里不再保留 workspace 这个词。
8. **布景实体一律 Set**：代码使用 `Set` / `sets` / `setId`，界面与 Agent 使用
   「布景」；`Scene` 仍是「场次 / 场景」。旧 `locationId`、旧资源引用和旧生成作业
   只在兼容边界读取，不重新进入业务代码。

## 五、Agent 侧用词

内置 Agent 面向用户，所以和界面同一套词：**容器 = 剧目，正文 = 剧本**。

| 位置 | 规则 |
| --- | --- |
| 工具名 | `read_script` / `create_scene` / `move_block` 等保持不动，它们操作的是正文 |
| 工具描述 | 涉及容器的说「剧目」，如「列出剧目全部角色」「不是本剧目的…」；涉及正文的说「剧本文档」 |
| `system/system-operation/references/operations.md` | 定位句「剧目是容器，剧本是其中的正文」；实体字典是「剧目级字典」 |
| `system/screenplay-operations/`、`system/storyboarding/` | 里面的「剧本」都指正文 |
| 禁用 | 不要再用「工作区」指剧目——代码与文案里都已改为 drama / 剧目 |

Agent 在构建本轮提示词时读取常驻指南，其他 Skill 按需加载。内置技能的目录与发布流程见 [Agent Skills 维护说明](../packages/agent-runtime/agent-skills/README.md)。

## 六、Agent 资源引用

- Resource tag 的共享身份为 `DramaResourceRef`，消息载体为 `data-resource-ref`。
- `storyboard` 是 scene-scoped 视图；`shot` 与 `production-shot` 不混用；`production-roll` 是胶片。
- 标签名称和序号实时解析，`snapshot.label` 只作失效/加载兜底。
- 自动分镜结果标签指向场级分镜板，不把每个镜头都列成标签；同组超过 3 个用 `+N` 折叠。
