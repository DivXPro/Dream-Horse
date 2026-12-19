# P4.1 编辑能力一致性补齐验收报告

## 验收环境与方法

- 环境：macOS，Node 24（`PATH=/opt/homebrew/opt/node@24/bin:$PATH`），pnpm 10，Chromium 与 Google Chrome；DreamLoom 工作目录 `/Users/huhui/Projects/DreamLoom`，DreamBird 工作目录 `/Users/huhui/Projects/theatre`。
- 基线：DreamLoom `c0c9128a`，DreamBird `284347f5`。所有结果基于当前工作区代码、重新构建的 DreamBird Workbench 与重新安装的 DreamLoom 依赖。
- 测试类型：领域与权威单元测试、真实协议 4 服务端与临时 SQLite 集成测试、真实 WASM 内核测试、Web 组件测试、桌面进程与 IPC 测试、真实临时服务端与双 Chromium 用户上下文的浏览器端到端脚本、类型检查、生产构建、资源哈希核对及隔离离线安装。
- 数据库与临时文件：服务端测试通过 `scripts/with-temp-dir.mjs` 在独立临时目录创建真实临时数据库与对象存储；场景恢复通过临时目录中的实际服务端进程验证。

## 三模式一致性对比口径

三种模式的等价操作以持久化场景状态为最终比较对象。比较覆盖对象键与层级、UID、位置旋转缩放、建模文档与参数、稳定顶点/边/面 ID、UV/法线/材质/顶点色、修改器链、动画轨道与动作、关键帧与分量曲线、骨骼绑定与姿势值、资产 `blobId` 与摘要、撤销重做后的状态以及保存重开后的状态。业务字段中的对象键、稳定 ID、资产摘要与曲线值全部保留参与比较。

明确排除的非业务差异：

- 会话标识、演员会话派生 ID、请求 ID、上传会话 ID、连接 ID 与临时随机 UUID（仅当未成为持久引用时）。
- 时间戳：`createdAt`、`updatedAt`、`expiresAt`、租约时间、心跳时间与日志时间。
- 服务端运行元数据：监听端口、临时目录路径、数据库文件路径、进程 ID、日志文本与构建时间。
- 模式切换信封字段：`protocol`、`collaboration`、`canEdit`、顶层 `revision`、`incarnation` 与历史步骤序号；这些字段反映模式激活与并发代次，撤销重做与重开后的业务状态仍按上述持久化字段比较。
- 当同一数值经 WASM `float32` 存储后再序列化时，颜色等分量允许 `1e-6` 数值容差；位置、拓扑 ID、曲线结构、对象引用与资产摘要按严格相等比较。

上述口径下，单人本地编辑总线与协作权威共用 `applySharedEdits`、`validateEdit` 与历史步骤；DreamBird `p41BatchGeometry.test.ts` 直接比较本地总线提交前后与撤销/重做后的持久化状态严格相等，并验证共享权威事务的原子历史与重启恢复。DreamLoom `p41-consistency.mts` 从同一初始场景出发，经真实浏览器验证单人属性编辑持久化、激活协议 4 后双用户状态收敛、协作撤销重做、Agent Pipe 创建对象、自定义 Geometry Pipe 与混合拓扑拆分、大模型双用户可见、1000 条分片事务提交与刷新重开一致。

## 实际执行命令与结果

### 1. DreamBird SDK 回归

```sh
cd /Users/huhui/Projects/theatre
PATH=/opt/homebrew/opt/node@24/bin:$PATH node node_modules/jest/bin/jest.js \
  packages/workbench/src/scene --maxWorkers=4 \
  --modulePathIgnorePatterns='/(\.worktrees|\.claude)/'
```

结果：并行执行的日志记录 303 个测试文件 `PASS`，无 `FAIL`；该并行进程在输出最后两个文件前未退出，终止后单独复测剩余文件：

