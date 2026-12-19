# P4.1 编辑能力一致性补齐验收报告

## 验收环境与方法

- 环境：macOS，Node 24（`PATH=/opt/homebrew/opt/node@24/bin:$PATH`），pnpm 10，Chromium 与 Google Chrome；DreamLoom 工作目录 `/Users/huhui/Projects/DreamLoom`，DreamBird 工作目录 `/Users/huhui/Projects/theatre`。
- 基线：DreamLoom `c0c9128a`，DreamBird `284347f5`。所有结果基于当前工作区代码、重新构建的 DreamBird Workbench 与更新后的最终 vendor tarball。
- 测试类型：领域与权威单元测试、真实协议 4 服务端与临时 SQLite 集成测试、真实 WASM 内核测试、Web 组件测试、桌面进程与 IPC 测试、真实临时服务端与双 Chromium 用户上下文的浏览器端到端脚本、类型检查、生产构建、资源哈希核对及隔离离线安装。
- 数据库与临时文件：服务端测试通过 `scripts/with-temp-dir.mjs` 在独立临时目录创建真实临时数据库与对象存储；场景恢复通过临时目录中的实际服务端进程验证。

## 三模式一致性对比口径

三种模式的等价操作以持久化场景状态为最终比较对象。比较覆盖对象键与层级、UID、位置旋转缩放、建模文档与参数、稳定顶点/边/面 ID、UV/法线/材质/顶点色、修改器链、动画轨道与动作、关键帧与分量曲线、骨骼绑定与姿势值、资产 `blobId` 与摘要、撤销重做后的状态以及保存重开后的状态。业务字段中的对象键、稳定 ID、资产摘要与曲线值全部保留参与比较。

明确排除的非业务差异：

- 会话标识、演员会话派生 ID、请求 ID、上传会话 ID、连接 ID 与临时随机 UUID（仅当未成为持久引用时）。
- 时间戳：`createdAt`、`updatedAt`、`expiresAt`、租约时间、心跳时间与日志时间。
- 服务端运行元数据：监听端口、临时目录路径、数据库文件路径、进程 ID、日志文本与构建时间。
- 模式切换信封字段：`protocol`、`collaboration`、`canEdit`、顶层 `revision`、`incarnation` 与历史步骤序号；这些字段反映模式激活与并发代次，撤销重做与重开后的业务状态仍按上述持久化字段比较。
- 同一数值经 WASM `float32` 存储后再序列化时，颜色等分量允许 `1e-6` 数值容差；位置、拓扑 ID、曲线结构、对象引用与资产摘要按严格相等比较。

上述口径下，单人本地编辑总线与协作权威共用 `applySharedEdits`、`validateEdit` 与历史步骤；DreamBird `p41BatchGeometry.test.ts` 直接比较本地总线提交前后与撤销/重做后的持久化状态严格相等，并验证共享权威事务的原子历史与重启恢复。DreamLoom `p41-consistency.mts` 从同一初始场景出发，经真实浏览器验证单人属性编辑持久化、激活协议 4 后双用户状态收敛、协作撤销重做、Agent Pipe 创建对象、自定义 Geometry Pipe 与混合拓扑拆分、大模型双用户可见、1000 条分片事务提交与刷新重开一致；`p41-capabilities.mts` 另验证双用户快捷键撤销重做、结构菜单复制与父子重挂、材质覆盖与贴图绑定、内置 Manny Mixamo rig 稀疏自定义姿势后 Agent Pipe FK/IK、65 条 Agent Pipe 原子提交、动作条与分量关键帧及刷新持久化。

## 实际执行命令与结果

### 1. DreamBird SDK 回归

```sh
cd /Users/huhui/Projects/theatre
PATH=/opt/homebrew/opt/node@24/bin:$PATH node node_modules/jest/bin/jest.js \
  packages/workbench/src/scene --maxWorkers=4 \
  --modulePathIgnorePatterns='/(\.worktrees|\.claude)/'
```

结果：

