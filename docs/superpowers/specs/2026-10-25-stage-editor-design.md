# Stage 3D 场景编辑器设计

## 目标

将 `#/3d` 占位页升级为完整的 3D 场景编辑器，首版包含：

- 对象选择、移动、旋转、缩放和相机浏览。
- GLB/GLTF 模型导入与可复用模型库。
- 基础颜色、金属度、粗糙度、自发光、透明度，以及基础颜色、法线、粗糙度/金属度、自发光贴图的材质编辑。
- 对象、材质与相机的 Theatre.js 关键帧动画、播放、撤销和持久化。
- 工作区内编辑，以及场景和模型向全局库发布、从全局库导入。

使用用户维护的 `/Users/huhui/Projects/theatre` 分支，不直接使用 npm 官方 `@theatre/*` 包。优先复用分支中的 `@dreamerbird/camera-studio` 场景引擎、Theatre 时间轴和资产能力，不重复实现已有编辑器内核。

## 技术架构

### 本地 Theatre 分支

- 通过 pnpm 链接本地分支构建后的 `@dreamerbird/core`、`@dreamerbird/studio`、`@dreamerbird/r3f`、`@dreamerbird/camera-studio` 及必要内部依赖，不复制源码。
- DreamLoom 的启动和生产构建以相关包的 `dist` 已构建为前置条件。
- Vite 配置保证 React、React DOM、Three.js、React Three Fiber 和 Theatre Core 在宿主与链接包之间只加载一个实例。
- 使用 `useCameraStudio` 和 `CameraScene` 接入现有场景与动画能力；本地包适配集中在独立模块中。

### DreamLoom 与编辑器内核的边界

DreamLoom 负责：

- 场景列表、全局库、路由和编辑器页面外壳。
- 场景状态持久化、修订控制、发布与导入。
- 基于 `WritableLibrarySource` 的服务端资产适配器。
- 模型选择弹窗、提示和错误状态。

Theatre 分支负责：

- R3F 画布、场景对象、gizmo、相机、模型加载和 Theatre 时间轴。
- 基础几何体与 GLB/GLTF 放置能力。
- 材质属性及其撤销、关键帧和 Theatre State 序列化。
- 供宿主面板调用的无头场景控制 API，以及必要的面板挂载点。

Theatre Project State 是对象、变换、材质、相机和动画的唯一状态源。DreamLoom 只保存完整 State 与元数据，不维护第二份场景对象树。

## 界面与组件规范

整体布局为左侧场景树、中间 3D 画布、右侧属性/材质面板、底部 Theatre 时间轴。

- GLTF 导入确认、重命名/删除、全局发布/导入等弹窗全部使用 DreamLoom 的 shadcn `base-nova` 组件。
- 组件底层使用项目现有的 Base UI 原语，包括 `Dialog`、`Popover`、`DropdownMenu`、`Button`、`Input`、`Tabs` 和 Toast；需要新增原语时通过 shadcn CLI 引入。
- 左侧 Scene Tree、右侧属性/材质面板和底部关键帧时间轴使用 Theatre 内置 UI，不再渲染宿主重复面板或自定义几何体工具栏。
- 新场景通过 `scene.includeDemoModel: false` 禁用 camera-studio 内置 Thingy 演示模型，只保留灯光等基础设施；用户从模型库显式添加对象。
- 原生“添加模型”选择器使用 DreamLoom 组件，通过公开控制接口和 picker 注册点读写状态，支持 GLB 及 GLTF 外部资源多文件导入，不直接操作 Three.js 材质对象。
- 画布 gizmo 和相机控制保留 `camera-studio` 的内部 UI。
- `camera-studio` 根节点与弹层挂载到编辑器容器，面板尺寸相对容器计算，并统一协调 z-index、焦点和键盘事件，避免与 Base UI 弹窗冲突。

## 路由与启动

界面文案使用“3D 场景”，URL 统一使用 `stage`，不再使用 `3d`。

- `#/stage`：全局场景与模型库。
- `#/workspaces/:workspaceId/stage`：工作区场景列表。
- `#/stage/:sceneId`：场景编辑器。

`sceneId` 全局唯一。打开编辑器时先通过场景元数据接口解析所属 `workspaceId`，再启动该工作区并加载场景，因此刷新和直接访问链接不依赖 URL 中的工作区信息。

现有 `#/scripts/:workspaceId/...` 路由保持不变。工作区顶部模块导航增加“3D 场景”。原 `#/3d` 重定向到 `#/stage`。

## 场景编辑与材质

