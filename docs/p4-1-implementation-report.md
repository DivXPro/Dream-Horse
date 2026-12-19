# P4.1 编辑能力一致性补齐实现报告

## 概述

P4.1 的目标是让单人 Studio、协作 Studio、Agent 三种模式在执行同一类场景编辑时，经过同一套参数校验、权限与租约检查、事务执行、撤销重做以及持久化同步路径。本轮开发在 DreamBird Workbench SDK 内补齐协议 4 的通用领域能力、共享姿势与 IK 修复、可逆历史与安全边界；在 DreamLoom 内完成宿主路由、资产上传、分片事务传输、内置人物 rig 目录、真实服务端权威适配与测试接入。

两个仓库的基线分别为 DreamLoom `c0c9128a`、DreamBird `284347f5`。DreamBird 的修改已重新构建并打包为 `vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-async.tgz`，同时更新 `pnpm-lock.yaml` 完整性；宿主不再使用 `pnpm.patchedDependencies` 修改 Workbench 包内容。

## 开发前缺口与源码依据

| 需求 | 开发前问题 | 源码依据 | 影响 |
| --- | --- | --- | --- |
| P4.1-A 三模式编辑能力排查 | 能力判断依赖命令注册表，未覆盖未登记命令、直接状态写入与宿主侧转换 | `apps/web/src/stage/cameraAgent.ts`、`sharedCameraAgent.ts`、`apps/server/src/stage/authority/manager.ts`、`packages/workbench/src/scene/collaboration/domainPipe.ts` | 注册表存在但协作或 Agent 转换缺失的命令被误判为已支持 |
| P4.1-B 高级 Geometry Pipe 配方 | 协作事务写死 64 条操作，配方缺少有界校验，修改器链、烘焙与多来源布尔未全部进入权威路径 | `packages/workbench/src/scene/collaboration/domain.ts` 原 `edits.length <= 64`；`modeling/recipes.ts` 无 `validRecipeCode`；`domainModeling.ts` 缺少配方输入校验 | 复杂配方在协作或 Agent 下无法提交，或缺少统一资源与失败回滚语义 |
| P4.1-C 旧版复杂 Scene Pipe | 共享 Agent Pipe 转换器对未知工具直接拒绝，部分命令参数与旧执行器不一致，共享权威缺少 `fk/ik` 布尔 `limits`、`path:`/`anchor:` 变换、`root_motion` settings 等转发 | `apps/web/src/stage/sharedCameraAgent.ts` 原 `rejectPipe`；`packages/workbench/src/scene/collaboration/domainPipe.ts` 缺少 `mirror_pose`、`action_fork`、IK 旋转目标、分量曲线参数 | 旧版脚本在协作态无法执行，`validatePipe` 与 `executePipe` 可能分歧 |
| P4.1-D 4 MiB 模型上传限制 | 模型导入按 4 MiB 内联字符串处理，协议请求体承载完整二进制，缺少独立分片上传与服务器授权引用 | `packages/workbench/src/scene/modeling/limits.ts` 中 `maxImportBytes`；`importBytes.ts` 原仅支持内联或 data 字段；`apps/server/src/routes/stageLibrary.ts` 原只有整文件 multipart 路由 | GLB、glTF、FBX 及关联资源超过 4 MiB 时无法导入，多人协作会重复传输完整二进制 |
| P4.1-E 64 条命令限制 | 领域层直接拒绝超过 64 条编辑，HTTP 层无分片事务暂存、整体校验与断线恢复 | `packages/workbench/src/scene/collaboration/domain.ts` 原 64 条校验；`packages/stage-runtime/src/index.ts` 原直接透传单次请求；`apps/server/src/routes/stageProtocol.ts` 原无 transactions 路由 | 大型批量操作无法提交，也无法保证原子性、整体撤销与幂等重试 |
| P4.1-F 混合元素选区拆分 | 选区只接受 `{mode, ids}` 单一类型；`joinMeshes` 与 `separateMesh` 的结果标记为独占且无 inverse，历史成为边界 | `packages/workbench/src/scene/collaboration/domainPipe.ts` 原选区校验；`domain.ts` 原 `reversibleSharedChange` 依赖 `inverse` 且排除 `exclusive`；`authority.ts` 原步骤无对象快照 | 顶点、边、面混合选区及多对象混合选择无法拆分，拆分后无法撤销重做 |
| P4.1-G 真实人物与 IK | 服务端缺少内置人物 rig 目录；共享 IK 缺少旋转目标、镜像姿势与布尔关节限制；空或稀疏自定义姿势在 FK/IK 中未按静止姿态补齐；`path_clip` 与 `path_orientation` 缺少可逆历史 | 原 `apps/server/src/stage/authority/` 无 `builtinRigs.ts`；`domainIK.ts` 无 `mirrorPose` 与旋转目标；`domainPosePreset.ts` 与 `domainIK.ts` 未补齐稀疏骨骼；`domainPathClip.ts` 无 inverse | 真实 Manny、Quinn、Mixamo 资产的 FK、IK、姿势键与路径片段编辑缺少权威验证与撤销恢复 |
| P4.1-H 权限、并发与异常恢复 | 分片事务、独立模型上传与外部资产引用需要新的权限边界；已发现素材库条目 PUT 可覆盖协议 4 场景引用条目、封面更新 SQL 缺 `canWrite` 角色条件、启动缓存恢复未排除已有 authority 行的场景、旧场景响应信封不一致等问题 | `apps/server/src/routes/stage.ts`、`stageLibrary.ts`、`apps/server/src/stage/blobUploads.ts`、`blobs.ts`、`apps/server/src/stage/authority/manager.ts` | 旧写入口可能间接影响协议 4 场景，需要关闭并补回归测试 |