- `Test Suites: 2 failed, 1 skipped, 302 passed, 304 of 305 total`
- `Tests: 2 failed, 5 skipped, 2685 passed, 2692 total`
- `Time: 113.466 s`

两项失败均为既有建模 Worker 时序用例在 Jest 默认 5000 ms 超时失败，单独重跑仅该超时用例失败：

- `packages/workbench/src/scene/modeling/runtime.test.ts`：`watchdog rejects queued work, a terminated worker cannot answer for a new session`
- `packages/workbench/src/scene/modeling/commands.race.test.ts`：`a worker fault (timeout) blocks writes until a clean rebuild`

`t2Blender.test.ts` 5 项因未设置 `SCENE_REPORT_DIR/BLENDER_BIN` 条件跳过；本机直接运行 Blender 5.2.0 LTS 无头启动报 `metal_is_supported` 并 SIGSEGV（退出码 139），本环境无法完成 Blender 对照验收。

本轮重点新增与修改测试已随上述全量执行通过：`p41BatchGeometry.test.ts`、`p41ActionHistory.test.ts`、`p41RigAndIk.test.ts`、`sharedPathClip.test.ts`、`domainAuthority.test.ts` 等。

类型检查与构建：

```sh
cd /Users/huhui/Projects/theatre
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamerbird/workbench typecheck
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamerbird/workbench build
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamerbird/workbench build:scene
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --dir packages/workbench pack
```

结果：类型检查、生产构建、场景构建与打包均退出码 0；打包产物已覆盖 DreamLoom `vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-async.tgz`。

### 2. DreamLoom 包级与专项测试

```sh
cd /Users/huhui/Projects/DreamLoom
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/stage-runtime test
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/agent-runtime test
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/desktop test

cd /Users/huhui/Projects/DreamLoom/packages/script-core
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run
```

各包结果：

| 包 | 测试文件结果 | 测试项结果 |
| --- | --- | --- |
| `@dreamloom/stage-runtime` | 1 passed | 4 passed |
| `@dreamloom/script-core` | 46 passed | 437 passed（4.00 秒） |
| `@dreamloom/agent-service` | 1 passed, 1 skipped | 29 passed, 1 skipped |
| `@dreamloom/agent-runtime` | 13 passed | 119 passed |
| `@dreamloom/desktop` | 21 passed, 1 skipped | 204 passed, 1 skipped |

`@dreamloom/script-core` 全量测试在允许监听本地端口的权限下执行完成，包含两个 HTTP contract 文件。

无头相机测试显式启用并实跑通过：

```sh
cd /Users/huhui/Projects/DreamLoom/apps/agent-service
DREAMLOOM_TEST_WEB_DIST=1 CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run test/headless-camera.test.ts
```

结果：`1 passed (1)`。默认不设置 `DREAMLOOM_TEST_WEB_DIST=1` 时该用例按既有条件跳过。

### 3. DreamLoom 服务端完整测试

```sh
cd /Users/huhui/Projects/DreamLoom/apps/server
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run
```

结果：`Test Files 122 passed (122)`，`Tests 1387 passed (1387)`，耗时 40.87 秒，退出码 0。

最终 SDK 下的 P4.1 专项定向集合包含 19 个测试文件、169 项通过，覆盖分片批量事务、5/20/50 MiB 资产上传、协议 4 模型 blob、真实人物 rig、旧写入口关闭、发布恢复、协议集成与摄影棚委托等路径。

### 4. DreamLoom Web 完整测试

```sh
cd /Users/huhui/Projects/DreamLoom/apps/web
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run
```

结果：`Test Files 210 passed | 1 skipped (211)`，`Tests 2104 passed | 1 skipped (2105)`，耗时 91.56 秒，退出码 0。跳过项为需生产产物与外部浏览器环境的 `test/workbench-worker.test.ts`。

最终 SDK 下 Web 定向测试：

