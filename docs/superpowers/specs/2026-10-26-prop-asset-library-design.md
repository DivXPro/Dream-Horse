# 道具资产库设计

日期：2026-10-26
状态：已确认

## 背景与目标

`docs/laper-reference.md` 已验证 Laper 的道具能力包括道具总览、道具清单和手动创建，并建议以 `prop` 表示项目级道具资产。本次在 DreamLoom 中实现独立的道具资产库，使用户能够手动维护道具资料和图片，沿用人物、场地已有的交互、同步和生成图片机制。

本次明确不做场次关联（`scene_prop`）、道具关系图谱、多视图生成、3D 模型或场景摆放、剧本自动抽取。

## 方案选择

采用独立的道具纵向功能，并复用现有通用实体组件。数据模型、EntityStore、HTTP 路由、实时事件、图片绑定和视图均按现有人物/场地模式扩展。

不先全面重构实体系统，避免牵连既有关系图谱及人物/场地行为；也不绕过 EntityStore 直连页面与数据库，以保留现有同步、实时刷新和图片回填链路。

## 用户功能

### 导航

在剧本模块导航的「场地」之后增加「道具」入口，使用合适的道具图标并显示当前工作区道具数量。路由为 `#/scripts/:workspaceId/props`，遵循现有 hash 路由与工作区保持规则。

### 总览

页面标题为「道具」，显示总数。提供「总览」「道具清单」两个标签页和「新建道具」按钮。

总览复用 `EntityCardGrid`，每张卡片展示：

- 道具图片；无图时显示虚线占位。
- 道具名称。
- 分类；未设置时显示未分类提示。
- 描述；未设置时显示暂无描述提示。
- 上传图片、AI 生成图片、编辑入口及生成任务状态。

卡片操作直接作用于对应道具。上传或生成的新图替换旧图引用，被替换且不再被引用的旧资产由现有回收机制处理。

### 道具清单

道具清单采用紧凑表格，与总览使用同一份 EntityStore 数据。每行展示缩略图、名称、分类、描述及编辑操作。无数据时显示空状态。新增、编辑、删除、上传或生成图片后，总览和清单均实时更新。

### 新建与编辑

扩展现有 `EntityEditDrawer`，支持 `kind="prop"` 及 `isNew`，不新建重复表单组件。字段包括：

- 名称：必填语义沿用现有实体；空白保存时回退为「未命名道具」。
- 分类：可选自由文本，不使用封闭枚举。
- 描述：可选多行文本。

保存时一次性 upsert；新建过程中取消不写入实体。删除已有道具需要确认，删除提示不宣称存在场次关联。删除道具时回收其不再被引用的图片资产。

## 数据模型与接口

`@dreamloom/script-core` 新增：

```text
PropId = branded string
Prop {
  id: PropId
  name: string
  category?: string
  description?: string
  imageAssetId?: string
  createdAt: number
}
PropSchema // 与 Prop 对应的 zod 校验
```

服务端新增 `props` 表：

```text
id text primary key
workspaceId text not null
name text not null
description text null
category text null
imageAssetId text null
createdAt integer not null
updatedAt integer not null
```

新增迁移，并通过 drizzle 可移植子集实现路由：

- `GET /api/workspaces/:workspaceId/props`：按创建时间升序返回 `{ props }`。
- `PUT /api/workspaces/:workspaceId/props/:id`：以完整 `Prop` body upsert，URL id 为最终 id，工作区由租户上下文限定。
- `DELETE /api/workspaces/:workspaceId/props/:id`：限定工作区删除并回收旧图。

新增表带 `workspaceId`；后续用户体系沿用项目既定租户约束。不新增裸 SQL 或 better-sqlite3 专有终结符。

## 客户端数据流

扩展 `EntityStore` 接口及内存、HTTP、IndexedDB 实现，提供：

- `getProps()`
- `getProp(id)`
- `upsertProp(prop)`
- `deleteProp(id)`

扩展启动加载、HTTP 协议、内存测试工厂与实时事件类型。`entities.changed` 新增 `props` 类别；服务端写入、图片回填及 SSE 刷新均通过同一类别通知。导航数量、总览、清单与抽屉订阅同一个 store，不维护额外道具副本。

## 图片生成与资产

`assets.type` 新增 `prop_image`。上传使用同一类型。图片生成绑定新增：

```text
{ entity: 'prop', entityId: string, field: 'imageAssetId' }
```

生成任务以道具 id 为 `refId`。默认提示词按可用信息组合道具名称、分类、描述和道具产品图语义，允许用户在现有 `ImageGenDialog` 中修改。生成完成由服务端 applier 更新当前工作区内的 `props.imageAssetId`、回收旧图并发布 `props` 变更。任务运行时道具已删除则保留生成资产但不回填，与现有实体行为一致。

未配置图片生成的测试环境保持上传和编辑可用，生图入口遵循现有视图的条件渲染方式。

## 错误与边界行为

- 非法 Prop body 返回现有 `INVALID_BODY` 400 结构。
- 跨工作区读取、更新、图片回填和删除均不可命中其他工作区数据。
- 上传、生成失败沿用当前视图与任务 hook 的错误呈现，不写入虚假图片引用。
- 空白分类和描述在保存时移除可选字段；已有图片在普通文字编辑时保留。
- 新建抽屉取消不写库；已有实体编辑取消不提交本地草稿。
- 删除仅删除道具及其不再被引用的图片，不影响人物、场地、场次或 3D 数据。

## 测试与验收

按现有测试布局补充或扩展：

1. Core：`PropSchema`、内存 EntityStore CRUD、测试工厂默认值。
2. HTTP/IndexedDB：序列化、启动加载与刷新后的道具数据一致。
3. Server：迁移后的 props 路由 CRUD、输入校验、工作区隔离、旧资产回收、实时事件。
4. Image generation：`prop` binding 校验与完成回填；已删除目标安全跳过。
5. Web：路由解析与生成、导航数量、总览/清单切换、新建、编辑、删除、上传和生图交互。
6. 端到端：在实际应用页面创建道具，切换清单确认数据，编辑分类/描述，刷新后确认持久化；配置可用时验证图片上传或生成链路。

完成后运行相关 Vitest 文件、项目标准测试与构建命令；任何无法执行的图片供应商真实生成验证需明确说明，不以 mock 结果冒充供应商验收。

## 验收标准

- 用户能从工作区导航进入道具页，并看到准确的道具总数。
- 用户能在总览和清单中查看同一批实时道具数据。
- 用户能新建、编辑、删除带名称、分类和描述的道具，刷新后数据仍存在。
- 用户能上传道具图片；配置图片生成时可生成并自动回填图片。
- 替换或删除图片引用时沿用资产回收规则，无跨工作区读写。
- 本次改动不改变人物、场地、场次关联或 3D 场景的既有行为。