## 实际修改内容

### DreamBird Workbench SDK

- 通用事务预算与回执：新增 `src/scene/collaboration/transactionLimits.ts`，定义单事务 1024 条命令、8 MiB 源文本、128 MiB 上传、每片 128 条与 1 MiB、最多 32 片；`domain.ts` 在 `applySharedEdits` 入口统一校验命令数量、源码大小与上传字节数。
- 协议与权威：`protocol.ts`、`shared.ts`、`authority.ts` 增加分片事务引用、外部资产摘要校验、幂等提交、回执查询与重启恢复；`authority.ts` 对 `reversibleObjects` 编辑记录对象行与 Placements 前后快照，支持 `joinMeshes` 与 `separateMesh` 的逆操作及摘要校验，并在 undo/redo 时重新执行权限、资源作用域和版本冲突检查。
- 几何与配方：`modeling/recipes.ts` 增加 `validRecipeCode`，限制 8192 字符、32 条语句、64 个组合 token，拒绝 NUL、脚本标签、模板插值与文件访问；`domainModeling.ts` 使用内核校验配方输入，`applyModifiers` 继续复用 WASM 建模内核完成修改器链求值、烘焙与可编辑网格转换。
- 多对象与选区：`domainPipe.ts` 接受 `{vertices, edges, faces}` 混合选区并保持唯一拓扑规则，`domain.ts` 将 `joinMeshes` 与 `separateMesh` 标记为可逆对象操作；`domainScene.ts` 增加批量读取缓存并复用 rig 推导。共享权威没有单独 `applyMulti` 命令，多对象批量与混合选区通过单事务多个 `meshEdit`/`separateMesh` 等价实现。
- 旧版 Scene Pipe：`domainPipe.ts` 与 `domainAnimation.ts` 增加 `mirror_pose`、`action_fork`、`action_delete` 逆操作、IK 旋转目标与多目标格式、`componentCurves` 传递、`interpolation: 'default'` 等参数；`domain.ts` 为动作键编辑生成逆编辑，`forkAction` 支持共享动作隔离。新增 `meshKnife`、`meshJoin`、`meshEdit`、`modeling` 的数量、唯一性、`multiTopologyBatch` 与预算校验，`updateGroup` 多字段生成多条命令，`root_motion` 始终写入 `{mode, ...(synchronization)}`，`path:`/`anchor:` 变换映射至对应权威属性。
- 姿势、IK 与 rig：`domainIK.ts` 新增 `composePose`，空或稀疏姿势基于 `rig.rest` 补齐缺失骨骼并保留已有自定义值；`fk/ik/mirror_pose` 使用补齐后的姿势，撤销恢复原始稀疏快照；共享 `fk/ik` 支持布尔 `limits` 并相对静止姿态钳制已修改关节，`false` 与缺省保持全旋转；`domainPosePreset.ts` 支持 `replace=true` 的完整替换与清空，历史兼容允许将 `fk/ik` 的逆操作表示为 `pose_preset`；`editCapabilities.ts` 对已登记 rig 且姿势为空时开放 `fk/ik/mirror_pose`；`poseMode/jointEditing.ts` 支持遗留 UE 骨骼的 `mirror_pose`。
- 父子与路径片段历史：`domainParent.ts` 将 `exclusive` 改为 `false`，与 `sharedCapabilities.parent='scene'` 一致，并新增对象快照 undo/redo 覆盖；`domainPathClip.ts` 为路径片段添加、移除、更新与 `path_orientation` 生成可重放的逆操作，`validateEdit` 允许 `path_orientation` 的 `default` 删除属性并恢复未设置状态。
- 资产与 rig：`modeling/limits.ts` 增加 `maxModelAssetBytes = 128 MiB`；`importBytes.ts` 增加 `registerExternalAssetBytes`、`hasExternalAssetBytes`、`externalAssetBytes`，以内容摘要登记外部字节并限制保留缓存总量；`collaboration/rigCatalog.ts`、`domainAssets.ts`、`projectModels.ts`、`assetValidation.ts` 增加 GLB rig 推导缓存、外部模型导入水合与 `blob:` 引用校验；`modelCatalog.ts` 约束共享放置只接受目录模型或已验证项目导入。
- 宿主编辑权限：`modeling/commands.ts`、`meshObjects.ts`、`editable.ts`、`runtime.ts`、`poseMode/PoseModeRig.tsx`、`agent/editBridge.ts`、`agent/editCommands.ts`、`agent/runtime/poseSessionRuntime.ts` 等保留 Agent 租约下的只读成员授权路径，超时预算区分冷启动与复用 Worker，并在姿势会话切换时清理过期 Rig 句柄。

### DreamLoom 宿主