```sh
cd /Users/huhui/Projects/DreamLoom/apps/web
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run \
  src/stage/sharedCameraAgent.test.ts \
  src/stage/cameraAgent.test.ts \
  src/stage/httpLibrarySource.largeUpload.test.ts
```

结果：`sharedCameraAgent.test.ts` 28 项、`cameraAgent.test.ts` 48 项、`httpLibrarySource.largeUpload.test.ts` 1 项，共 77 项通过。

### 5. 类型检查与生产构建

```sh
cd /Users/huhui/Projects/DreamLoom
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/web build
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/web exec tsc --noEmit
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/server exec tsc --noEmit
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/desktop build
```

结果：Web Vite 生产构建、Web 类型检查、服务端类型检查与桌面端生产构建均退出码 0。Web 生产构建产出 `apps/web/dist/assets/kernel-C9ICga7G.wasm`。

### 6. WASM 与 Worker 生产资源

核对结果：

- Web 生产资源 `apps/web/dist/assets/kernel-C9ICga7G.wasm`、DreamBird 构建 `packages/workbench/dist/scene/modeling/kernel.wasm`、锁文件安装后的 `dist/scene/modeling/kernel.wasm` 与最终 tarball 内 `kernel.wasm` 的 SHA-256 均为 `fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11`。
- 最终包内 `dist/collaboration.mjs` SHA-256 为 `b7954c6a563b6ade20b38d5faf61b7f00a3e4e1ce961769c17f3b42e286102b6`；包内 `dist/scene/modeling/modeling.worker.js` SHA-256 为 `d67e4e0fdb1c89b349b186ae73ab3ac6ba8e0c55c44340231331e03591e7960e`。
- Web 生产 Worker 资源 `apps/web/dist/assets/modeling.worker-CaJFDnFt.js` SHA-256 为 `694cd89da050605c38abd0c6b9b6bdda309e89dddf0bcfd391eebc11ffafeefe`。
- `modelingProtocol = 25`，`modelingWorkerProtocol = 26`；服务端通过 `DREAMLOOM_STAGE_KERNEL_PATH` 或安装包解析同一 `kernel.wasm`，桌面端使用 `server-resources/stage-kernel.wasm`。

### 7. SDK 独立安装与锁文件

DreamLoom 根 `package.json` 与 `pnpm-lock.yaml` 引用本地 vendor tarball：

- 文件：`vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-async.tgz`
- 大小：45,185,357 字节
- SHA-256：`2059936929790c88c7108ad4f7dd55d1f612d6fdd6b2d058582d5187139154c1`
- SHA-512 base64 完整性：`RBHVbzmT4OnJfI2hWqbbMO5ElzKGJRvCvjKqdJqyrZKSIdU9v+KkowIyWLUKPaw3MqhpwmxcU150LL3haA9BMQ==`

`pnpm-lock.yaml` 的 integrity 与上述 SHA-512 一致。隔离目录仅声明五个 vendor tarball 并显式声明匹配的 peer 依赖版本（`react 19.2.8`、`react-dom 19.2.8`、`three 0.187.0`、`@react-three/fiber 9.8.2`、`@types/react 19.2.18`、`@types/react-dom 19.2.4`），使用已填充的 pnpm store 执行 `pnpm install --offline --frozen-lockfile --ignore-workspace --ignore-scripts`，安装成功，安装后的 `collaboration.mjs` 与 `kernel.wasm` 哈希与归档一致。空 store 环境需先联网填充一次依赖。

本轮工作区测试与构建针对最终 tarball 构建产物；安装后的 `collaboration.mjs` 与 `kernel.wasm` 哈希与归档一致。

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
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs \
  --conditions=development apps/web/e2e/p41-capabilities.mts
