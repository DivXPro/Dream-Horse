# P4.1 编辑能力一致性补齐实现报告

## 概述

P4.1 的目标是让单人 Studio、协作 Studio、Agent 三种模式在执行同一类场景编辑时，经过同一套参数校验、权限与租约检查、事务执行、撤销重做以及持久化同步路径。本轮开发在 DreamBird Workbench SDK 内补齐协议 4 的通用领域能力，在 DreamLoom 内完成宿主路由、资产上传、分片事务传输、内置人物 rig 目录、真实服务端权威适配和测试接入。

两个仓库的基线分别为 DreamLoom `c0c9128a`、DreamBird `284347f5`。DreamBird 的修改已重新构建并打包为 `vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-async.tgz`，同时更新 `pnpm-lock.yaml` 完整性，宿主不再使用 `patches/@dreamerbird__workbench@2.10.0-rc.1.patch`。

## 开发前缺口与源码依据

| 需求 | 开发前问题 | 源码依据 | 影响 |
| --- | --- | --- | --- |
| P4.1-A 三模式编辑能力排查 | 能力判断依赖命令注册表，未覆盖未登记命令、直接状态写入与宿主侧转换 | `apps/web/src/stage/cameraAgent.ts`、`sharedCameraAgent.ts`、`apps/server/src/stage/authority/manager.ts`、`packages/workbench/src/scene/collaboration/domainPipe.ts` | 注册表存在但协作或 Agent 转换缺失的命令被误判为已支持 |
| P4.1-B 高级 Geometry Pipe 配方 | 协作事务写死 64 条操作，配方缺少有界校验，修改器链、烘焙与多来源布尔未全部进入权威路径 | `packages/workbench/src/scene/collaboration/domain.ts` 中 `edits.length <= 64`；`modeling/recipes.ts` 无 `validRecipeCode`；`domainModeling.ts` 缺少配方输入校验 | 复杂配方在协作或 Agent 下无法提交，或缺少统一资源与失败回滚语义 |
| P4.1-C 旧版复杂 Scene Pipe | 共享 Agent Pipe 转换器对未知工具直接拒绝，命令参数与旧执行器不完全一致 | `apps/web/src/stage/sharedCameraAgent.ts` 原 `rejectPipe`；`packages/workbench/src/scene/collaboration/domainPipe.ts` 缺少 `mirror_pose`、`action_fork`、IK 旋转目标、分量曲线参数 | 旧版脚本在协作态无法执行，`validatePipe` 与 `executePipe` 可能分歧 |
| P4.1-D 4 MiB 模型上传限制 | 模型导入按 4 MiB 内联字符串处理，协议请求体承载完整二进制，缺少独立分片上传与服务器授权引用 | `packages/workbench/src/scene/modeling/limits.ts` 中 `maxImportBytes = 4 * 1024 * 1024`；`importBytes.ts` 仅支持内联或 data 字段；`apps/server/src/routes/stageLibrary.ts` 原只有 multipart 整文件路由 | GLB、glTF、FBX 及关联资源超过 4 MiB 时无法导入，多人协作会重复传输完整二进制 |
| P4.1-E 64 条命令限制 | 领域层直接拒绝超过 64 条编辑，HTTP 层无分片事务暂存、整体校验与断线恢复 | `packages/workbench/src/scene/collaboration/domain.ts` 原 64 条校验；`packages/stage-runtime/src/index.ts` 原直接透传单次请求；`apps/server/src/routes/stageProtocol.ts` 原无 transactions 路由 | 大型批量操作无法提交，也无法保证原子性、整体撤销与幂等重试 |
| P4.1-F 混合元素选区拆分 | 选区只接受 `{mode, ids}` 单一类型；`joinMeshes` 与 `separateMesh` 的结果标记为独占且无 inverse，历史成为边界 | `packages/workbench/src/scene/collaboration/domainPipe.ts` 原选区校验；`domain.ts` 原 `reversibleSharedChange` 依赖 `inverse` 且排除 `exclusive`；`authority.ts` 原步骤无对象快照 | 顶点、边、面混合选区及多对象混合选择无法拆分，拆分后无法撤销重做 |
| P4.1-G 真实人物与 IK | 服务端缺少内置人物 rig 目录，共享 IK 缺少旋转目标与镜像姿势，真实人物回归只覆盖少量路径 | `apps/server/src/stage/authority/` 无 `builtinRigs.ts`；`packages/workbench/src/scene/collaboration/domainIK.ts` 无 `mirrorPose` 与旋转目标；`domainPipe.ts` 的 `ik` 仅支持位置目标 | 真实 Manny、Quinn、Mixamo 资产的 FK、IK、姿势键与动画编辑缺少权威验证 |
| P4.1-H 权限、并发与异常恢复 | 分片事务、独立模型上传与外部资产引用需要新的权限边界、角色校验、租约、幂等与重启恢复路径 | `apps/server/src/stage/authority/manager.ts`、`apps/server/src/stage/blobUploads.ts`、`apps/server/src/routes/stageLibrary.ts`、`stageProtocol.ts` | 新增批量与大型资产能力必须保持只读成员限制、成员身份、委托范围、修订号与持久化约束 |