```sh
PATH=/opt/homebrew/opt/node@24/bin:$PATH node node_modules/jest/bin/jest.js \
  packages/workbench/src/scene/modeling/repeat.test.ts --runInBand \
  --modulePathIgnorePatterns='/(\.worktrees|\.claude)/'
# Test Suites: 1 passed, 1 total
# Tests: 15 passed, 15 total

PATH=/opt/homebrew/opt/node@24/bin:$PATH node node_modules/jest/bin/jest.js \
  packages/workbench/src/scene/animationTools/t2Blender.test.ts --runInBand \
  --modulePathIgnorePatterns='/(\.worktrees|\.claude)/'
# Test Suites: 1 skipped, 0 of 1 total
# Tests: 5 skipped, 5 total（当前 PATH 无 blender 可执行文件，按既有条件跳过）
```

本轮重点新增测试单独执行结果：

```sh
PATH=/opt/homebrew/opt/node@24/bin:$PATH node node_modules/jest/bin/jest.js \
  packages/workbench/src/scene/collaboration/p41BatchGeometry.test.ts --runInBand \
  --modulePathIgnorePatterns='/(\.worktrees|\.claude)/'
# Test Suites: 1 passed, 1 total
# Tests: 14 passed, 14 total
```

类型检查与构建：

```sh
cd /Users/huhui/Projects/theatre
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamerbird/workbench typecheck
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamerbird/workbench build
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --dir packages/workbench pack \
  --pack-destination /private/tmp/p41pack9
```

结果：类型检查、生产构建与打包均退出码 0。

### 2. DreamLoom 包级与专项测试

```sh
cd /Users/huhui/Projects/DreamLoom/apps/server
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run \
  test/stage-batch-transactions.test.ts \
  test/stage-model-blobs.test.ts \
  test/stage-blob-uploads.test.ts \
  test/stage-real-rig.integration.test.ts \
  test/stage-protocol.integration.test.ts
```

结果：`5 passed (5)` 文件，`35 passed (35)` 测试，耗时 15.07 秒。

```sh
cd /Users/huhui/Projects/DreamLoom/apps/web
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run src/stage
```

结果：`24 passed (24)` 文件，`191 passed (191)` 测试，耗时 7.56 秒；最终 SDK 刷新后复测通过。

各包完整测试结果：

```sh
cd /Users/huhui/Projects/DreamLoom
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/stage-runtime test
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/script-core test
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/agent-service test
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/agent-runtime test
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/desktop test
```

| 包 | 测试文件结果 | 测试项结果 |
| --- | --- | --- |
| `@dreamloom/stage-runtime` | 1 passed | 4 passed |
| `@dreamloom/script-core` | 46 passed | 436 passed |
| `@dreamloom/agent-service` | 1 passed, 1 skipped | 29 passed, 1 skipped |
| `@dreamloom/agent-runtime` | 13 passed | 119 passed |
| `@dreamloom/desktop` | 21 passed, 1 skipped | 204 passed, 1 skipped |

### 3. DreamLoom 服务端完整测试

```sh
cd /Users/huhui/Projects/DreamLoom/apps/server
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run
```

结果：`120 passed | 1 failed (121)` 文件，`1378 passed | 1 failed (1379)` 测试，耗时 23.89 秒。失败记录见下文。

### 4. DreamLoom Web 完整测试

```sh
cd /Users/huhui/Projects/DreamLoom/apps/web
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run
```

结果：`209 passed | 1 skipped (210)` 文件，`2089 passed | 1 skipped (2090)` 测试，耗时 71.44 秒，退出码 0。

### 5. 类型检查与生产构建

```sh
cd /Users/huhui/Projects/DreamLoom
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm lint
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm build
```

结果：`pnpm lint` 12/12 任务成功（8 项缓存命中，耗时 24.93 秒）；`pnpm build` 15/15 任务成功（7 项缓存命中，耗时 40.98 秒），包含 Web Vite 生产构建、服务端与各包 `tsc --noEmit`、桌面端主进程与 Worker 打包。构建仅有 Vite 大 chunk 提示与 `no output files found` 的 turbo 输出声明提示，退出码 0。

