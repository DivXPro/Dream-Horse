# 场地多视角合成图设计

日期：2026-10-25  
分支：`feature/scene-multi-view`  
基线：`main` 的 `6ff3466`

## 目标

在场地卡片中，以现有堪景图为参考生成一张多视角合成图，并提供与角色三视图一致的查看、重抽和删除体验。多视角图用于帮助后续创作理解同一场景的空间、材质和光照，不替换现有主堪景图。

## 范围

本次包含：

- 场地卡片的多视角生成、切换、重抽和删除。
- 一张包含全景、正面、侧面、俯视的合成图，不拆成独立资产。
- 场地实体的新图片字段、数据库迁移、生图回填和资产回收。
- Web、server 和 schema 的自动化测试及现有角色三视图回归。

本次不包含：

- 每个视角独立生成、上传、排序或编辑。
- 3D 场景重建、相机参数编辑或视频生成流程改造。
- 将多视角合成图自动加入分镜或视频参考图。
- Agent 生图工具的新 slot；现有 Agent 场地更新必须保留新字段。

## 方案选择

采用方案 A：扩展 `EntityCardGrid` 的通用主图能力，使任意实体主图都可以拥有一个多视角派生图。

不把场地塞入角色的 `look` 结构，因为它同时绑定服化道、定妆照和角色上传逻辑。也不复制一套场地专用卡片，以免预览、上传、任务状态和确认弹窗产生分叉。角色三视图保留现有行为，通用化只抽取与主图媒体区有关的交互。

## 用户交互

### 生成入口

- 场地已有 `imageAssetId` 且图片生成能力可用时，卡片媒体区右下角的 hover 操作显示“生成多视角”。
- 没有主堪景图时不显示该入口；用户仍可通过现有上传或生图流程先创建主图。
- 与角色三视图一致，点击后不打开提示词编辑弹窗。首次生成直接提交；已有多视角图时，重抽前显示确认框，明确旧图会被替换。
- 上传或生图任务进行中隐藏多视角操作，避免同一卡片并发写入。

### 查看与删除

- 已有多视角图时，媒体区左上角显示“堪景图｜多视角”切换 pill，复用现有 `Tabs`、`ImageArea` 和 hover/focus-within 样式。
- 首次多视角图从无到有后自动切到“多视角”；用户之后可自由切换。
- 多视角视图提供“重抽多视角”和“删除多视角”。删除只清除派生图并自动回到堪景图，主图保留。
- 图片预览、下载和失败后的任务状态继续使用现有能力。
- 替换或重新生成主堪景图时不隐式删除多视角图，与角色替换母图时保留三视图的现有行为一致；用户可显式重抽多视角以更新它。

## Web 数据流

`LocationsView` 为每个卡片提供主图 URL、多视角 URL、共享任务状态以及生成和删除回调。

生成请求固定为：

- `mode: "image_to_image"`
- `targetAssetType: "location_image"`
- `referenceAssetIds: [location.imageAssetId]`
- `binding.field: "multiViewAssetId"`
- `refId: location.id`，与主堪景图共享 busy/error 状态
- `size: 1024 × 1024`，与现有场地生图一致

默认提示词由场地名称、描述和影片美术风格组成，并明确要求生成“全景、正面、侧面、俯视”的同一场景多视角合成图，保持空间布局、建筑风格、材质、光照和关键道具一致。

任务完成后由服务端回填字段并广播 `entities.changed(["locations"])`；现有实体刷新让卡片显示新图，前端不根据 job 返回值另行写实体。

删除通过 `entityStore.upsertLocation` 清除 `multiViewAssetId`，沿用完整实体 PUT 和旧资产回收。

## 通用卡片组件

在 `EntityCardItem` 上增加场地可使用的主图派生视图配置，不引入“定妆照”或“服化道”语义。组件内部负责：

- 当前显示主图还是派生图。
- 派生图出现后的自动切换和删除后的回退。
- 切换 pill、生成/重抽、删除及重抽确认框。
- 与现有上传和生成 busy 状态互斥。

`LocationsView` 提供“堪景图/多视角”文案和回调；角色卡片现有 `look` 与三视图结构保持不变。底层可复用小组件或渲染片段，但不进行无关的卡片重构。

## 数据与服务端

### 实体和数据库

给 `Location` 增加可选字段：

```ts
multiViewAssetId?: string
```

对应 `locations` 表增加可空 `multiViewAssetId` 列，通过下一条 Drizzle migration 和 snapshot 落地，命名与现有 `imageAssetId` 列一致。该列属于已有带 `workspaceId` 的场地表，所有读写继续使用实体 ID 与 workspace 双重约束。

需要同步更新：

- `packages/script-core/src/schema.ts` 的严格 Location schema。
- `apps/server/src/db/schema.ts`。
- 场地 GET DTO、PUT upsert 和 DELETE 资产回收。
- `apps/server/src/storage/reap.ts` 的场地图片引用检查。
- `apps/server/src/agent/tools/entities.ts` 的场地更新字段保留逻辑。

### 生图绑定

Web 和 server 的 `EntityImageBinding` 场地分支扩展为：

```ts
{ entity: 'location'; entityId: string; field: 'imageAssetId' | 'multiViewAssetId' }
```

`parseEntityImageBinding` 只接受这两个字段。回填 applier 按 `binding.field` 动态更新对应列，回收该字段此前引用的旧图，并广播场地变更。主图与派生图互不覆盖。

不新增 asset type、生图路由或 provider。结果仍保存为 `location_image`。

### 下游行为

现有分镜、制片和视频参考图继续读取 `imageAssetId`。本次不自动改用多视角图，避免合成图改变既有下游生成效果。

## 错误处理与边界

- 无主图、图片生成不可用或场地已删除时，不发送多视角任务。
- 任务失败沿用 `useImageGenJobs` 的错误状态和重试入口，不清除已有多视角图。
- 重抽失败保留旧图；只有成功回填后才替换并回收旧资产。
- 任务运行期间实体被删除时，沿用 binding applier 的静默跳过行为。
- 手工删除多视角只清派生字段；删除场地时两个图片字段都参与资产回收。
- Agent 修改场地名称或描述时不得清除 `multiViewAssetId`。

## 测试与验证

优先补充失败测试，再实现功能。

### Web

在 `apps/web/test/locations-view.test.tsx` 覆盖：

- 无主图不显示生成入口。
- 首次生成使用主图作为唯一参考图，并提交正确 prompt、binding、模式和尺寸。
- 已有图时切换主图/多视角，首次生成后默认显示多视角。
- 重抽需要确认，取消不发请求，确认后提交相同生成链。
- 删除只清 `multiViewAssetId` 并回退主图。
- 上传或任务运行期间操作互斥。

运行角色三视图和通用卡片测试，确认通用化没有造成回归。

### Server 和 schema

覆盖：

- Location schema 和实体路由对新字段的 round-trip。
- binding 接受两个场地字段并拒绝非法字段。
- 多视角成功回填、旧资产替换回收、实体中途删除和场地删除回收。
- reaper 在任一字段仍引用资产时不会误删。
- Agent 局部更新保留多视角字段。

### 最终检查

在 worktree 根目录运行相关 Vitest、`pnpm test`、`pnpm lint` 和 `pnpm build`。再通过实际 Web 场景验证：上传/生成主图 → 生成多视角 → 切换 → 重抽/删除，并确认刷新后字段和图片仍存在。