## 实际修改内容

### DreamBird Workbench SDK

- 通用事务预算与回执：新增 `src/scene/collaboration/transactionLimits.ts`，定义单事务 1024 条命令、8 MiB 源文本、128 MiB 上传、每片 128 条与 1 MiB、最多 32 片；`domain.ts` 在 `applySharedEdits` 入口统一校验命令数量、源码大小与上传字节数。
- 协议与权威：`protocol.ts`、`shared.ts`、`authority.ts` 增加分片事务引用、外部资产摘要校验、幂等提交、回执查询与重启恢复；`authority.ts` 对 `reversibleObjects` 编辑记录对象行与 Placements 前后快照，支持 `joinMeshes` 与 `separateMesh` 的逆操作及摘要校验，并在 undo/redo 时重新执行权限、资源作用域和版本冲突检查。
- 几何与配方：`modeling/recipes.ts` 增加 `validRecipeCode`，限制 8192 字符、32 条语句、64 个组合 token，拒绝 NUL、脚本标签、模板插值与文件访问；`domainModeling.ts` 使用内核校验配方输入，`applyModifiers` 继续复用 WASM 建模内核完成修改器链求值、烘焙与可编辑网格转换。
- 多对象与选区：`domainPipe.ts` 接受 `{vertices, edges, faces}` 混合选区并保持唯一拓扑规则，`domain.ts` 将 `joinMeshes` 与 `separateMesh` 标记为可逆对象操作；`domainScene.ts` 增加批量读取缓存并复用 rig 推导。
- 旧版 Scene Pipe：`domainPipe.ts` 与 `domainAnimation.ts` 增加 `mirror_pose`、`action_fork`、`action_delete` 逆操作、IK 旋转目标与多目标格式、`componentCurves` 传递、`interpolation: 'default'` 等参数；`domain.ts` 为动作键编辑生成逆编辑，`forkAction` 支持共享动作隔离。
- 资产与 rig：`modeling/limits.ts` 增加 `maxModelAssetBytes = 128 MiB`；`importBytes.ts` 增加 `registerExternalAssetBytes`、`hasExternalAssetBytes`、`externalAssetBytes`，以内容摘要登记外部字节并限制保留缓存总量；`collaboration/rigCatalog.ts`、`domainAssets.ts`、`projectModels.ts`、`assetValidation.ts` 增加 GLB rig 推导缓存、外部模型导入水合与 `blob:` 引用校验；`modelCatalog.ts` 约束共享放置只接受目录模型或已验证项目导入。
- 宿主编辑权限：`modeling/commands.ts`、`meshObjects.ts`、`editable.ts`、`runtime.ts`、`poseMode/PoseModeRig.tsx`、`agent/editBridge.ts`、`agent/editCommands.ts`、`agent/runtime/poseSessionRuntime.ts` 等保留 Agent 租约下的只读成员授权路径，超时预算区分冷启动与复用 Worker，并在姿势会话切换时清理过期 Rig 句柄。