### 6. WASM 与 Worker 生产资源

```sh
cd /Users/huhui/Projects/DreamLoom
find apps/web/dist -name 'kernel-*.wasm' -exec shasum -a 256 {} +
D=$(find node_modules/.pnpm -maxdepth 1 -type d -name '@dreamerbird+workbench*' | head -1)/node_modules/@dreamerbird/workbench
find "$D/dist" \( -name 'kernel.wasm' -o -name 'modeling.worker*' -o -name 'collaboration.mjs' \) -maxdepth 5 -exec shasum -a 256 {} +
```

核对结果：

- Web 生产资源 `apps/web/dist/assets/kernel-C9ICga7G.wasm`、DreamBird 构建 `packages/workbench/dist/scene/modeling/kernel.wasm` 与锁文件安装后的 `dist/scene/modeling/kernel.wasm` 的 SHA-256 均为 `fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11`。
- `collaboration.mjs` SHA-256 为 `6cf176fc987607324ead2c52b3188bea772e03e1e96a74d821540ca168695d5d`，tarball、DreamBird 构建与锁文件安装一致。
- `modeling.worker.js` SHA-256 为 `d67e4e0fdb1c89b349b186ae73ab3ac6ba8e0c55c44340231331e03591e7960e`，工作区协议常量为 `modelingWorkerProtocol = 26`。
- `kernel.js` 中建模 Worker 协议为 26，内核为 ABI 25；服务端通过 `DREAMLOOM_STAGE_KERNEL_PATH` 或安装包解析同一 `kernel.wasm`。

### 7. SDK 独立安装与锁文件

DreamLoom 根 `package.json` 与 `pnpm-lock.yaml` 引用本地 vendor tarball：

- 文件：`vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-async.tgz`
- 大小：45,179,862 字节
- SHA-256：`e99aa2d6b82b31cf312ab0f50792c68c3396874a03434a864d83028750d4096d`
- SHA-512 base64 完整性：`FAk93hS90tYz2QiEVdfHz8HtJulDhEQr2fnK3G7Dqcr6eaB6G4L6sghx0T1qHVlvzmWmifUrnYTdPLMloNR/DQ==`

在仅声明五个 vendor tarball 的隔离临时目录执行 `pnpm install --offline --frozen-lockfile --ignore-workspace --ignore-scripts` 成功，安装后的 `collaboration.mjs` 与 `kernel.wasm` 哈希与归档一致。DreamLoom 工作区本身执行 `pnpm install --frozen-lockfile --offline` 后，`node_modules/.pnpm/lock.yaml` 中的 integrity 与 `pnpm-lock.yaml` 一致，安装目录的 `collaboration.mjs` 哈希为新值。

### 8. 浏览器端到端回归

```sh
cd /Users/huhui/Projects/DreamLoom
export PATH=/opt/homebrew/opt/node@24/bin:$PATH
export CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs \
  --conditions=development apps/web/e2e/stage-sharing.mts
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs \
  --conditions=development apps/web/e2e/stage-protocol4.mts
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs \
  --conditions=development apps/web/e2e/p41-consistency.mts
```

结果：三个脚本均实际执行完成，进程退出码均为 `0`。

- `stage-sharing.mts`（旧协议 3）：覆盖协作开关、双人移动、412 冲突、草稿保留与放弃、丢失确认后的幂等键重放、丢失版本通知后的追赶与撤销、离线提交与重连、画布连接保持。
- `stage-protocol4.mts`（协议 4）：覆盖双用户加入、协作撤销重做、Camera Agent 命令、修订冲突、Scene Pipe 创建对象、结构重命名，以及激活后旧 PATCH、PUT、moves 路径不再写入。
- `p41-consistency.mts`（协议 4.1 专项）：真实临时服务端与临时数据库、两个独立 Chromium 上下文；单人编辑持久化后激活协议 4，双用户协同撤销重做收敛，Agent Pipe 创建 `AgentBlock`，Geometry Pipe 生成模型并按顶点/边/面稳定 ID 混合拆分，生成 8,393,291 字节 GLB 经分片上传并完成内容寻址存储，双用户可见且摘要校验一致，1000 条编辑分片事务提交后刷新页面并重开仍显示属性值 1000，`Batch` 位置为 `{x: 1000, y: 0, z: 0}`，页面无错误。