- 基础几何体至少包括平面、立方体、球体和圆柱体，与导入模型共用选择、变换、材质和动画机制。
- GLB 直接导入；GLTF 与其外部 buffer/图片支持多文件导入，并在入库前规范化为自包含 GLB。
- 材质按放置实例隔离，编辑一个实例不得改变同模型的其他实例。
- 网格使用稳定标识，材质覆盖及贴图引用随 Theatre State 保存；重新加载模型后能恢复对应关系。
- 贴图二进制与模型 blob 使用同一对象存储体系，场景发布和导入必须包含其贴图依赖。

## 数据模型

新增 Drizzle 表及迁移，所有新表包含 `workspaceId` 和 `userId`，数据库操作只使用可移植 Drizzle API 并全量 `await`。

- `scene3d_scenes`：场景 ID、名称、工作区/全局范围、Theatre State JSON、State 格式版本、修订号、来源场景 ID及时间戳。
- `scene3d_library_entries`：模型、姿势和动画等 `LibraryEntry` 元数据、工作区/全局范围、来源条目 ID及时间戳。
- `scene3d_blobs`：内容 SHA-256、MIME、大小、存储键、归属及创建时间。
- `scene3d_blob_refs`：blob 与场景或库条目的引用关系及用途。一个不可变 blob 可被多个工作区或全局副本引用。

二进制继续通过现有 `ObjectStorage` 写入 local/S3。下载沿用 local 代理或 S3 预签名地址；读取前必须校验当前用户是否拥有至少一个可见引用。

## 保存、发布与导入

### 自动保存

- `useCameraStudio` 的 `state.initialState` 恢复场景，`state.onStateChange` 尾部节流自动保存，卸载前 flush。
- 启用宿主状态通道后关闭 Theatre 自带的场景 IndexedDB 持久化。
- 场景更新携带预期修订号，服务端原子校验并递增，防止旧标签页覆盖新状态。
- 保存失败保留未保存标记并允许重试；修订冲突不自动覆盖，提示重新加载。

### 全局发布

- 全局发布是不可变快照，不与工作区原场景保持实时同步。
- 发布场景时收集其模型、动画、姿势和材质贴图的完整依赖闭包；缺失依赖时拒绝发布。
- 发布生成新的全局场景及条目 ID，并改写 State 中的条目引用。blob 按内容哈希共享，不重复上传字节。
- 模型可单独发布，使用同一快照与依赖规则。

### 导入

- 从全局库导入时生成新的工作区场景及条目 ID，并同步改写 State 引用。
- 元数据写入保持原子性；失败产生的未引用 blob 由清理逻辑回收。
- 删除一个工作区的条目或场景只移除其引用，不破坏全局或其他工作区副本。
- 工作区模型库聚合本工作区条目和全局条目；普通编辑只能修改本工作区副本。

## 服务端接口

在现有 Fastify 路由层增加场景与库路由，不通过 Agent 工具或客户端直写数据库。

- 场景元数据解析、列表、创建、读取、更新、重命名和删除。
- 工作区/全局场景及库条目的发布与导入。
- `LibrarySource` 所需的条目查询、写入、删除、blob 上传/下载及骨架别名接口。
- 所有工作区写操作经过现有 tenancy 校验；全局内容只允许通过显式发布/导入流程写入。

HTTP 资产适配器实现 `WritableLibrarySource`，写操作只落在当前工作区。该适配器必须通过分支已有的 `runLibrarySourceContractTests` 契约套件。

## 异常与资源管理

- 编辑器懒加载；WebGL 不可用或初始化失败时显示项目风格错误页，不影响其他模块。
- 上传前校验格式和大小；失败时不修改场景状态。
- 模型或贴图加载失败时保留可识别的占位对象和错误提示，允许重试、替换或删除。
- 全局发布遇到缺失依赖返回明确错误，不生成不完整的公共快照。
- 切换场景时先 flush，再释放 Theatre 会话、对象 URL、GLTF 和 Three.js GPU 资源。

## 验证

### Theatre 分支

- 基础几何体与模型实例的创建、选择、变换和 State 恢复。
- 材质实例隔离、属性与贴图持久化、撤销和关键帧。
- 无头控制 API 与宿主面板挂载点。
- 现有 `camera-studio` 相关测试保持通过。

### DreamLoom

- HTTP 资产源的完整契约测试。
- 服务端场景 CRUD、租户隔离、修订冲突、上传下载、全局发布/导入和依赖缺失测试。
- Web 路由、项目组件弹窗、自动保存失败与重试测试。
- 浏览器端到端完成：创建几何体、导入 GLB 和带外部资源的 GLTF、编辑材质、添加关键帧、刷新恢复、发布全局并导入另一工作区。
- 运行两个仓库的相关测试、类型检查和生产构建，并在实际浏览器验证完整流程。

## 非目标

首版不实现多人同时编辑、全局副本实时同步、完整 PBR 着色器编辑、场景间实时共享可变对象，或自研 Theatre 时间轴替代品。