### DreamLoom 宿主

- 大型资产上传：新增 `apps/server/src/stage/blobUploads.ts`，实现 128 MiB 单文件上传会话、默认 4 MiB 分片、256 KiB 至 8 MiB 分片范围、最多 256 片、1 小时会话 TTL、单分片与整体 SHA-256 校验、分片幂等重试、内容寻址去重、取消与过期清理、按剧目与用户隔离、服务重启后 manifest 恢复。`apps/server/src/routes/stageLibrary.ts` 增加 `uploads` 的创建、状态、分片、完成与取消路由。
- 协议 4 外部资产：`apps/server/src/stage/authority/manager.ts` 增加 `loadExternalBlob`、`hydrateState`、`resolveEdit`，校验剧目授权表 `scene3dBlobGrants`、存储对象摘要与修订号，禁止 `blobId` 与内联 `upload` 混用，并在场景装载时水合外部资产。
- 大型批量事务：`apps/server/src/stage/authority/manager.ts` 增加 `stageBegin`、`stageChunk`、`stageStatus`、`stageCancel` 与 `completeStage`，校验分片摘要、整体摘要、编辑数量、源文本预算、会话绑定、角色、委托操作范围与资源范围、过期与取消清理、幂等分片重试及重启后的回执重放。`apps/server/src/routes/stageProtocol.ts` 注册 transactions 相关路由并保持小请求体限制。
- 客户端分片传输：`packages/stage-runtime/src/index.ts` 在 64 条命令或 512 KiB 以内直接提交，更大请求转为分片事务；分片失败时取消暂存资源，HTTP 错误映射到 `DENIED`、`LOCKED`、`INVALID`、`CONFLICT`。`apps/web/src/stage/stageBlobUpload.ts` 实现浏览器端分片上传、哈希校验、可重试与取消；`httpLibrarySource.ts` 对超过 4 MiB 的资产切换到分片上传。
- 真实人物 rig：`apps/server/src/stage/authority/builtinRigs.ts` 内嵌 `dreamhorse-mannequin-manny-mixamo`、`dreamhorse-mannequin-quinn-mixamo`、`dreamhorse-mannequin-manny`、`dreamhorse-mannequin-quinn` 四套真实骨骼 rig；`manager.ts` 与 `catalog.ts` 在协议 4 装载时注入内置 rig，支持真实资产 FK、IK、镜像、姿势预设与姿势键。
- Agent 与 Scene Pipe：`apps/web/src/stage/sharedCameraAgent.ts`、`sharedAgentActions.ts`、`sharedAgentModeling.ts`、`cameraAgent.ts` 补齐旧版 Scene Pipe 计划与执行转换，覆盖多步骤命令、对象与变量绑定、跨对象引用、上下文约束、几何创建与编辑、网格合并拆分切割、动画与运动工具、摄像机与路径、姿势与 IK 旋转目标、时间轴播放定位、材质纹理资产操作；保留 `validatePipe` 无持久化副作用与 `executePipe` 相同计划流程。
- 宿主包与锁文件：`apps/server`、`apps/web` 增加 `@dreamerbird/threeik` 依赖，`packages/script-core/src/camera-agent.ts` 扩展 `pipePlan` 的 `features` 字段；根 `package.json` 移除旧 workbench 补丁声明，`pnpm-lock.yaml` 更新新 tarball 完整性。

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
- 宿主权限与持久化位于 DreamLoom。`createStageManager` 为每个场景串行化写入，维护会话绑定、角色判断、租约 fence、修订号、委托授权与撤销，持久化前重新执行成员写入条件。
- 几何计算统一使用 Workbench WASM 内核。协议 4 服务端通过 `@dreamerbird/workbench/collaboration/kernel.wasm` 或 `DREAMLOOM_STAGE_KERNEL_PATH` 加载 ABI 25 内核，客户端、Agent 和服务端共享同一套配方、修改器与拓扑实现。
- 资产分为内联小资源与独立内容寻址 blob。大型模型经上传会话进入对象存储，协议 4 仅携带 `blobId` 与摘要，服务端按剧目授权表校验可见性并登记缓存，避免每次协作提交重复传输完整二进制。
- 批量事务保持逻辑原子性。客户端把大请求拆成带摘要的分片，服务端暂存全部片段并在提交时按顺序组装为一个 `SharedIntent`，权威服务端只生成一个修订号、一条历史步骤和一组撤销重做记录；任一片失败或摘要不一致时取消暂存，不产生持久化中间状态。