- 大型资产上传：新增 `apps/server/src/stage/blobUploads.ts`，实现 128 MiB 单文件上传会话、默认 4 MiB 分片、256 KiB 至 8 MiB 分片范围、最多 256 片、1 小时会话 TTL、单分片与整体 SHA-256 校验、分片幂等重试、内容寻址去重、取消与过期清理、按剧目与用户隔离、服务重启后 manifest 恢复。`apps/server/src/routes/stageLibrary.ts` 增加 `uploads` 的创建、状态、分片、完成与取消路由。
- 协议 4 外部资产：`apps/server/src/stage/authority/manager.ts` 增加外部 blob 的授权表校验、存储摘要校验、场景装载水合与 `blobId`/内联 `upload` 互斥检查；协议 4 提交仅携带 `blobId` 与摘要，避免重复传输完整二进制。
- 大型批量事务：`apps/server/src/stage/authority/manager.ts` 增加分片事务开始、分片上传、状态、取消与完成处理，校验分片摘要、整体摘要、编辑数量、源文本预算、会话绑定、角色、委托操作与资源范围、过期与取消清理、幂等分片重试及重启后的回执重放。`apps/server/src/routes/stageProtocol.ts` 注册 transactions 相关路由。
- 客户端分片传输：`packages/stage-runtime/src/index.ts` 在 64 条命令或 512 KiB 以内直接提交，更大请求转为分片事务；分片失败时取消暂存资源，HTTP 错误映射到 `DENIED`、`LOCKED`、`INVALID`、`CONFLICT`。`apps/web/src/stage/stageBlobUpload.ts` 实现浏览器端分片上传、哈希校验、可重试与取消；`httpLibrarySource.ts` 对超过 4 MiB 的资产切换到分片上传。
- 真实人物 rig：`apps/server/src/stage/authority/builtinRigs.ts` 内嵌 `dreamhorse-mannequin-manny-mixamo`、`dreamhorse-mannequin-quinn-mixamo`、`dreamhorse-mannequin-manny`、`dreamhorse-mannequin-quinn` 四套真实骨骼 rig；`manager.ts` 与 `catalog.ts` 在协议 4 装载时注入内置 rig，支持真实资产 FK、IK、镜像、姿势预设与姿势键。
- 安全与兼容修复：`apps/server/src/routes/stageLibrary.ts` 对仍被协议 4 场景引用的素材库条目禁止 PUT 覆盖并返回 409 `ASSET_IN_USE`，写入保留 `setWhere` 并发保护；`apps/server/src/routes/stage.ts` 的封面更新 SQL 增加 `canWrite(dramaId, userId)`，并统一 `sceneResponse` 信封使 `POST`、`GET`、`PUT`、`import`、`publish`、`duplicate` 返回 `{scene, protocol, collaboration, canEdit}`；`apps/server/src/stage/blobs.ts` 的 `recoverLegacyAuthority` 排除存在 `scene3dAuthorities` 行的场景。
- Agent 与 Scene Pipe：`packages/script-core/src/camera-agent.ts` 新增严格 `updateMaterial` 操作，覆盖颜色、金属度、粗糙度、不透明度、透射率、IOR 与五个贴图槽，并要求至少一个字段，包含回执校验与 `matchesStageEdit` 精确匹配；`apps/web/src/stage/cameraStageAgent.ts` 映射到单机 `api.materials.list/update`；`sharedCameraAgent.ts` 将 `updateMaterial` 映射到 `material` 与 `texture` 权威操作，并完成 `fk/ik` 布尔 `limits`、路径/锚点变换、`root_motion` settings、`meshKnife/meshJoin/meshEdit/modeling` 校验、`updateGroup` 多字段拆分等旧版 Pipe 转换；`validatePipe` 与 `executePipe` 共用规划流程，预检不写权威且不执行本地播放。
- 宿主包与锁文件：`apps/server`、`apps/web` 增加 `@dreamerbird/threeik` 依赖，`packages/script-core/src/camera-agent.ts` 扩展 `pipePlan` 的 `features` 字段；根 `package.json` 移除旧 workbench 补丁声明，`pnpm-lock.yaml` 更新最终 tarball 的 SHA-512 完整性。

## 架构变化

```text
单人 Studio ──┐
协作 Studio ──┼── 统一编辑命令（sharedCapabilities / validateEdit）
Agent / Pipe ─┘             │
                             ├── 参数校验与资源预算（domain.ts、transactionLimits.ts）
                             ├── 权限、租约与委托范围（authority.ts、manager.ts）
                             ├── 原子事务与历史快照（applySharedEdits、authority.ts）
                             ├── 撤销重做与冲突恢复（receipt、snapshot、修订号）
                             └── 持久化与状态同步（协议 4 authority、分片暂存、外部 blob）
```