Agent 浏览器验收边界：`stage-protocol4.mts` 与 `p41-consistency.mts` 使用 Playwright `page.routeWebSocket` 桥接 `/api/dramas/:dramaId/stage-agent` 的 Agent WebSocket 传输。页面连接的临时服务端、SQLite 数据库、认证与剧目成员校验、服务端授权、协议 4 权威、租约与资产上传均使用真实实现；桥接只替代 Agent 传输通道，独立真实模型对话服务未在本环境验收。

## 性能数据

以下数据来自 2026-12-19 当前机器实际测试日志，单位为毫秒；包含临时 SQLite 与本地 HTTP 往返开销，用作同环境回归对照，不构成 SLA。

| 场景 | 观测耗时 | 来源 |
| --- | --- | --- |
| 65 条编辑原子事务与撤销重做（SDK 权威） | 112 ms | `p41BatchGeometry.test.ts` |
| 256 条编辑原子事务与撤销重做（SDK 权威） | 283 ms | `p41BatchGeometry.test.ts` |
| 1000 条编辑原子事务与撤销重做（SDK 权威） | 1026 ms | `p41BatchGeometry.test.ts` |
| 持久化大事务服务重启后历史恢复（SDK） | 177 ms | `p41BatchGeometry.test.ts` |
| 镜像、线性阵列、recipe 修改器链确定性求值与烘焙重编辑 | 34 ms | `p41BatchGeometry.test.ts` |
| 多对象混合选区拆分、回滚与撤销重做 | 19 ms | `p41BatchGeometry.test.ts` |
| 65 条编辑经分片 HTTP 提交为单修订并撤销重做 | 276 ms | `stage-batch-transactions.test.ts` |
| 256 条编辑经分片 HTTP 提交为单修订并撤销重做 | 167 ms | `stage-batch-transactions.test.ts` |
| 1000 条编辑经分片 HTTP 提交为单修订并撤销重做 | 209 ms | `stage-batch-transactions.test.ts` |
| 源文本与编辑数量超预算的暂存请求拒绝 | 367 ms | `stage-batch-transactions.test.ts` |
| 缺失与损坏分片重试、整体摘要校验与去重 | 57 ms | `stage-blob-uploads.test.ts` |
| 5 MiB 分片上传（默认 4 MiB 分片） | 34 ms | `stage-blob-uploads.test.ts` |
| 20 MiB 分片上传（默认 4 MiB 分片） | 132 ms | `stage-blob-uploads.test.ts` |
| 50 MiB 分片上传（默认 4 MiB 分片） | 253 ms | `stage-blob-uploads.test.ts` |
| 5 MiB 模型以稳定 `blobId` 导入并重开撤销重做 | 1332 ms | `stage-model-blobs.test.ts` |
| 20 MiB 模型协议 4 独立引用导入（无内联字节） | 3151 ms | `stage-model-blobs.test.ts` |
| 50 MiB 模型协议 4 独立引用导入（无内联字节） | 7682 ms | `stage-model-blobs.test.ts` |
| DreamLoom Web 全量 210 文件 2090 项 | 71.44 s | Web 完整测试 |
| DreamLoom 服务端全量 121 文件 1379 项 | 23.89 s | 服务端完整测试 |
| DreamLoom `pnpm build`（15 任务，含缓存） | 40.98 s | 生产构建 |