## 三模式能力对照

完整的逐项矩阵、判定口径与实现证据见 `docs/p4-1-capability-matrix.md`。下表按要求列出口径一致的能力摘要，其中持久化操作进入权威记录，本地视图操作只影响当前客户端，受限操作受权限、租约、委托范围或资源预算约束。

| 编辑功能 | 单人 | 协作 | Agent | 实现位置 | 测试证据 | 剩余缺口 |
| --- | --- | --- | --- | --- | --- | --- |
| 工具栏、菜单及快捷键 | 支持（持久化与本地视图） | 支持（持久化与本地视图） | 通过 Agent 命令覆盖等效持久化编辑 | `packages/workbench/src/scene` UI、`apps/web/src/stage/mountStageStudio.tsx` | Workbench UI 测试、`apps/web/src/stage` 测试 | 无 |
| 视口、Gizmo、拖拽及属性面板 | 支持 | 支持 | Agent 通过 `inspectContext` 观察并用命令编辑，无指针 Gizmo | `WorkbenchViewport.tsx`、`cameraAgent.ts`、`sharedCameraAgent.ts` | Web stage 191 项测试、Workbench 场景测试 | 指针式 Gizmo 交互不属于 Agent 入口 |
| 大纲树、分组及父子关系 | 支持 | 支持 | 支持 | `domainStructure.ts`、`domainParent`、`sharedCameraAgent.ts` | SDK domain 测试、`sharedCameraAgent.test.ts` | 无 |
| 模型创建、导入、复制、删除 | 支持 | 支持（含外部 blob 引用） | 支持 | `domainAssets.ts`、`projectModels.ts`、`manager.ts`、`sharedCameraAgent.ts` | `stage-model-blobs.test.ts`、`stage-blob-uploads.test.ts`、`p41-consistency.mts` | 单文件上限 128 MiB |
| 几何建模与拓扑编辑 | 支持 | 支持 | 支持 | `domainModeling.ts`、`domainPipe.ts`、`domain.ts` | `p41BatchGeometry.test.ts` 14 项、`sharedAgentModeling.test.ts`、`p41-consistency.mts` | 无 |
| 修改器及 Geometry Pipe | 支持 | 支持（受控配方、多来源布尔、烘焙重编辑） | 支持 | `modeling/recipes.ts`、`domainModeling.ts`、`sharedCameraAgent.ts` | `p41BatchGeometry.test.ts`、`sharedCameraAgent.test.ts` | 配方语法限制为受控内核表达式，不执行任意 JavaScript |
| 材质、纹理、灯光及环境 | 支持 | 支持 | 材质纹理经命令，灯光环境经 Scene Pipe | `domainTexture.ts`、`domainPipe.ts`、`sharedCameraAgent.ts` | `domainTexture.test.ts`、`sharedCameraAgent.test.ts` | 独立灯光环境 Agent 命令由 Pipe 覆盖 |
| 摄像机及路径 | 支持 | 支持 | 支持 | `domainCamera.ts`、`domainPath.ts`、`sharedCameraAgent.ts` | `sharedCameraAgent.test.ts`、`stage-protocol4.mts` | 无 |
| 骨骼、姿势、FK、IK | 支持 | 支持（真实 rig、位置与旋转目标、镜像） | 支持 | `domainIK.ts`、`rigCatalog.ts`、`builtinRigs.ts`、`sharedCameraAgent.ts` | `p41RigAndIk.test.ts`、`stage-real-rig.integration.test.ts` 5 项 | 关节限制仅单人模式生效，协作 IK 明确拒绝 `limits` 参数 |
| 动画、混合器及时间轴 | 支持 | 支持 | 支持 | `domainAnimation.ts`、`domainSequence.ts`、`sharedCameraAgent.ts` | `sharedCameraAgent.test.ts`、`stage-real-rig.integration.test.ts` | 无 |
| 关键帧及曲线 | 支持 | 支持（含分量曲线、多键事务、动作分叉） | 支持 | `domainAnimation.ts`、`domainSequence.ts`、`sharedAgentActions.ts` | `p41ActionHistory.test.ts`、`sharedCameraAgent.test.ts`、`stage-real-rig.integration.test.ts` | 无 |
| 撤销、重做和冲突恢复 | 支持 | 支持（含混合拓扑拆分与分片事务） | 支持（Agent 编辑进入历史） | `authority.ts`、`manager.ts`、`stage-runtime/index.ts` | `authority.test.ts`、`p41BatchGeometry.test.ts`、`stage-batch-transactions.test.ts` | 无 |
| Agent 命令及 Scene Pipe | 支持 | 支持 | 支持 | `sharedCameraAgent.ts`、`sharedAgentActions.ts`、`domainPipe.ts` | `sharedCameraAgent.test.ts`、`cameraAgent.test.ts`、协议 4 浏览器回归 | 未列入旧执行器的脚本工具继续按原错误语义拒绝 |
| Web、桌面端及后台 Agent 入口 | 支持 | 支持 | 支持；打包桌面端真实模型对话未在本环境验收 | `cameraAgent.ts`、`apps/desktop/src/camera-agent`、`apps/agent-service` | Web 全量 2089 项、桌面 204 项、Agent 服务 29 项 | 打包桌面 E2E 与真实模型服务对话未执行 |