- 统一领域逻辑位于 DreamBird `src/scene/collaboration/`。单人模式通过 `WorkbenchApi` 与本地命令总线调用同一领域实现，协作模式和 Agent 通过协议 4 `SharedRequest` 进入同一 `validateEdit`、`applySharedEdits`、`reversibleSharedChange` 与历史步骤。
- 宿主权限与持久化位于 DreamLoom。`createStageManager` 为每个场景串行化写入，维护会话绑定、角色判断、租约 fence、修订号、委托授权与撤销，持久化前重新执行成员写入条件；旧版场景写入口在协议 4 激活后关闭。
- 几何计算统一使用 Workbench WASM 内核。协议 4 服务端通过 `@dreamerbird/workbench/collaboration/kernel.wasm` 或 `DREAMLOOM_STAGE_KERNEL_PATH` 加载 ABI 25 内核，客户端、Agent 和服务端共享同一套配方、修改器与拓扑实现。
- 资产分为内联小资源与独立内容寻址 blob。大型模型经上传会话进入对象存储，协议 4 仅携带 `blobId` 与摘要，服务端按剧目授权表校验可见性并登记缓存，避免每次协作提交重复传输完整二进制。
- 批量事务保持逻辑原子性。客户端把大请求拆成带摘要的分片，服务端暂存全部片段并在提交时按顺序组装为一个 `SharedIntent`，权威服务端只生成一个修订号、一条历史步骤和一组撤销重做记录；任一片失败或摘要不一致时取消暂存，不产生持久化中间状态。

## 三模式能力对照

完整的逐项矩阵、判定口径与实现证据见 `docs/p4-1-capability-matrix.md`。下表按要求列出口径一致的能力摘要，其中持久化操作进入权威记录，本地视图操作只影响当前客户端，受限操作受权限、租约、委托范围或资源预算约束。