浏览器 `p41-consistency.mts` 中，大于 5 MiB 的 GLB 实际缓冲长度为 8,393,291 字节，脚本完成后服务端下载原始载荷大于 5 MiB 且 SHA-256 与 `uploadedBlobId` 一致；1000 条编辑经 HTTP 分片事务提交并刷新后持久化属性为 1000。

## 失败记录与修复

1. `packages/workbench/src/scene/collaboration/p41BatchGeometry.test.ts` 初次运行有 2 项失败：测试夹具用错对象键大小写、修改器测试使用了不符合 `opN` 约束的 effect ID，以及断言未按 float32 颜色精度、资源读取集合与实际顺序编写。生产实现未发生回退，修正测试夹具与断言后 14 项全部通过。
2. 新 SDK 重新打包后，`apps/web/src/stage/poseIkModes.test.ts` 的“switching characters drops stale IK handles before a rig unmounts”失败。定位发现旧 `patches/@dreamerbird__workbench@2.10.0-rc.1.patch` 中 `poseSessionRuntime` 在会话切换时删除过期 Rig 句柄的修复未迁移到 DreamBird 源码；已在 `packages/workbench/src/scene/agent/runtime/poseSessionRuntime.ts` 的 `onPoseSessionChange` 回调补回该清理，重新构建、打包、更新 `pnpm-lock.yaml` 完整性并刷新安装。复测 Web `src/stage` 24 文件 191 项全部通过，随后 Web 全量 209 文件 2089 项通过。
3. 服务端全量测试唯一失败 `apps/server/test/canvas-workspace.test.ts:150`：既有用例断言 `GET /api/dramas/:dramaId/scenes3d/:sceneId` 的响应与创建接口 `POST` 的响应完全相等，实际 `GET` 返回包含 `protocol`、`collaboration`、`canEdit` 三个顶层字段，`POST` 只返回 `{scene}`。涉及路由与测试文件均未在本轮修改，该接口契约差异存在于基线 `c0c9128a`；本轮保留现状并记录为待单独修复的基线问题。
4. DreamBird 场景模块 4 并发完整执行在输出 303 个 `PASS` 后未退出到汇总阶段，单独复测未完成的两个文件：`repeat.test.ts` 15 项通过，`t2Blender.test.ts` 因 PATH 缺少 `blender` 按既有条件跳过 5 项。日志中无失败断言。

## P4.1 分项验收结论