```

结果：四个脚本均实际执行完成，进程退出码均为 `0`。

- `stage-sharing.mts`（旧协议 3）：覆盖协作开关、双人移动、412 冲突、草稿保留与放弃、丢失确认后的幂等键重放、丢失版本通知后的追赶与撤销、离线提交与重连、画布连接保持。
- `stage-protocol4.mts`（协议 4）：覆盖双用户加入、协作撤销重做、Camera Agent 命令、修订冲突、Scene Pipe 创建对象、结构重命名，以及激活后旧 PATCH、PUT、moves 路径不再写入。
- `p41-consistency.mts`（协议 4.1 专项）：真实临时服务端与临时数据库、两个独立 Chromium 上下文；单人编辑持久化后激活协议 4，双用户协同撤销重做收敛，Agent Pipe 创建对象，Geometry Pipe 生成模型并按顶点/边/面稳定 ID 混合拆分，8,393,291 字节 GLB 经分片上传并完成内容寻址存储，双用户可见且摘要校验一致，1000 条编辑分片事务提交后刷新重开仍显示属性值 1000，页面无错误。
- `p41-capabilities.mts`（协议 4.1 能力专项）：真实临时服务端、临时数据库与两个独立 Chromium 上下文；覆盖双用户快捷键撤销/重做收敛、共享结构菜单对象复制与父子重挂、材质标量覆盖、贴图上传并绑定 `mapBlobId` 后存储摘要校验、内置 Manny Mixamo rig 稀疏自定义姿势后 Agent Pipe FK/IK 提交、65 条 Agent Pipe `solid` 命令单修订原子提交并持久化 65 个对象、共享 UI 动作条与贝塞尔分量关键帧创建、刷新后持久化与无页面错误。

Agent 浏览器验收边界：`stage-protocol4.mts`、`p41-consistency.mts` 与 `p41-capabilities.mts` 使用 Playwright `page.routeWebSocket` 桥接 `/api/dramas/:dramaId/stage-agent` 的 Agent WebSocket 传输。页面连接的临时服务端、SQLite 数据库、认证与剧目成员校验、服务端授权、协议 4 权威、租约与资产上传均使用真实实现；桥接只替代 Agent 传输通道，独立真实模型对话服务未在本环境验收。

## 性能数据

以下数据来自本轮最终回归日志观测，用作同环境回归对照，不构成 SLA：

| 场景 | 观测耗时 | 来源 |
| --- | --- | --- |
| DreamBird 场景模块全量（305 个测试文件） | 113.466 s | DreamBird Jest 全量日志 |
| DreamLoom 服务端全量（122 个文件 1387 项） | 40.87 s | 服务端完整测试 |
| DreamLoom Web 全量（211 个文件 2104 项通过、1 项跳过） | 91.56 s | Web 完整测试 |
| DreamLoom `script-core` 全量（46 个文件 437 项） | 4.00 s | script-core 完整测试 |
| 分片批量事务定向文件 12 项（含 65/256/1000 条与委托 256 条） | 约 2.4 s | `stage-batch-transactions.test.ts` 最终日志 |
| 协议 4 模型 blob 5 MiB 导入与重开撤销重做 | 约 1.6 s | `stage-model-blobs.test.ts` 最终日志 |
| 协议 4 模型 blob 20 MiB 导入与重开撤销重做 | 约 3.5 s | `stage-model-blobs.test.ts` 最终日志 |
| 协议 4 模型 blob 50 MiB 导入与重开撤销重做 | 约 7.7 s | `stage-model-blobs.test.ts` 最终日志 |
| 四个真实浏览器 E2E 脚本 | 退出码均 0，未统一记录墙钟 | 浏览器回归执行结果 |

浏览器 `p41-consistency.mts` 中，大于 5 MiB 的 GLB 实际缓冲长度为 8,393,291 字节，脚本完成后服务端下载原始载荷大于 5 MiB 且 SHA-256 与 `uploadedBlobId` 一致；1000 条编辑经 HTTP 分片事务提交并刷新后持久化属性为 1000。

## 失败记录与修复

1. 旧版服务端 `canvas-workspace.test.ts:150` 断言 `POST /api/dramas/:dramaId/scenes3d` 与 `GET /api/dramas/:dramaId/scenes3d/:sceneId` 的响应全对象相等，因 `GET` 多出 `protocol`、`collaboration`、`canEdit` 失败。本轮在 `apps/server/src/routes/stage.ts` 统一 `sceneResponse` 信封，使 `POST`、`GET`、`PUT`、`import`、`publish`、`duplicate` 返回同一结构；服务端全量 122 个文件 1387 项通过，该失败已消除。
2. 最终审计发现协议 4 场景可通过素材库条目 PUT 覆盖引用条目间接改写：`apps/server/src/routes/stageLibrary.ts` 对仍被协议 4 场景引用的条目返回 409 `ASSET_IN_USE`，保留 `setWhere` 并发保护；新增 `stage-library-routes.test.ts` 断言。
3. 封面更新 SQL 未带当前用户写入资格条件，存在角色并发撤销时的窄竞态；`apps/server/src/routes/stage.ts` 增加 `canWrite(dramaId, userId)` 条件。
4. 启动缓存修复 `recoverLegacyAuthority` 未排除已有 `scene3dAuthorities` 行的场景，可能为协议 4 场景恢复旧权威；`apps/server/src/stage/blobs.ts` 增加 `notExists` 排除，并新增 `stage-legacy-write-closure.test.ts` 覆盖旧写入口关闭、封面仅元数据写入与委托/只读成员拒绝。
5. 共享姿势与 IK 审计发现空或稀疏自定义姿势在 FK/IK/镜像中缺少静止姿态补齐，`fk/ik` 的 `limits` 只支持拒绝或未钳制，`pose_preset replace` 无法完整替换与清空，旧 UE 骨骼缺 `mirror_pose` 映射；已在 `domainIK.ts`、`domainPosePreset.ts`、`editCapabilities.ts`、`jointEditing.ts` 补齐并由 `p41RigAndIk.test.ts`、`sharedCameraAgent.test.ts` 与 `p41-capabilities.mts` 覆盖。
6. 路径片段与 `path_orientation` 缺少逆操作、`default` 无法恢复未设置状态，父子重挂 `exclusive` 与能力声明不一致；已在 `domainPathClip.ts`、`domainPipe.ts`、`domainParent.ts` 修复，并由 `sharedPathClip.test.ts` 与 `domainAuthority.test.ts` 覆盖跨重开撤销重做与对象快照历史。
7. 旧版 Scene Pipe 的部分命令参数转换不一致：`fk/ik model` 选项仅接受 `limits` 且 `ik` 不允许 `true`，`path`/`anchor` 变换未映射，`root_motion` 丢失 `synchronization`，`updateGroup` 多字段只生成单条命令，`meshKnife/meshJoin/meshEdit/modeling` 缺少数量与预算校验；已在 `sharedCameraAgent.ts` 修复并通过 `sharedCameraAgent.test.ts` 全部断言。
8. 新增 `updateMaterial` 结构化材质操作后，`sharedCameraAgent.test.ts` 与 `cameraAgent.test.ts`、`packages/script-core/test/camera-agent.test.ts` 覆盖颜色、标量、五个贴图槽、回执精确匹配、无槽拒绝与非法字段拒绝；`p41-capabilities.mts` 在真实双端浏览器覆盖材质标量覆盖与贴图上传绑定。
9. DreamBird 全量回归中 2 项建模 Worker 测试在 Jest 5000 ms 超时失败，单独重跑仍仅该超时用例失败，属既有基线时序问题；`t2Blender.test.ts` 5 项因未设置 `SCENE_REPORT_DIR/BLENDER_BIN` 条件跳过，本机 Blender 5.2.0 LTS 无头启动 `metal_is_supported` SIGSEGV（退出码 139）。
10. `script-core` 全量在默认沙箱下两个 HTTP contract 文件因 `listen EPERM` 失败，提升本地端口权限后 46 个文件 437 项全部通过。

## P4.1 分项验收结论

| 项目 | 验收证据 | 状态 |
| --- | --- | --- |
| P4.1-A 编辑能力排查 | `docs/p4-1-capability-matrix.md` 覆盖清单所列全部能力维度，区分持久化、本地视图与受限操作，逐项列实现位置、测试证据与剩余缺口 | 已完成；未提供入口的能力如实列为缺口 |
| P4.1-B 高级 Geometry Pipe 配方 | `p41BatchGeometry.test.ts` 覆盖受控 recipe、修改器链确定性、烘焙后继续编辑、多来源布尔与冻结、拒绝非法 recipe；`p41-consistency.mts` 覆盖真实双端 Geometry Pipe 建模；`sharedCameraAgent.test.ts` 覆盖 Pipe 数量/结构/预算校验 | 已完成；未见任意合法 recipe 最坏运行时间上界断言 |
| P4.1-C 旧版复杂 Scene Pipe | `sharedCameraAgent.test.ts` 28 项覆盖动作键/曲线/选区、IK、`fk/ik limits` 转发、路径/锚点变换、`root_motion` settings、运动工具显式 gate、`bake_motion`、`refine_action`、`match_motion`、`display_path`、接触与待定姿势、`ik_contact` 采样、`follow` 路径键、结构化路由与材质共享提交；协议 4 浏览器脚本覆盖真实执行与委托；`p41-capabilities.mts` 覆盖 65 条 Agent Pipe 单修订提交 | 显式白名单覆盖清单能力；`property/texture/parent` 等未映射命令继续按原错误语义拒绝 |
| P4.1-D 大型模型上传 | `stage-blob-uploads.test.ts` 8 项覆盖 5/20/50 MiB、重试、摘要、去重、取消、隔离、重启续传与长空闲补传；`stage-model-blobs.test.ts` 覆盖 5/20/50 MiB 稳定引用、重启与撤销重做、跨剧目拒绝；`httpLibrarySource.largeUpload.test.ts` 覆盖单机 5/20/50 MiB；`p41-consistency.mts` 上传 8,393,291 字节 GLB | 服务端、Web、单机与协议 4 已完成；Agent 无上传入口，未见弱网/长断线 E2E |
| P4.1-E 批量事务 | `p41BatchGeometry.test.ts` 与 `stage-batch-transactions.test.ts` 覆盖 65/256/1000 条原子事务、整体撤销重做、部分失败无残留、预算、委托、幂等与重启；`p41-consistency.mts` 真实浏览器 1000 条提交并重开；`p41-capabilities.mts` 覆盖 65 条 Agent Pipe 单修订提交 | 已完成；Agent 结构化单次恰好 65 条跨 64 阈值的专项断言未见，由委托 256 条分片与浏览器 65 条 Agent Pipe 覆盖 |
| P4.1-F 混合元素选区拆分 | `p41BatchGeometry.test.ts` 覆盖七种元素组合、多对象、不连续与重叠、无效与过期拒绝、拓扑记录与变换保留、撤销重做与继续编辑；`p41-consistency.mts` 覆盖混合选区拆分 | 已完成；单机 UI 混合选区无独立浏览器 E2E |
| P4.1-G 真实人物与动画 IK | `stage-real-rig.integration.test.ts` 使用内置真实 Manny、Quinn、Mixamo 骨骼 rig，覆盖 FK、局部/全身 IK、位置与旋转目标、镜像、指定时间姿势键、预设与自定义姿势、注册片段、混合层、分量曲线、多选关键帧事务、人机交替、并发与重启恢复；`p41RigAndIk.test.ts` 覆盖 rig 推导、缓存、空/稀疏姿势补齐、布尔 `limits` 与镜像历史；`p41-capabilities.mts` 覆盖真实浏览器内置 Manny Mixamo rig 稀疏自定义姿势后 Agent Pipe FK/IK 并刷新持久化 | 协议 4 真实 rig 集成与浏览器稀疏姿势 FK/IK 已完成；未覆盖交互式骨骼操控器浏览器 E2E；Blender 对照受本机环境限制未通过 |
| P4.1-H 权限并发与异常恢复 | `stage-protocol.integration.test.ts`、`stage-batch-transactions.test.ts`、`stage-blob-uploads.test.ts`、`stage-model-blobs.test.ts`、`stage-legacy-write-closure.test.ts`、`stage-library-routes.test.ts`、`stage-sharing.mts` 覆盖多人同/异对象、用户与 Agent、只读成员、授权过期与撤销、断线重连、丢失确认、服务端重启、重复请求、旧版本冲突、版本恢复回滚与旧协议写路径关闭 | 已完成；默认单机身份不能区分多个真实用户；真实模型对话与打包桌面 OS 验收未执行 |

## 未验收项与已知剩余问题

- 本轮验收不宣称三种模式在所有入口达到完全一致。能力矩阵记录了仍存在的入口缺口：Agent 无对象复制、文件导入、任意父子重挂、灯光属性与环境编辑结构化入口；Scene Pipe 显式白名单未映射 `property`/`texture`/`parent`。共享结构菜单的对象复制与父子重挂已有 `p41-capabilities.mts` 真实浏览器证据。
- DreamBird 全量回归中 2 项建模 Worker 测试在 Jest 5000 ms 超时失败，单独重跑仍超时，属既有基线时序问题；`t2Blender.test.ts` 5 项因未设置 `SCENE_REPORT_DIR/BLENDER_BIN` 条件跳过，本机 Blender 5.2.0 LTS 无头启动 `metal_is_supported` SIGSEGV（退出码 139）。
- 打包桌面端安装包的真实操作系统端到端验收、跨平台发布与独立真实模型对话服务未执行；浏览器 Agent 验收通过 Playwright WebSocket 路由桥接传输，页面所连服务端、临时数据库、成员校验、协议 4 权威与资产链路均使用真实实现。
- 真实浏览器 E2E 未覆盖视口 Gizmo 拖拽、路径点/相机路径动画、动画混合/烘焙/精修/匹配、灯光属性/环境编辑、单机混合选区拆分及交互式骨骼操控器；上述路径由真实协议 4 服务端集成测试、真实 rig 测试、领域测试与组件测试覆盖。
- Agent 结构化单次调用恰好 65 条并自动跨 64 阈值转分片的专项断言未见；服务端分片委托约束、委托 256 条分片事务与浏览器 65 条 Agent Pipe 原子提交分别有测试覆盖。单机 1000 条顺序编辑已由 `cameraAgent.test.ts` 覆盖。
- 大文件上传未覆盖弱网或长断线条件的端到端续传；已覆盖缺失/损坏分片重试、摘要校验、取消清理、隔离、服务重启续传与长空闲补传缺失分片。
- 任意合法 Geometry recipe 的最坏运行时间上界未以断言固定；当前通过受控语法、8192 字符、32 条语句、64 个组合 token、事务预算与 1000 条编辑 5 秒内测试限制资源使用。
- SDK 隔离离线安装依赖已填充的 pnpm store 或一次联网补齐 peer 依赖，并在隔离目录显式声明匹配的 peer 版本；生产发布前需完成实际平台安装包与真实部署环境复核。

## 部署与回滚

部署前备份数据库、对象资产、旧锁文件和发布制品；协议 4 迁移使用增量 `0057_stage_authority`、`0058_stage_authority_archive`、`0059_stage_archived_versions`，不得改写已应用迁移。Web、服务端、桌面端、Worker 与 `kernel.wasm` 必须作为同一批次发布，确认 ABI 25、Worker 协议 26 与最终 SDK 哈希一致。回滚时先停止新写入并备份数据库，整体回退服务端、Web/桌面静态资源与资源文件，保留协议 4 表与已上传 blob 及授权行；恢复场景使用协议 4 `versions`/`restore` 或数据库备份，回滚期间禁止协议 4 与旧 PATCH/PUT/moves 混写同一场景。完整部署与回滚说明见 `docs/p4-1-implementation-report.md` 的兼容性、部署与回滚章节及 `docs/dreambird-integration.md`。