| 编辑功能 | 单人 | 协作 | Agent | 实现位置 | 测试证据 | 剩余缺口 |
| --- | --- | --- | --- | --- | --- | --- |
| 工具栏、菜单及快捷键 | 支持（持久化与本地视图） | 支持（持久化与本地视图；双用户快捷键撤销/重做收敛） | 通过 Agent 命令覆盖等效持久化编辑，无图形工具栏 | `packages/workbench/src/scene` UI、`apps/web/src/stage/mountStageStudio.tsx` | Workbench UI 测试、`p41-capabilities.mts`（快捷键撤销/重做、结构菜单复制与父子重挂） | 菜单与快捷键未逐项建立浏览器 E2E |
| 视口、Gizmo、拖拽及属性面板 | 支持 | 支持 | Agent 通过 `inspectContext` 观察并用命令编辑，无指针 Gizmo | `WorkbenchViewport.tsx`、`cameraAgent.ts`、`sharedCameraAgent.ts` | Web 全量 2104 项、Workbench 场景测试、协议 4 浏览器回归 | 指针式 Gizmo 拖拽不属于 Agent 入口，且无专门双端 E2E |
| 大纲树、分组及父子关系 | 支持 | 支持（共享结构菜单复制与父子重挂双端收敛） | 支持结构化 `createGroup/updateGroup/deleteGroup/transformGroup`；无任意父子重挂入口 | `domainStructure.ts`、`domainParent.ts`、`sharedCameraAgent.ts` | SDK domain 测试、`sharedCameraAgent.test.ts`、`p41-capabilities.mts` | Agent 无任意父子重挂入口 |
| 模型创建、导入、复制、删除 | 支持 | 支持（含外部 blob 引用与共享 UI 复制） | 支持摆放、创建网格、烘焙保存、重命名、删除；无对象复制与文件导入 | `domainAssets.ts`、`projectModels.ts`、`manager.ts`、`sharedCameraAgent.ts` | `stage-model-blobs.test.ts`、`stage-blob-uploads.test.ts`、`httpLibrarySource.largeUpload.test.ts`、`sharedCameraAgent.test.ts`、`p41-consistency.mts`、`p41-capabilities.mts` | Agent 无对象复制与文件导入；单文件上限 128 MiB |
| 几何建模与拓扑编辑 | 支持 | 支持 | 支持结构化 `createMesh/editMeshes/editTopology/editModifiers/bakeModel` 与建模 Pipe | `domainModeling.ts`、`domainPipe.ts`、`domain.ts` | `p41BatchGeometry.test.ts`、`sharedAgentModeling.test.ts`、`p41-consistency.mts`、`p41-capabilities.mts` | 无 |
| 修改器及 Geometry Pipe | 支持 | 支持（受控配方、多来源布尔、烘焙重编辑） | 支持结构化修改器/拓扑与 Pipe `modeling/bevel/resize`；共享无单独 `applyMulti` 命令 | `modeling/recipes.ts`、`domainModeling.ts`、`sharedCameraAgent.ts` | `p41BatchGeometry.test.ts`、`sharedCameraAgent.test.ts`、`p41-consistency.mts` | 配方语法限制为受控内核表达式，不执行任意 JavaScript；共享批量经单事务多个 `meshEdit`/`separateMesh` 等价实现 |
| 材质、纹理、灯光及环境 | 支持材质标量、五贴图槽与 `property`（含内置 `Key Light`） | 支持（材质/贴图/属性 `exclusive`；环境无持久化场景参数） | 结构化 `updateMaterial` 覆盖颜色、标量与五个贴图槽；Pipe `material` 仅受限标量参数 | `domainTexture.ts`、`domainProperty.ts`、`domainPipe.ts`、`sharedCameraAgent.ts`、`cameraStageAgent.ts` | `domainTexture.test.ts`、`domainProperty.test.ts`、`sharedCameraAgent.test.ts`、`cameraAgent.test.ts`、`p41-capabilities.mts`（材质覆盖与贴图绑定） | Agent 无独立灯光 `property` 与环境编辑入口；环境为内置 `RoomEnvironment`，导出背景属导出参数 |
| 摄像机及路径 | 支持（含路径片段与 `path_orientation default` 可逆历史） | 支持（路径片段跨重开撤销/重做） | 支持相机、预设/自定义路径、路径绑定与片段结构化命令及 Pipe | `domainCamera.ts`、`domainPathClip.ts`、`sharedCameraAgent.ts` | `sharedCameraAgent.test.ts`、`sharedPathClip.test.ts`、`cameraAgent.test.ts`、`stage-protocol4.mts` | 未见专门的双浏览器路径点编辑或相机路径动画 E2E |
| 骨骼、姿势、FK、IK | 支持（真实 rig、空/稀疏姿势补齐、位置与旋转目标、镜像、布尔 `limits`） | 支持（共享 `fk/ik limits`、稀疏姿势补齐与撤销恢复原快照） | 支持结构化 `applyPose/applyCustomPose/adjustPose` 与 Pipe `pose/fk/ik/mirror_pose/...`；Pipe 原样转发布尔 `limits`，非布尔拒绝 | `domainIK.ts`、`domainPosePreset.ts`、`rigCatalog.ts`、`builtinRigs.ts`、`sharedCameraAgent.ts`、`poseMode/jointEditing.ts` | `p41RigAndIk.test.ts`、`stage-real-rig.integration.test.ts`、`sharedCameraAgent.test.ts`、`p41-capabilities.mts`（内置 Manny Mixamo 稀疏自定义姿势后 FK/IK） | 尚无交互式骨骼操控器的浏览器 E2E；完整骨骼/IK 链路由真实 rig 集成与领域测试覆盖 |
| 动画、混合器及时间轴 | 支持 | 支持（全部结构化轨道、片段、混合与根运动路由） | 支持结构化动画路由与 Pipe 动画/运动工具 | `domainAnimation.ts`、`domainSequence.ts`、`sharedCameraAgent.ts` | `sharedCameraAgent.test.ts`、`stage-real-rig.integration.test.ts`、`p41-capabilities.mts`（动作条与分量关键帧） | 浏览器未覆盖混合、烘焙、精修、匹配的交互路径 |
| 关键帧及曲线 | 支持 | 支持（分量曲线、多键事务、动作分叉、跨重开历史） | 支持 `setActionKeyframe/moveActionKeyframe/deleteActionKeyframe/setActionCurve/editActionKeys`、定时姿势键与路径键 | `domainAnimation.ts`、`domainSequence.ts`、`sharedAgentActions.ts` | `p41ActionHistory.test.ts`、`sharedCameraAgent.test.ts`、`stage-real-rig.integration.test.ts`、`p41-capabilities.mts` | 浏览器未覆盖时间轴拖拽与曲线手势；Agent 缺姿势/变换曲线的批量键操作 |
| 撤销、重做和冲突恢复 | 支持（含路径片段与 `path_orientation` 跨重开可逆历史） | 支持（含混合拓扑拆分、分片事务、双用户快捷键收敛） | 支持（Agent 编辑进入独立历史并受委托限制） | `authority.ts`、`domainPathClip.ts`、`manager.ts`、`stage-runtime/index.ts` | `authority.test.ts`、`p41BatchGeometry.test.ts`、`stage-batch-transactions.test.ts`、`sharedPathClip.test.ts`、`p41-capabilities.mts` | 单机撤销无独立双端浏览器断言，由领域测试与 `p41-consistency.mts` 覆盖 |
| Agent 命令及 Scene Pipe | 支持（单步失败保留已完成步骤） | 支持（`validatePipe` 无副作用；`executePipe` 一次权威事务；播放/导出提交后执行） | 支持结构化联合与 Pipe 显式白名单；未知或未映射命令拒绝 | `sharedCameraAgent.ts`、`sharedAgentActions.ts`、`domainPipe.ts`、`camera-agent.ts` | `sharedCameraAgent.test.ts`、`cameraAgent.test.ts`、`p41-capabilities.mts`（65 条 Agent Pipe 单修订）、协议 4 浏览器回归 | 旧 Pipe 显式白名单未映射 `property`/`texture`/`parent`；未列入旧执行器的工具按原错误语义拒绝 |
| Web、桌面端及后台 Agent 入口 | 支持（Web 单机 Agent） | 支持（Web 与桌面共享 Agent，经 IPC/进程边界） | 支持独立 Agent Service 无头相机；`headless-camera.test.ts` 条件实跑 1 项通过 | `cameraAgent.ts`、`apps/desktop/src/camera-agent`、`apps/agent-service`、`packages/script-core/src/camera-agent.ts` | Web 全量 2104 项、桌面 204 项+1 跳过、Agent 服务 29 项+1 跳过与无头相机 1 项、Agent Runtime 119 项、Script Core 437 项 | 独立真实模型对话服务与打包桌面安装包的真实操作系统验收未执行 |

## 新增与修改的测试

### DreamBird