| 项目 | 验收证据 | 状态 |
| --- | --- | --- |
| P4.1-A 编辑能力排查 | `docs/p4-1-capability-matrix.md` 覆盖清单所列全部能力维度，区分持久化、本地视图与受限操作，逐项列实现位置、测试证据与剩余缺口 | 已完成 |
| P4.1-B 高级 Geometry Pipe 配方 | `p41BatchGeometry.test.ts` 覆盖受控 recipe、修改器链确定性、烘焙后继续编辑、多来源布尔与冻结、拒绝非法 recipe；`p41-consistency.mts` 覆盖真实双端 Geometry Pipe 建模 | 已完成；未见任意合法 recipe 最坏运行时间上界断言 |
| P4.1-C 旧版复杂 Scene Pipe | `sharedCameraAgent.test.ts` 覆盖动作键/曲线/选区、IK、运动工具显式 gate、`bake_motion`、`refine_action`、`match_motion`、`display_path`、接触与待定姿势、`ik_contact` 采样、`follow` 路径键；协议 4 浏览器脚本覆盖真实执行与委托 | 显式白名单已覆盖清单能力；未映射工具继续按原错误拒绝 |
| P4.1-D 大型模型上传 | `stage-blob-uploads.test.ts` 覆盖 5/20/50 MiB、重试、摘要、去重、取消、隔离、重启续传；`stage-model-blobs.test.ts` 覆盖 5/20/50 MiB 稳定引用、重启与撤销重做、跨剧目拒绝；`p41-consistency.mts` 上传 8,393,291 字节 GLB | 服务端、Web 与协议 4 已完成；Agent 无上传入口，单机大文件专项断言缺失 |
| P4.1-E 批量事务 | `p41BatchGeometry.test.ts` 与 `stage-batch-transactions.test.ts` 覆盖 65/256/1000 条原子事务、整体撤销重做、部分失败无残留、预算、委托、幂等与重启；`p41-consistency.mts` 真实浏览器 1000 条提交并重开 | 已完成 |
| P4.1-F 混合元素选区拆分 | `p41BatchGeometry.test.ts` 覆盖七种元素组合、多对象、不连续与重叠、无效与过期拒绝、拓扑记录与变换保留、撤销重做与继续编辑；`p41-consistency.mts` 覆盖混合选区拆分 | 已完成；单机 UI 混合选区无独立浏览器 E2E |
| P4.1-G 真实人物与动画 IK | `stage-real-rig.integration.test.ts` 使用内置真实 Manny、Quinn、Mixamo 骨骼 rig，覆盖 FK、局部/全身 IK、位置与旋转目标、镜像、指定时间姿势键、预设与自定义姿势、注册片段、混合层、分量曲线、多选关键帧事务、人机交替、并发与重启恢复；`p41RigAndIk.test.ts` 覆盖 rig 推导与缓存 | 协议 4 与真实骨骼集成已完成；浏览器未覆盖骨骼动画专项 |
| P4.1-H 权限并发与异常恢复 | `stage-protocol.integration.test.ts`、`stage-batch-transactions.test.ts`、`stage-blob-uploads.test.ts`、`stage-model-blobs.test.ts`、`stage-sharing.mts` 覆盖多人同/异对象、用户与 Agent、只读成员、授权过期与撤销、断线重连、丢失确认、服务端重启、重复请求、旧版本冲突、版本恢复回滚与旧协议写路径关闭 | 已完成 |

## 未验收项与已知剩余问题

- 本轮验收不宣称三种模式在所有入口达到完全一致。能力矩阵记录了仍存在的入口缺口与断言缺口：Agent 无对象复制、文件导入、父子重挂、纹理槽、灯光与环境结构化入口；共享结构化 `placeModel`、`placePrimitive`、`deleteObject`、`createGroup`、`updateGroup`、`deleteGroup`、`applyPose`、`applyCustomPose`、`adjustPose`、部分轨道/混合/根运动及路径片段路由缺少独立断言；`sharedCameraAgent.ts` 的完整 Scene Pipe `material` 共享提交缺少独立断言。
- 服务端全量测试存在 1 项基线失败 `canvas-workspace.test.ts:150`，与本轮修改无关，待确定 `POST /scenes3d` 与 `GET /scenes3d/:sceneId` 返回信封兼容策略后修复。
- DreamBird `t2Blender.test.ts` 的 5 项 Blender 对照测试在当前环境跳过，环境 PATH 缺少 `blender`。
- 打包桌面端安装包的真实操作系统端到端验收与真实模型服务对话未执行；桌面端已通过 204 项进程、IPC、更新、配置与协议测试。
- 浏览器 Agent 验收通过 Playwright WebSocket 路由桥接传输，独立真实模型对话服务未执行。
- 浏览器 E2E 未覆盖骨骼与 IK 编辑、动画混合器、烘焙、精修、匹配和关键帧曲线专项，上述路径由真实服务端协议 4 集成测试、真实 rig 测试、领域测试与组件测试覆盖。
- 任意合法 Geometry recipe 的最坏运行时间上界未以断言固定；当前通过受控语法、8192 字符、32 条语句、64 个组合 token、事务预算与 1000 条编辑 5 秒内测试限制资源使用。
- 大文件上传未覆盖弱网或长断线条件的端到端续传；已覆盖缺失/损坏分片重试、取消清理与服务重启后续传。
- 单机 1000 条批量提交、Agent 触发超过 64 条命令并自动转分片的专项断言缺失；服务端分片委托约束与真实浏览器 1000 条提交分别有测试覆盖。