## 新增与修改的测试

### DreamBird

- 新增 `packages/workbench/src/scene/collaboration/p41BatchGeometry.test.ts`：65/256/1000 条命令原子事务与撤销重做、部分失败回滚、目录模型约束、源码与上传预算、重启历史恢复、混合元素选区组织为同一拓扑规则、多对象混合选区拆分与过期 ID 拒绝、配方修改器链确定性求值、烘焙后继续拓扑编辑、多来源布尔与冻结、跨对象资源读取。
- 新增 `packages/workbench/src/scene/collaboration/p41ActionHistory.test.ts`：动作键添加、更新、移动、删除的逆操作与重开恢复，删除最后关键帧后的通道重建，动作分叉隔离共享片段及其撤销，非法分叉载荷不留状态。
- 新增 `packages/workbench/src/scene/collaboration/p41RigAndIk.test.ts`：Mixamo 与 UE 命名 rig 推导、非人物骨架保留、缓存复用与隔离、镜像姿势撤销重做与重启恢复、非法镜像方向拒绝、旋转目标与 fullbody 多目标 IK、目录模型与旧场景权威 rig 注入、模型替换后 rig 更新。
- 修改 DreamBird 现有协作、模型、姿势与 Agent 测试对应的源码后，完整场景模块测试覆盖 305 个测试文件；其中 `t2Blender.test.ts` 依赖外部 Blender 可执行文件，在缺少 `blender` 的 PATH 下按既有条件跳过 5 项。

### DreamLoom