- `packages/workbench/src/scene/collaboration/p41BatchGeometry.test.ts`：65/256/1000 条命令原子事务与撤销重做、部分失败回滚、目录模型约束、源码与上传预算、重启历史恢复、混合元素选区组织为同一拓扑规则、多对象混合选区拆分与过期 ID 拒绝、配方修改器链确定性求值、烘焙后继续拓扑编辑、多来源布尔与冻结、跨对象资源读取。
- `packages/workbench/src/scene/collaboration/p41ActionHistory.test.ts`：动作键添加、更新、移动、删除的逆操作与重开恢复，删除最后关键帧后的通道重建，动作分叉隔离共享片段及其撤销，非法分叉载荷不留状态。
- `packages/workbench/src/scene/collaboration/p41RigAndIk.test.ts`：Mixamo 与 UE 命名 rig 推导、非人物骨架保留、缓存复用与隔离、镜像姿势撤销重做与重启恢复、非法镜像方向拒绝、旋转目标与 fullbody 多目标 IK、空姿势初始化与撤销回原状态、稀疏自定义姿势补齐后 FK/IK/镜像及撤销恢复原稀疏快照、`fk/ik limits` 相对静止姿态钳制与 `false`/缺省全旋转、非布尔 `limits` 拒绝、目录模型与旧场景权威 rig 注入、模型替换后 rig 更新。
- `packages/workbench/src/scene/characterPaths/sharedPathClip.test.ts`：路径片段创建/编辑/移除逆操作跨重开撤销重做，`path_orientation default` 恢复未设置状态并保留显式覆盖。
- `packages/workbench/src/scene/collaboration/domainAuthority.test.ts`、`domainPipe` 与 `poseMode/jointEditing.ts` 对应测试：对象父子快照撤销重做、共享 `fk/ik` 布尔限制与遗留骨骼镜像映射等。
- 最终 DreamBird 场景 Jest 全量覆盖 305 个测试文件：302 个套件通过、1 个套件跳过、2 个套件因既有建模 Worker 测试 5000 ms 超时失败；`t2Blender.test.ts` 5 项因未设置 `SCENE_REPORT_DIR/BLENDER_BIN` 条件跳过，本机直接运行 Blender 5.2.0 LTS 无头启动报 `metal_is_supported` 并 SIGSEGV（退出码 139）。

### DreamLoom

- 新增 `apps/server/test/stage-batch-transactions.test.ts`（12 项）：65/256/1000 条分片 HTTP 原子事务、整体撤销重做、部分失败无残留、摘要不匹配与重放竞争、源码与数量预算、会话与角色隔离、取消与过期清理、丢失响应后的重启回执重放、委托操作范围与资源范围及撤销校验、委托 256 条分片事务单修订提交与回执重放。
- 新增 `apps/server/test/stage-blob-uploads.test.ts`（8 项）：缺失与损坏分片重试、整体摘要、内容寻址去重、损坏完成拒绝与取消清理、剧目用户角色隔离、服务重启后续传、长空闲后仅补传缺失分片、5/20/50 MiB 分片上传。
- 新增 `apps/server/test/stage-model-blobs.test.ts`：协议 4 以稳定 `blobId` 导入 5/20/50 MiB 模型、重启与撤销重做后保持引用、跨剧目与无授权外部资产拒绝。
- 新增 `apps/server/test/stage-real-rig.integration.test.ts`（5 项）：内置 Manny/Quinn/Mixamo 真实 rig 的 FK、IK、镜像、并发、撤销与重启恢复，多根旧版人物局部与 fullbody IK，旧场景激活注入 rig，预设与自定义姿势、指定时间 `pose_key`、人机交替编辑与恢复，动画片段登记、混合层、分量曲线、多选关键帧同事务移动与重启恢复。
- 新增 `apps/server/test/stage-legacy-write-closure.test.ts`（3 项）：协议 4 激活后旧场景写路由全部关闭且不触碰状态、修订与权威历史；封面仅更新元数据，publish/import/duplicate 不写入已激活场景；委托 Agent 与只读成员不能经旧路由写入。
- 扩展 `apps/server/test/stage-library-routes.test.ts`、`stage-blob-uploads.test.ts`、`stage-batch-transactions.test.ts`：素材库条目 PUT 在协议 4 场景引用时返回 409 `ASSET_IN_USE`；分片事务与大文件上传的最终断言。
- 扩展 `apps/web/src/stage/sharedCameraAgent.test.ts`（28 项）：除原有 Pipe 动作键/曲线/选区、IK、运动工具、`bake_motion`、`refine_action`、`match_motion`、`display_path`、接触与待处理姿势、`ik_contact` 采样、`follow` 路径键外，新增结构化 `placeModel/placePrimitive/deleteObject/createGroup/updateGroup/deleteGroup/applyPose/applyCustomPose/adjustPose`、全部轨道/片段/混合/根运动、`updateMaterial` 与 `bindPath/insertPathClip/updatePathClip/removePathClip` 的独立断言，以及 Pipe `fk/ik limits` 转发、材质共享提交、路径/锚点变换与 `root_motion` settings 断言。
- 扩展 `apps/web/src/stage/cameraAgent.test.ts`（48 项）与 `packages/script-core/test/camera-agent.test.ts`（34 项）：单机 `updateMaterial` 分发与无槽拒绝、`updateMaterial` schema/回执/精确匹配、单机 1000 条顺序 `transformModel` 编辑修订号单调递增。
- 新增 `apps/web/src/stage/httpLibrarySource.largeUpload.test.ts`（1 项）：单机 Studio 资产库 5/20/50 MiB 模型分片上传与摘要校验。
- 新增 `apps/web/e2e/p41-capabilities.mts`：真实临时服务端、临时数据库与两个独立 Chromium 用户上下文，覆盖协议 4 双用户快捷键撤销/重做收敛、共享结构菜单对象复制与父子重挂、材质标量覆盖、贴图上传与 `mapBlobId` 绑定及存储摘要校验、内置 Manny Mixamo rig 稀疏自定义姿势后 Agent Pipe FK/IK、65 条 Agent Pipe 命令单修订提交、共享 UI 动作条与贝塞尔分量关键帧、刷新持久化。
- 新增 `apps/web/e2e/p41-consistency.mts`：真实临时服务端、临时数据库与两个独立 Chromium 上下文，覆盖单人编辑持久化、协议 4 双用户协作撤销重做、Agent Pipe 创建对象、自定义 Geometry Pipe 与混合拓扑拆分、8,393,291 字节 GLB 分片上传与双方可见、1000 条编辑分片事务提交及刷新收敛。
- 修改 `apps/agent-service/test/headless-camera.test.ts` 的可执行路径环境变量读取，并显式设置 `DREAMLOOM_TEST_WEB_DIST=1` 与 Chromium 路径实跑通过 1 项。

## 测试与验证摘要

完整命令、原始结果、失败记录与性能数据见 `docs/p4-1-acceptance-report.md`。最终执行并通过的结果包括：

- DreamLoom 服务端全量 122 个文件 1387 项通过（40.87 秒）；其中 P4.1 专项 19 个文件 169 项通过。
- DreamLoom Web 全量 210 个文件 2104 项通过、1 项跳过（91.56 秒）；最终 SDK 下 `sharedCameraAgent.test.ts` 28 项、`cameraAgent.test.ts` 48 项、`httpLibrarySource.largeUpload.test.ts` 1 项共 77 项定向通过。
- `packages/script-core` 全量 46 个文件 437 项通过（4.00 秒）；`stage-runtime` 1 个文件 4 项通过；`agent-runtime` 13 个文件 119 项通过；`desktop` 21 个文件 204 项通过、1 项跳过；`agent-service` 29 项通过、1 项跳过，无头相机用例显式启用后 1 项通过。
- DreamBird 场景 Jest 全量 302 个套件通过、1 个套件跳过、2 个套件因既有建模 Worker 5000 ms 超时失败；测试项 2685 项通过、5 项跳过、2 项失败。此前定向通过 `p41BatchGeometry.test.ts`、`p41RigAndIk.test.ts`、`sharedPathClip.test.ts` 等新增用例。
- 四个真实浏览器脚本均退出码 0：协议 3 `stage-sharing.mts`、协议 4 `stage-protocol4.mts`、`p41-consistency.mts`、`p41-capabilities.mts`。
- DreamBird `pnpm --filter @dreamerbird/workbench typecheck`、`build`、`build:scene`、`pack` 通过；DreamLoom Web Vite 生产构建、Web 与服务端 `tsc --noEmit`、桌面端 `pnpm --filter @dreamloom/desktop build` 通过；Web 生产资源 `kernel.wasm` 与 Worker 哈希和 SDK 制品一致。

## 兼容性、部署与回滚