- 新增 `apps/server/test/stage-batch-transactions.test.ts`：65/256/1000 条分片 HTTP 原子事务、整体撤销重做、部分失败无残留、摘要不匹配与重放竞争、源码与数量预算、会话与角色隔离、取消与过期清理、丢失响应后的重启回执重放、委托操作范围与资源范围及撤销校验。
- 新增 `apps/server/test/stage-blob-uploads.test.ts`：缺失与损坏分片重试、整体摘要、内容寻址去重、损坏完成拒绝与取消清理、剧目用户角色隔离、服务重启后续传、5/20/50 MiB 分片上传。
- 新增 `apps/server/test/stage-model-blobs.test.ts`：协议 4 以稳定 `blobId` 导入 5/20/50 MiB 模型、重启与撤销重做后保持引用、跨剧目与无授权外部资产拒绝。
- 新增 `apps/server/test/stage-real-rig.integration.test.ts`（共 5 项）：内置 Manny/Quinn/Mixamo 真实 rig 的 FK、IK、镜像、并发、撤销与重启恢复，多根旧版人物本地与 fullbody IK，旧场景激活注入 rig，预设与自定义姿势、指定时间 `pose_key`、人机交替编辑与恢复，动画片段登记、混合层、分量曲线、多选关键帧同事务移动与重启恢复。
- 扩展 `apps/web/src/stage/sharedCameraAgent.test.ts`：Scene Pipe 动作键与曲线、IK 旋转与 fullbody、运动工具显式 gate、`bake_motion`、`refine_action` 分叉与撤销、`match_motion`、`display_path` 校验、接触与待定姿势、`ik_contact` 补点采样、`follow` 路径键绑定等 11 项。
- 新增 `apps/web/e2e/p41-consistency.mts`：真实临时服务端、临时数据库与两个独立 Chromium 用户上下文，覆盖单人持久化、协议 4 双用户协作撤销重做、Agent Pipe 创建对象、自定义 Geometry Pipe 与混合拓扑拆分、超过 5 MiB 的 GLB 分片上传与双方可见性、1000 条编辑分片事务提交及刷新收敛。
- 修改 `apps/server/test/stage-protocol.integration.test.ts` 的响应错误语义断言；其余服务端、Web、桌面端、Agent 服务、Agent Runtime、Script Core 与 Stage Runtime 测试随实现更新。

## 测试与验证摘要

完整命令、原始结果、失败记录与性能数据见 `docs/p4-1-acceptance-report.md`。本轮实际执行的关键入口包括 DreamBird Workbench 场景模块 Jest 回归、DreamLoom 服务端 121 个测试文件、Web 210 个测试文件、桌面端 22 个测试文件、Agent 服务、Agent Runtime、Script Core、Stage Runtime、各包类型检查与生产构建、3 个真实浏览器脚本、WASM 与 Worker 资源哈希核对，以及仅含 vendor tarball 的隔离离线安装验证。

## 兼容性、部署与回滚

- SDK 制品：`vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-async.tgz` 大小 45,179,862 字节，SHA-256 `e99aa2d6b82b31cf312ab0f50792c68c3396874a03434a864d83028750d4096d`，包内 `dist/collaboration.mjs` SHA-256 `6cf176fc987607324ead2c52b3188bea772e03e1e96a74d821540ca168695d5d`，`dist/scene/modeling/kernel.wasm` SHA-256 `fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11`；`pnpm-lock.yaml` 使用同一完整性值。仅声明 vendor tarball 的隔离目录执行 `pnpm install --offline --frozen-lockfile --ignore-workspace --ignore-scripts` 可复现安装并得到一致哈希。
- 协议兼容：协议 3 场景保持旧版快照与协作开关路由，已通过 `stage-sharing.mts` 回归；协议 4 场景启用权威服务端、租约与修订号，已通过 `stage-protocol4.mts` 与 `p41-consistency.mts`。旧版补丁文件不再由 pnpm 应用，避免构建产物与源码分叉。
- 数据库迁移：协议 3 使用 `0056_stage_collaboration`，协议 4 使用 `0057_stage_authority`、`0058_stage_authority_archive`、`0059_stage_archived_versions`，全部为增量迁移；已应用迁移文件不改写。
- WASM 与 Worker：协议 4 需要 ABI 25 的 `kernel.wasm` 与 Worker 协议 26 配套。服务端优先读取 `DREAMLOOM_STAGE_KERNEL_PATH`，未设置时解析 `@dreamerbird/workbench/collaboration/kernel.wasm`；桌面端使用 `server-resources/stage-kernel.wasm`。部署时同步替换 Web 构建产物 `apps/web/dist/assets/kernel-*.wasm`、服务端依赖和桌面资源，避免混用旧 ABI。
- 资产存储：新上传会话使用对象存储前缀 `stage/uploads/<uploadId>/`，完成后写入 `stage/<blobId>` 并登记 `scene3d_blobs` 与 `scene3d_blob_grants`。部署回滚需保留已生成 blob 与授权表行，避免已引用资产变为不可见；取消或过期的上传会话由服务端清理。
- 回滚步骤：先停止新版本写入并备份数据库；将 Web 与管理端回退到上一版本静态资源，服务端回退到上一构建，保留 `0057` 至 `0059` 表与 blob 数据；若需要恢复旧版场景，使用协议 4 `versions` 与 `restore` 路由或数据库备份恢复。回滚期间禁止协议 4 写法与旧版 PATCH、PUT、moves 混写同一场景。
- 风险：协议 4 大事务与上传会话的暂存元数据保存在服务端内存中，服务端重启后未完成的分片事务失效，客户端需重新提交；已提交回执与场景状态已持久化，可重放恢复。布局与样式文件名包含构建哈希，部署需整体替换 `apps/web/dist`。

## 尚未解决的问题

- Agent 入口缺少对象复制、文件导入、大模型上传、任意对象父子重挂、纹理槽以及独立灯光与环境命令；这些能力在单人 Studio 或协作 Studio 已有实现，Agent 当前通过其他命令或 Scene Pipe 覆盖的范围见能力矩阵。
- 共享结构化路由 `placeModel`、`placePrimitive`、`deleteObject`、`createGroup`、`updateGroup`、`deleteGroup`、`applyPose`、`applyCustomPose`、`adjustPose`，部分轨道、混合、根运动路由，以及 `bindPath`、`insertPathClip`、`updatePathClip`、`removePathClip` 未见独立断言；单机分发、领域测试或 Pipe 测试覆盖了对应能力，共享结构化入口的断言仍需补齐。
- `sharedCameraAgent.ts` 的完整 Scene Pipe `material` 共享提交缺少独立断言；材质共享路径由领域测试覆盖。
- 浏览器 E2E 未覆盖骨骼与 IK 编辑、动画混合器、烘焙、精修、匹配、关键帧曲线以及单机混合选区的独立浏览器场景；上述路径由真实服务端协议 4 集成测试、真实 rig 测试、领域测试与组件测试覆盖。
- Agent 触发超过 64 条命令并由客户端自动转分片的专门断言缺失；服务端分片委托约束与真实浏览器 1000 条提交分别由 `stage-batch-transactions.test.ts`、`p41-consistency.mts` 覆盖，单机 1000 条规模也无独立断言。
- 大文件上传未覆盖弱网或长断线条件的端到端续传；已覆盖缺失/损坏分片重试、取消清理与服务重启后续传。单机模式 5/20/50 MiB 分片上传无专项断言，大文件测试位于服务端、协议 4 与浏览器协作路径。
- 服务端全量测试中的既有失败 `apps/server/test/canvas-workspace.test.ts:150` 与本次修改文件无关：`POST /api/dramas/:dramaId/scenes3d` 返回 `{ scene }`，同文件间隔请求的 `GET` 返回 `{ scene, protocol, collaboration, canEdit }`，测试以全对象相等断言两者。该接口契约差异位于基线 `c0c9128a`，本轮未修改该路由与测试，需单独确定兼容策略后修复。
- DreamBird `t2Blender.test.ts` 的 5 项 Blender 对照测试在当前环境跳过，原因在于测试 PATH 中没有 `blender` 可执行文件；项目渲染器自身的相关场景测试已通过。
- 打包桌面端安装包的真实操作系统验收、真实模型服务对话与本地大模型长会话交互未在本环境执行；Agent 浏览器验收使用 Playwright 对 `/stage-agent` WebSocket 的测试桥接，页面所连服务端、临时数据库、成员校验、协议 4 权威与资产链路均使用真实实现。
- 旧版脚本中未被 Scene Pipe 执行器登记的工具继续按原错误语义拒绝，未进行静默转换或忽略；具体工具列表与校验路径见 `sharedCameraAgent.ts` 与 `domainPipe.ts`。