- SDK 制品：`vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-async.tgz` 大小 45,185,357 字节，SHA-256 `2059936929790c88c7108ad4f7dd55d1f612d6fdd6b2d058582d5187139154c1`，SHA-512 base64 `RBHVbzmT4OnJfI2hWqbbMO5ElzKGJRvCvjKqdJqyrZKSIdU9v+KkowIyWLUKPaw3MqhpwmxcU150LL3haA9BMQ==`。包内 `dist/collaboration.mjs` SHA-256 `b7954c6a563b6ade20b38d5faf61b7f00a3e4e1ce961769c17f3b42e286102b6`，`dist/scene/modeling/kernel.wasm` SHA-256 `fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11`，`dist/scene/modeling/modeling.worker.js` SHA-256 `d67e4e0fdb1c89b349b186ae73ab3ac6ba8e0c55c44340231331e03591e7960e`；`pnpm-lock.yaml` 使用同一 SHA-512 完整性值。隔离目录离线安装需显式声明匹配的 peer 依赖版本（`react 19.2.8`、`react-dom 19.2.8`、`three 0.187.0`、`@react-three/fiber 9.8.2`、`@types/react 19.2.18`、`@types/react-dom 19.2.4`）并使用已填充的 pnpm store，空 store 需先联网填充一次依赖；本轮在该条件下安装成功且安装后文件哈希与归档一致。
- 协议兼容：协议 3 场景保持旧版快照与协作开关路由，已通过 `stage-sharing.mts` 回归；协议 4 场景启用权威服务端、租约与修订号，已通过 `stage-protocol4.mts`、`p41-consistency.mts` 与 `p41-capabilities.mts`。激活后旧 PATCH、PUT、moves、协作切换均被拒绝，素材库中引用协议 4 场景的条目禁止 PUT 覆盖并返回 409 `ASSET_IN_USE`，封面写入带 `canWrite` 角色条件，旧版补丁文件不再由 pnpm 应用。
- 数据库迁移：协议 3 使用 `0056_stage_collaboration`，协议 4 使用 `0057_stage_authority`、`0058_stage_authority_archive`、`0059_stage_archived_versions`，全部为增量迁移；已应用迁移文件不改写。
- WASM 与 Worker：协议 4 需要 ABI 25 的 `kernel.wasm` 与 Worker 协议 26 配套。服务端优先读取 `DREAMLOOM_STAGE_KERNEL_PATH`，未设置时解析 `@dreamerbird/workbench/collaboration/kernel.wasm`；桌面端使用 `server-resources/stage-kernel.wasm`。部署时同步替换 Web 构建产物 `apps/web/dist/assets/kernel-*.wasm`、服务端依赖和桌面资源，避免混用旧 ABI。
- 资产存储：新上传会话使用对象存储前缀 `stage/uploads/<uploadId>/`，完成后写入 `stage/<blobId>` 并登记 `scene3d_blobs` 与 `scene3d_blob_grants`。部署回滚需保留已生成 blob 与授权表行，避免已引用资产变为不可见；取消或过期的上传会话由服务端清理。
- 回滚步骤：先停止新版本写入并备份数据库；将 Web 与管理端回退到上一版本静态资源，服务端回退到上一构建，保留 `0057` 至 `0059` 表与 blob 数据；若需要恢复旧版场景，使用协议 4 `versions` 与 `restore` 路由或数据库备份恢复。回滚期间禁止协议 4 写法与旧版 PATCH、PUT、moves 混写同一场景。整体版本回退时服务端、Web/桌面、Worker 与 `kernel.wasm` 必须一起回退。
- 风险：协议 4 大事务与上传会话的暂存元数据保存在服务端内存中，服务端重启后未完成的分片事务失效，客户端需重新提交；已提交回执与场景状态已持久化，可重放恢复。布局与样式文件名包含构建哈希，部署需整体替换 `apps/web/dist`。多实例部署需按 `dramaId + sceneId` 固定路由到单一权威进程。

## 尚未解决的问题

- Agent 入口缺少对象复制、文件导入、大模型上传、任意对象父子重挂、独立灯光属性与环境命令；这些能力在单人 Studio 或协作 Studio 已有实现。结构化 `updateMaterial` 已覆盖颜色、标量、五个贴图槽，Pipe `material` 仍限于受限材质参数。
- Scene Pipe 显式白名单未映射 `property`、`texture`、`parent`，Pipe 中相关调用继续按原错误语义拒绝；结构化 `updateMaterial` 可将贴图槽绑定到已有 `blobId`，不包含灯光属性或环境编辑。
- 多步 Pipe 执行语义在单人模式与协作模式不同：单人模式后续失败保留已完成步骤，协作模式转换后的编辑为一次权威事务，播放与导出作为提交后本地副作用执行；跨步骤回滚不由 Pipe 整体保证。
- 真实浏览器 E2E 已覆盖双用户快捷键撤销重做、结构菜单复制与父子重挂、材质覆盖与贴图绑定、内置 Mixamo rig 稀疏姿势后 FK/IK、65 条 Agent Pipe 原子提交与动作条/分量关键帧；尚未覆盖 Gizmo 拖拽、路径点/相机路径动画、动画混合/烘焙/精修/匹配、灯光与环境编辑、单机混合选区拆分及完整交互式骨骼操控器。
- Agent 结构化单次调用恰好 65 条并跨 64 阈值转分片的专项断言未见；现有证据为委托 256 条分片事务与浏览器 65 条 Agent Pipe 原子提交。单机 1000 条顺序编辑已由 `cameraAgent.test.ts` 覆盖。
- DreamBird 全量回归中 `modeling/runtime.test.ts` 的 `watchdog rejects queued work, a terminated worker cannot answer for a new session` 与 `modeling/commands.race.test.ts` 的 `a worker fault (timeout) blocks writes until a clean rebuild` 在 Jest 5000 ms 超时失败，单独重跑仍超时，属既有建模 Worker 时序基线；`t2Blender.test.ts` 5 项因未设置 `SCENE_REPORT_DIR/BLENDER_BIN` 条件跳过，本机 Blender 5.2.0 LTS 无头启动报 `metal_is_supported` 并 SIGSEGV（退出码 139）。
- 打包桌面端安装包的真实操作系统验收、跨平台发布与独立真实模型服务对话未在本环境执行；浏览器 Agent 验收经 Playwright `routeWebSocket` 桥接 `/stage-agent` 传输，页面所连服务端、临时数据库、成员校验、协议 4 权威与资产链路使用真实实现。
- 大文件上传未覆盖弱网或长断线条件的端到端续传；已覆盖缺失/损坏分片重试、摘要校验、取消清理、隔离、服务重启续传与长空闲后补传缺失分片。
- 任意合法 Geometry recipe 的最坏运行时间上界未以断言固定；当前通过受控语法、8192 字符、32 条语句、64 个组合 token、事务预算与 1000 条编辑 5 秒内测试限制资源使用。
