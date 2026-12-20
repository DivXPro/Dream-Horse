# P4 单人 Studio 与 Agent 协作验收报告

## studio.7.12 六项补齐验收

DreamBird 6698007b5，DreamLoom 基线 54f43a2c。本节只记录本轮执行结果。协议 4 专项使用真实临时数据库、服务端和两个隔离 Chromium 上下文，工具输入由测试驱动。对照关键帧、对象引用、修订和重开后的状态。不同会话的会话 ID、请求 ID、时间戳不作跨会话相等比较。

| 范围 | 结果 |
| --- | --- |
| SDK | Workbench 协作 424 项通过，类型检查、打包、离线冻结安装与独立消费者校验通过 |
| 领域与协议 | Camera Agent 契约 45、工具 32、Stage Runtime 5、服务端 Stage 122 项通过。5、20、50 MiB 模型测试分别为 1.637、3.556、9.218 秒。增加版本隔离断言后单独复测 5 MiB 通过 |
| Web 和后台 | 摄影棚与制品 234 项通过。最终相关 4 文件 82 项复测通过。独立 Agent MCP 真实无头 Chromium 通过，19.138 秒，使用目录修订继续编辑 |
| 浏览器 | stage-sharing、stage-protocol4、p41-consistency、p41-capabilities 通过，含重连、丢回执、1000 条原子提交、真实骨架和混合拓扑。Web 应用 12/12，2.1 分钟。桌面两种进程模式 28/28，3.5 分钟 |
| 构建 | 七个宿主包和手势测试类型检查通过。Script Core、Web 和桌面生产构建通过。kernel.wasm SHA-256 为 fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11，modeling.worker 为 694cd89da050605c38abd0c6b9b6bdda309e89dddf0bcfd391eebc11ffafeefe |

- assets 用时 15.090 秒，完成 7 次提交。通过真实 blob 路由导入两份 GLB，验证目录存储版本、拒绝未知版本、恢复历史、替换、引用保护、清场、删除与重开。授权测试覆盖只读、目标偷换、混合范围和旧修订。真实数据库额外检查恢复来源按剧目和场景隔离。
- snapshots 用时 13.347 秒，完成 11 次提交。核对采样、拒绝自粘贴、扩展目录、暂停、重放、烘焙值、历史与重开。timing 两例分别为 17.550、10.874 秒，验证服务重启后打包撤销和重做，以及拆包后的双向恢复。
- 手工骨骼映射使用真实 manny-mixamo.glb 和项目姿势，在 SDK 权威集成层校验新增、旧版本拒绝和删除。损坏资产多引用替换也在该层验证。未逐项执行真实模型服务自然语言对话、其他操作系统验收或所有历史手势组。Web 应用和桌面回归在最后补入恢复来源及存储版本号前启动，最后改动复测覆盖服务端、双端专项、无头 MCP 和 Web 相关测试。

### 失败与复测

SDK 首跑被重复工作树的 Haste 模块干扰，排除重复目录后通过。类型检查发现后台目录返回类型和旧资源分支收窄遗漏，修复后通过。授权收紧后首次清场失败，修正为允许按既有租约提交，显式替换目标仍拒绝。无头测试新增函数与临时目录重名，改名后通过。并行 Web 服务出现端口复用和连接拒绝，首次应用 1/12，独立服务完整复跑通过。一致性脚本在重做后查询模型时曾收到 REVISION_CONFLICT，独立复跑原断言通过，未确定首次冲突根因。生产目录重建期间无头测试出现 EDITOR_UNAVAILABLE，构建完成后复跑通过。构建仍有大分块、浏览器模块外置及 CJS import.meta 警告。

### 主要命令

```sh
pnpm install --offline --lockfile-only
pnpm install --offline --frozen-lockfile
node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs ../theatre/packages/workbench/dist
pnpm --filter @dreamloom/script-core build
pnpm --filter @dreamloom/web build
pnpm --filter @dreamloom/desktop build
for pkg in script-core stage-runtime server agent-runtime agent-service desktop web; do pnpm --filter @dreamloom/$pkg exec tsc --noEmit; done
pnpm --filter @dreamloom/web exec tsc -p tsconfig.stage-e2e.json --noEmit
export NODE_OPTIONS=--no-experimental-webstorage
(cd packages/script-core && node ../../scripts/with-temp-dir.mjs vitest run test/camera-agent.test.ts)
(cd packages/stage-runtime && node ../../scripts/with-temp-dir.mjs vitest run)
(cd packages/agent-runtime && node ../../scripts/with-temp-dir.mjs vitest run test/camera-studio.test.ts)
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/stage*.test.ts --maxWorkers=2)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage test/reproducible-build.test.ts test/workbench-kernel.test.ts --maxWorkers=3)
(cd apps/agent-service && node ../../scripts/with-temp-dir.mjs vitest run test/headless-camera.test.ts)
for name in stage-sharing stage-protocol4 p41-consistency p41-capabilities; do
  node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/$name.mts
done
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/p41-gestures.mts assets snapshots timing
CI=1 node scripts/with-temp-dir.mjs @playwright/test test -c playwright.app.config.ts stage-modeling.spec.ts agent-stage-copy.spec.ts stage-editor.spec.ts set-stage-create.spec.ts --reporter=line --retries=0
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs @playwright/test test camera-studio.spec.ts camera-agent.spec.ts --reporter=line)
```

## studio.7.11 验收

DreamBird 从 `7a5b5dc44` 到 `9b07a7f55`。DreamLoom 从 `2bc05506` 到 `e2bf0903`。同一套测试的全量结果与后续定向复测分列，不合并计数。

| 范围 | 实测结果 |
| --- | --- |
| SDK | 首轮完整回归 337 套、2992 项、8 个快照通过，74.25 秒。增加并发与精度保护后最终协作回归 49 套、422 项通过，7.371 秒。SDK 浏览器 10 项通过 |
| Web 及服务端 | 全量 Web 212 文件 2111 项、Server 122 文件 1392 项通过。切到最终 SDK 后 Web 相关 227 项、服务端 Stage 121 项通过，四套人物 GLB 校验 4 项、真实骨架与协议 17 项另行通过。最后一次动作命令复测 35 项通过 |
| 其他包 | Stage Runtime 5、Script Core 445、Agent Runtime 120、Agent Service 30、Desktop 205 项通过。新增契约后 Camera Agent 43 项、工具 32 项复测通过。Agent Service 含无头 Chromium 真实编辑与重开 |
| 真实浏览器 | 协议 3、4、p41-consistency、p41-capabilities 通过。原 10 组 30 项在 7.9 至 7.10 开发阶段运行通过。新增 timing 两项、outline 和 material 各一项，最终 SDK 下通过。复杂骨架和分层动画也以新制品复测 |
| 应用与桌面端 | 应用首次 10/12，重建 Script Core 后两项分别复测通过，最终构建再次通过 2/2，24.8 秒。桌面摄影棚和 Agent 28/28，3.5 分钟。后台继续编辑与动作可见性补测 2/2 |
| 构建 | SDK、Script Core、Web 和桌面生产构建通过。七个宿主包、手势测试、SDK 类型检查通过。离线冻结安装、独立消费者校验通过。生产 kernel.wasm SHA-256 与 SDK 一致，为 fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11。生产建模 Worker 生成成功 |

### 复现与复测

- SDK 旧版轨道操作返回 reversible=false。改为可撤销后首次连续撤销仍被 BOUNDARY 拒绝，修正历史边界后五步操作在重开后逐步撤销与重做通过。双用户测试复现其他轨道的键被覆盖，新增对象行还可能误删他人材质。目前两个方向均返回 CONFLICT，保留原状态和修订。另测 1001 ms 键撤销后，其他作者移动灯光不妨碍轨道撤销。
- 原群组吸附四项复现失败，修复后六项通过。action_typo_keys 在修复前错误生成复制命令，修复后明确拒绝。预检分片配额和精确授权分别复现 LOCKED、BAD_REQUEST。修复后覆盖重复预检、分片复用、重启回执、129 对象和 258 项资源授权及整体历史。
- 首次 Manny 测试没有 materialSlots。读取实际 GLB 后确认每套内置人物各有一个材质槽，第二槽由真实导入的 Y Bot 验证。测试检查目录与槽位顺序、目标槽写入、越界拒绝、修订、撤销、重做和重开。Manny 19.684 秒，Y Bot 含 IK 及材质 32.762 秒，Quinn 双腕 17.616 秒。
- 大纲隐藏、显示、顺序、历史与重开 15.068 秒。片段裁剪、播放曲线、跨轨移位与服务重启 13.774 秒，单轴打包、保留其他轴、重开读取及还原 11.393 秒。重启期间出现一次代理连接重置，重连和修订断言通过。图层混合与烘焙 37.679 秒。
- Web 应用的 Female、Male 在查询片段时返回 COMMAND_FAILED。Web 开发环境从源码读取新增字段，服务端使用旧版 Script Core 构建。先构建 Script Core 再启动应用回归后通过。构建保留既有大分块和浏览器外部模块警告。
- 测试使用双 Chromium 上下文、临时数据库和真实权威服务。Agent 采用可重复的工具输入，比较持久化对象、轨道、帧时间、材质槽、历史与重开后的业务数据。会话、请求 ID 和墙钟时间不参与对照。未执行实时外部推理、实体触屏和跨平台发布验收。尚无等价入口的功能见能力矩阵。

### 主要执行命令

```sh
(cd ../theatre && pnpm --filter @dreamerbird/workbench typecheck && pnpm --filter @dreamerbird/workbench build)
(cd ../theatre && node node_modules/jest/bin/jest.js packages/workbench/src/scene packages/core/src packages/utils/src packages/saaz/src --maxWorkers=3 --modulePathIgnorePatterns='/(\.worktrees|\.claude)/' --silent)
(cd ../theatre && node node_modules/jest/bin/jest.js packages/workbench/src/scene/collaboration --maxWorkers=2 --modulePathIgnorePatterns='/(\.worktrees|\.claude)/' --silent)
pnpm install --offline --frozen-lockfile
node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs ../theatre/packages/workbench/dist
pnpm --filter @dreamloom/script-core build
pnpm --filter @dreamloom/web build
pnpm --filter @dreamloom/desktop build
export DREAMLOOM_TEST_WEB_DIST=1
export CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run --maxWorkers=3)
(cd apps/web && NODE_OPTIONS=--no-experimental-webstorage node ../../scripts/with-temp-dir.mjs vitest run --maxWorkers=3)
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/p41-gestures.mts material complex timing
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/p41-gestures.mts outline
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/p41-gestures.mts layers
node scripts/with-temp-dir.mjs @playwright/test test -c playwright.app.config.ts stage-modeling.spec.ts agent-stage-copy.spec.ts stage-editor.spec.ts set-stage-create.spec.ts --reporter=line
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs @playwright/test test camera-studio.spec.ts camera-agent.spec.ts --reporter=line)
```

## studio.7.9 验收

本轮从 DreamLoom `bc3e5135`、DreamBird `6f6479ce3` 开始。最终 Workbench 为 `7a5b5dc44`，宿主制品提交为 `15dec218`。以下为 macOS arm64 上的分阶段结果。旧版结果按版本保留。

### 专项结果

两套独立 Chromium 上下文连接真实服务和临时数据库。Agent 通过固定工具输入重放。对照相同初始状态的业务字段，不比较会话标识、墙钟时间和请求 ID。修订号按每次提交的增量断言，动画时间不排除。

| 用例 | 结果 |
| --- | --- |
| touch | 修复前只发出左腕目标。最终双触点取消无写入，混入鼠标移动后释放只提交一次。比对两端、Agent 重放、撤销重做与重开。耗时 17.984 秒 |
| complex | Quinn 双腕误差分别为 0.004803 和 0.004805 米，耗时 15.130 秒。Y Bot 双蒙皮、65 骨骼，局部和全身 IK 残差分别为 0.104394 和 0.000011 米，耗时 25.143 秒。残差指末端与目标的距离 |
| recipes | 双环桥接 cuts=2、twist=-1，封口后为 28 个三角形。核对实体诊断、拓扑、修改器、输入哈希和重开。开口反例在表单、预检和执行中拒绝，前置位移未持久化。耗时 15.822 秒 |
| layers | 叠加、左臂遮罩、图层与片段权重、淡入淡出和自动交叉淡化逐步撤销，再以 Agent 两条命令同批重放。对照静音与非静音的 5 fps、51 帧烘焙，800 ms 左臂变化，左腿不变。最终修订 39，耗时 49.637 秒 |

### 回归记录

手势 10 组共 30 项分阶段通过。pose、ik 在开发期间执行，其余八组在固定 studio.7.9 后通过。motion 的匹配、烘焙及历史恢复耗时 143.572 秒，步行接跑步和跑步接右转耗时 16.223 秒，精修耗时 22.514 秒。以上为包含浏览器和服务往返的用例总时间。

- SDK 在第一版多触点修改后通过 337 套、2989 项、8 个快照，54.553 秒，浏览器 10 项通过。混合历史修改后协作 414 项通过。指针隔离后姿势 159 项通过。最终版协作与姿势联合复测 70 套 573 项通过，耗时 15.423 秒。未观察到强制结束 Worker 警告。SDK 类型检查通过，ESLint 零错误，domain.ts 第 138 行有一处原有类型导入警告。
- Stage Runtime 5、Script Core 443、Agent Runtime 120、Server 1390、Agent Service 30、Desktop 205 项通过。最终制品下协议与真实骨架再测 17 项通过。七个包和手势 E2E 类型检查通过。Workbench、Web、桌面生产构建通过，Web 仍提示大分块。离线冻结安装与独立 SDK 文件校验通过。生产包包含建模 Worker，kernel.wasm 的 SHA-256 与 SDK 一致，为 fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11。
- Web 全量首轮通过 2101/2105。安装切换期间四项真实重定向测试读取 GLB 报 ENOENT，另有 Vite 库入口解析及 getProjectUserEditing 导出失败。固定依赖后复测 Web 26 个文件 220/220，含重定向全部 12 项。rigs 三项复测通过。撤销后立即检查曾遇到 REVISION_CONFLICT，现先等两端显示目标修订，再检查输入哈希。
- 协议 3、4 浏览器脚本及 Web 应用 12 项通过。桌面首次长按 Command-Q 在 1.6 秒未见提示，单独复测及完整 36 项均通过，含失焦取消与全屏。最终未签名应用四项通过，耗时 22 秒。p41-consistency 与 p41-capabilities 复测通过，涵盖关联 glTF、FBX、断点续传、1000 条命令、几何转换、动画键与双端重开。
- 本轮未配置 DREAMLOOM_TEST_INFERENCE_URL 或 DEEPSEEK_API_KEY，未运行实时模型对话。上版对话结果单列。多指输入由 Chromium CDP 生成。实体触屏、发行签名、Windows 与 Linux 未验收。

### 复测命令

在 DreamLoom 根目录运行，浏览器使用本机 Chrome。下列组名可分开运行，安装期间避免并发启动 Vite。

```sh
pnpm install --offline --lockfile-only
pnpm install --offline --frozen-lockfile
node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs ../theatre/packages/workbench/dist
pnpm --filter @dreamloom/web build
pnpm --filter @dreamloom/desktop build
pnpm --filter @dreamloom/web exec tsc -p tsconfig.stage-e2e.json --noEmit
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage test/reproducible-build.test.ts --maxWorkers=2)
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/stage-protocol.integration.test.ts test/stage-real-rig.integration.test.ts --maxWorkers=2)
export DREAMLOOM_TEST_WEB_DIST=1
export CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
for name in stage-sharing stage-protocol4 p41-consistency p41-capabilities; do
  node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/$name.mts
done
for group in pose rigs ik complex touch path timeline motion layers recipes; do
  node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/p41-gestures.mts "$group"
done
```

## studio.7.6 验收

起点为 DreamLoom `7abef701`、DreamBird `858cbf1d4`。最终 SDK 来自 DreamBird `6f6479ce3`。本轮在 macOS arm64、Node 24.15.0、pnpm 10.33.2 下执行。下文的旧版本记录保留当时结果。

### 场景编辑

六组共 25 项通过。沿用下节的双 Chromium、真实 Fastify、临时 SQLite 和对象存储。编辑者与受委托 Agent 在同一场景对照，另一上下文观察同步。手势测试使用固定工具调用驱动聊天，真实推理另列。手势页面由 Vite 加载已经安装的 SDK。排除会话、请求号、时间戳、撤销记录编号、视角及临时选区。新生成的动画 ID 按引用解析后逐通道比较，既有 ID 保持不变。旋转按四元数正负等价比较。耗时包含页面、交互、传输、历史和重开，并发负载影响较大。

| 场景 | 检查结果 | 耗时 |
| --- | --- | --- |
| 内置骨架 | Manny Mixamo 的静态及 0、1、1/30 秒 FK、静态局部和全身 IK。Manny UE、Quinn UE、Quinn Mixamo 分别完成三种操控 | 前六项 21.904、19.324、21.498、28.782、17.597、15.555 秒。其余三项 47.631、34.700、39.917 秒 |
| 导入模型 | 通过文件选择器导入 X Bot 和 [Quaternius](https://quaternius.com/packs/universalanimationlibrary.html) 原始 GLB，核对库摘要格式、65 根骨骼和放置。各自局部及全身 IK 逐次对照、撤销、重做、重开到 v18。X Bot 两种残差为 0.114186 和 0.0000075 米，Quaternius 为 0.096030 和 0.000467 米 | 29.631 和 142.992 秒 |
| 双腕 | Studio 依次拖动左右手，各自撤销至原姿势。Agent 用同一对目标单次全身求解，左右手残差 0.012402 和 0.012411 米，预检无写入，历史及重开到 v8。这里验证目标和历史，未执行双指同时拖动 | 17.551 秒 |
| 已有姿势轨 | Manny Mixamo 在 1 秒拖动 45 像素，Agent 从同一起点执行 adjustPose。局部及全身 IK 的 65 根骨骼位移、旋转最大差均为 0。检查 0 和 2 秒键、默认姿势、曲线、当前键 ID 和历史，重开到 v13 | 36.457 和 33.677 秒 |
| 时间轴 | 单键、同轨双键、双轨四键、两对象三轨六键、双轨 66 键、曲线出入手柄。核对选中和未选键以及两端显示 | 27.632、20.342、23.083、20.675、27.019、23.465 秒 |
| 路径 | 点移动 v8、对齐和自由切线 v16，比较另一侧手柄及重开结果 | 33.537 和 18.546 秒 |
| 动画 | 步行动作衔接、5 fps 烘焙 51 帧共 68 通道、147 项修改分两片简化，重启后撤销重做到 v29。步行接跑步 200 ms、跑步接右转 175 ms 对照到 v19。平滑 0.5、时间指数 2、首尾闭合，检查草稿、区间外 7 秒键及历史到 v30 | 141.802、14.968、21.634 秒 |

用关节世界坐标逐段求和得到手臂最大伸展距离。目标超出该范围 0.168955 米，实测与这个物理下限相差 0.003369 米。新增断言核对肩部固定、臂长不变及超出下限小于 1 厘米，复测局部与全身各 32.589、31.528 秒。

定时姿势的局部 IK 向目标移动 0.212648 米，残差 0.172324 米。初次实验套用静态姿势的半距界限约 0.171 米时超出约 1.6 毫米。全身 IK 移动 0.281352 米，残差 0.091215 米。定时用例独立检查方向、目标距离改善、残差上限 0.18 和 0.10 米，另逐骨骼对照，误差阈值 1e-5。静态用例保留半距要求。残差记录求解结果与目标的距离，不作为两种模式间的差值。

### 回归和问题复测

- SDK 在 studio.7.5 上运行 Scene、Core、utils、saaz 共 337 套 2987 项和 8 个快照，浏览器 10 项通过。未出现 Jest 强制终止 Worker。复查后脊柱和烘焙覆盖的新增测试先失败 3 项，修复后在 studio.7.6 上运行 poseMode、collaboration、animationStrips 共 81 套 682 项通过。覆盖底层姿势键新增、替换、移动和删除均被拒绝，撤销及仅烘焙对象时允许编辑。保留 Three.js CJS 弃用提示及 WorkbenchViewport 既有的 import 类型规则警告。
- Web 全量 211 文件 2105 项、Server 全量 122 文件 1390 项通过。5、20、50 MiB 模型测试依次用时 3.936、5.430、12.798 秒。Stage 全组 119 项、最终权威和真实骨架 20 项、Web Stage 与 SDK 归档 220 项通过。各轮含重复测试，不累加。
- stage-runtime 5 项、script-core 443 项、agent-runtime 119 项、agent-service 30 项和 desktop 205 项通过。新增背压用例用真实 TCP 客户端暂停读取 16 MiB 响应，停止后释放写端。停止相关改动后复测 Server 路由 27 项、独立服务 29 项通过。
- 桌面双会话先在独立进程复现第一场景未写入。修复后内嵌和独立模式均通过，去掉原测试的子进程跳过条件。桌面摄影棚和 Agent 合跑 27 项通过，1 项被导出通知遮挡。移开鼠标并等待通知消失后，原摄影棚两项均通过。最终制品双会话 2/2，未签名 macOS 应用的中文路径重启、令牌隔离、单实例和 Stage 路由 4/4。
- 协议 3 共享、离线重连和协议 4 双人及 Agent 到 v12 通过。p41-consistency 覆盖建模与混合选区、1000 条原子事务、独立导入及用户撤销重做重开。
- p41-capabilities 重开后点击整行曾误触 BoxCopy 的可见性开关，随后检查 AgentTwin 时仍读到上个对象的值。改为定位大纲行内的准确对象名，额外检查可见性按钮，保留原位置、关键帧和资源断言。重跑通过。应用级四个文件 12 项通过。动画组与多套浏览器和全量回归并行时，精修重放的聊天 POST 已返回 200，但 30 秒内未读完响应。保留原超时和断言，在负载降低后重跑全组通过。
- Web 生产构建 53.17 秒，桌面及 SDK 生产构建通过。SDK、宿主七包和浏览器专项的 TypeScript 检查通过。Vite 大块、工作区循环依赖和旧依赖弃用提示保留。
- Server、stage-runtime 和隔离安装消费者补齐 @types/three 0.187.0，离线锁文件生成与冻结安装通过。独立消费者只使用仓库归档和本机 pnpm 缓存，对照 Web、Server、stage-runtime、SDK 源仓库构建文件，Worker 和 WASM 摘要一致，WASM 编译通过。最终复查两包类型和制品 14 项通过。

### 真实模型与桌面

通过 Electron 实际启动系统与独立 Agent 子进程，在临时用户目录新建协议 4 场景。调用聊天 API，模型依次调用 inspect_camera_studio 和 edit_camera_studio_stage。按工具调用 ID 和场景 ID 核对成功输出。检查修订 1 的 LiveBox 为 box、位置 (1, 2, 3)，用户撤销回初始对象数据，重做到修订 3。经目录路由离开、刷新文档、重开同一场景核对修订和全部静态对象。最终通过，用时 35.840 秒，包含模型已缓存的提示词前缀。此项使用真实模型，覆盖场景检查及放置，其他手势重放用固定输入。

外部 DeepSeek 请求返回 HTTP 402 Insufficient Balance。本机 Qwen3 8B Q4_K_M 使用已有权重，SHA-256 为 `a3de86cd1c132c822487ededd47a324c50491393e6565cd14bafa40d0b8e686f`。临时 llama.cpp b13525 仅监听回环地址，退出后清理运行目录。首次 40960 上下文不足，完整输入约 5 万 token。改用 65536 后冷启动经历首输出超时及重试。测试期间一次在 Web 构建中启动导致 404，一次强制刷新触发桌面离开保护，另有两次按按钮名称定位超时。最终通过应用目录路由正常离开，保留保存和重开断言。

macOS 控制台只读查询仍为 `CGSSessionScreenIsLocked=Yes`、`loginwindow`。上次原生按键释放或失焦取消、持续 Command-Q、全屏窗口控件失败仍待解锁前台复核。未执行发行签名、Windows 和 Linux 系统验收。

### 复跑

沿用 studio.7.3 下列命令和临时目录。SDK 增量 Jest 范围为 `packages/workbench/src/scene/{poseMode,collaboration,animationStrips}`，宿主全量 Vitest 使用三个工作进程。浏览器分组和真实推理的追加命令如下。真实推理需要已构建的 Web 和桌面应用。将 MODEL 指向独立准备的本机权重，在另一个终端运行推理服务。外部提供商可省略本机服务和 DREAMLOOM_TEST_INFERENCE_URL，通过进程环境提供 DEEPSEEK_API_KEY，调用会产生服务费用。

```sh
pnpm install --offline --lockfile-only
pnpm install --offline --frozen-lockfile
node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs ../theatre/packages/workbench/dist
(cd packages/agent-runtime && node ../../scripts/with-temp-dir.mjs vitest run test/sse.test.ts)
for group in pose rigs ik path timeline motion; do
  node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/p41-gestures.mts "$group"
done
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs @playwright/test test camera-studio.spec.ts camera-agent.spec.ts --output="$WORK/camera-final" --reporter=line)
llama-server --model "$MODEL" --alias camera-test --host 127.0.0.1 --port 19468 --no-webui --jinja -np 1 -c 65536 --override-kv qwen3.context_length=int:65536 --rope-scaling yarn --rope-scale 2 --yarn-orig-ctx 32768 -ctk q8_0 -ctv q8_0 --temp 0 --reasoning off --no-warmup
DREAMLOOM_TEST_INFERENCE_URL=http://127.0.0.1:19468/v1 node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/desktop/e2e/live-camera.mts
```

## studio.7.3 验收

本轮起点为 DreamLoom `b51d70bf` 和 DreamBird `ef93517a4`。环境为 macOS arm64、Node 24.15.0、pnpm 10.33.2。DreamBird `858cbf1d4` 对应 Workbench `2.10.0-rc.1-studio.7.3`，Core 延用 studio.6。数据、部署和回退见[实现报告](p4-1-implementation-report.md)。

### 单人 Studio 与受委托 Agent

`apps/web/e2e/p41-gestures.mts` 在最终制品上分五组执行，17 项全部通过。每项新建场景，用两个独立 Chromium 上下文登录编辑者 Bob 和观察者 Alice。实际运行 Fastify、SQLite 临时库、本地对象存储、聊天工具及 WebSocket 编辑器。模型端由本地 HTTP 服务按用例返回固定工具调用。观察端检查同步，不参与并发写入。协议 3 和协议 4 多人回归另列。

鼠标操作后核对权威状态和双端显示，撤销回相同业务起点再由 Agent 重放。每次编辑检查修订只增加一次。路径、曲线和骨骼会读取交互结果构造重放参数，另行断言对侧手柄、方向、位移、角度或未编辑分量。数值比较针对目标误差，持久化对象逐项比较。会话、提交时间、请求号、撤销记录编号、视角和本地选区排除。独立烘焙会为新片段、轨道及动作生成不同 ID，比较时通过实际引用取得各层数据，核对轨道类型、片段参数、全部通道和键。原有轨道、路径点与已存在的键保留 ID。历史恢复比较对应步骤完整的动画文档。

| 组 | 观察结果 | 运行时间 |
| --- | --- | --- |
| pose | Manny Mixamo 静态 FK、0 秒、1 秒、1/30 秒的 FK、局部 IK、全身 IK。输入 0.033 后仍只有 0、1/30、2 秒三个键 | 17.984、14.600、18.361、20.851、17.995、16.950 秒 |
| rigs | Manny UE、Quinn UE、Quinn Mixamo 分别完成 FK、局部 IK、全身 IK，各到 v24 | 35.063、34.357、38.038 秒 |
| path | 控制点 v8、对齐和自由切线 v16。对齐时对侧长度为 4/3，自由时对侧保持不变 | 16.015、12.692 秒 |
| timeline | 单键、双键、位置 X/Y 双轨四键、双轨 66 键各到 v9。出入曲线手柄到 v17 | 18.506、16.438、18.168、26.628、16.136 秒 |
| motion | 真实 Walk In Place 连续两段。支撑脚匹配后入段从 1000 移到 800 ms。5 fps 烘焙含末帧共 51 帧，3 个对象通道和 65 个骨骼通道。误差 0.01 简化 153 个对象键到 6 个。147 个修改分两片，清单和两片响应成功。匹配、烘焙、简化依次撤销和重做，最终 v29 | 129.369 秒，增加服务端重启后 139.634 秒 |

IK 断言检查方向、目标距离改善、同一输入的姿势数据及两端手腕位置。四套骨架按 Manny Mixamo、Manny UE、Quinn UE、Quinn Mixamo 排列，局部 IK 手腕残差分别为 0.101503、0.154670、0.151901、0.105586 米，全身 IK 为 0.003801、0.000204、0.000313、0.000953 米。两种算法的剩余误差不同，局部 IK 的目标距离须小于起始距离的一半。

重启专项在第 23 次修订后关闭两端页面连接和 Fastify 实例，使用原 SQLite 文件、资产目录和端口重新启动服务，原 Chromium 上下文回到相同场景。检查重启前后修订一致、完整动画文档相等和两端烘焙片段显示。再用界面连续撤销三次、重做三次，每一步比较对应的完整文档，最后刷新两端复核。测试重建服务实例，Node 测试进程保持运行。

### 测试、构建和失败复测

按开发顺序执行完整回归，修改后复测受影响模块。以下各行包含重叠用例，数量不累加。

| 项目 | 实际结果 |
| --- | --- |
| DreamBird | Scene、Core、utils、saaz 共 337 套 2983 项，另有 8 个快照。非场景和跨模式检查 55 套 257 项，时间轴相关 5 套 37 项。最终历史校验变动后重跑 collaboration 49 套 409 项和 domainBake 6 项通过。SDK 浏览器 10/10。未见 Jest 强制结束 Worker。Three.js CJS 弃用警告仍在。变动文件 ESLint 0 错误，5 条既有规则警告 |
| 主机 | script-core 443 项，回执调整后相关 42 项。agent-runtime 119 项。stage-runtime 从 4 项增至 5 项，真实 HTTP 分别延迟申请与提交响应 10.25 秒，读取和显式短超时按预期中止。agent-service 30 项含无头摄影棚。desktop 205 项。Web 全量 211 文件 2105 项，最终 Stage 和制品 26 文件 220 项 |
| 服务端 | 全量 122 文件 1390 项通过。并发运行的 Stage 复测 118/119，50 MiB 用例超过 20 秒。最终制品原样独立重跑该文件 4/4，5、20、50 MiB 有效模型分别 1.570、3.395、8.895 秒。权威存储和协作迁移等另 4 项通过 |
| 生产构建和安装 | SDK 依赖及 Workbench 构建、SDK 与浏览器类型检查、宿主七包及 Stage E2E 类型检查通过。Web 最终构建 27.86 秒，桌面构建通过。Vite 仍有大块提示。离线冻结安装和隔离消费者验证通过，核对 Web、服务端和 SDK 构建目录的运行时、权威模块、姿势、动作、Worker 和 WASM 字节，编译 WASM 成功 |
| 浏览器 | 协议 3 的共享、离线和重连通过。协议 4 两人和 Agent 到 v12。`p41-consistency` 通过 1000 条事务、导入隔离和重开。`p41-capabilities` 通过跨对象旋转与姿势键同批平移、1/30 秒移动和复制冲突整批回滚、委托历史及重开。应用四文件 12/12 通过 |
| 桌面 | Electron 摄影棚、Agent、退出和外壳合跑 32 通过、3 失败、1 项按原项目条件跳过。双会话案例仅在 desktop 执行，camera-subprocess 已有条件见 `camera-agent.spec.ts:750`。临时目录打包 macOS arm64 应用，中文路径重启、令牌隔离、单实例及 Stage 路由 4/4。打包应用退出 1/3 |

桌面失败为 `quit-shortcut.spec.ts:109,126` 的释放按键或失焦取消、持续按住 Command-Q，以及 `smoke.spec.ts:114` 的全屏窗口控件。开发版三项单独重跑仍失败，打包版两个按键用例也复现。原生驱动等待退出提示超时，全屏后控件仍存在。只读查询返回 `CGSSessionScreenIsLocked=Yes`，前台为 `loginwindow`。需要在解锁的 macOS 前台复测。未改跳过条件、焦点判断或断言。外部真实大模型对话、发行签名、安装器与其他操作系统未验收。

开发期间首次打包因面板跨 TypeScript 工程导入及可选编辑器引用失败，改为注册时传入预算。大选区最初以 0.1 秒递增，与 24 fps 网格不对齐，改用每三帧一个键。额外的 1/30 秒测试保留非网格时间冲突断言。恢复测试中先纠正了样本时长与时间轴不一致及恢复参数缺少 state 的错误。精修在重负载下曾发生数据库已提交而确认请求中止，重做按钮保持禁用。修复传输等待时间后按原操作复验，密集事务测试允许等待 45 秒，普通操作保持 12 秒。单次用时包含渲染、工具调用、历史和刷新，不作为服务延迟上限。

### 本轮主要执行命令

沿用下方 studio.6.1 命令段的 `WORK`、Node、Chromium 和临时打包目录约定。下列路径以两个仓库同级存放为例。构建和测试均使用仓库锁定依赖。打包命令生成的候选归档按版本重命名，已提交的项目直接执行冻结安装。

```sh
cd ../theatre
ignore='/(\.worktrees|\.claude)/'
for name in utils saaz core workbench; do pnpm --filter @dreamerbird/$name build; done
pnpm --dir packages/workbench pack --pack-destination "$WORK"
pnpm --filter @dreamerbird/workbench typecheck
node node_modules/jest/bin/jest.js packages/workbench/src/scene packages/core/src packages/utils/src packages/saaz/src --maxWorkers=4 --modulePathIgnorePatterns="$ignore" --silent
node node_modules/jest/bin/jest.js packages/workbench/src/scene/collaboration --maxWorkers=3 --modulePathIgnorePatterns="$ignore" --silent
node node_modules/jest/bin/jest.js packages/workbench/src/scene/collaboration/domainBake.test.ts --runInBand --modulePathIgnorePatterns="$ignore" --silent
git diff --name-only ef93517a4..858cbf1d4 -- packages | xargs pnpm exec eslint --rulesdir ./devEnv/eslint/rules
pnpm --filter workbench-browser-tests exec tsc -p tsconfig.json --noEmit
pnpm --filter workbench-browser-tests exec playwright test --output="$WORK/sdk-browser" --reporter=line

cd ../DreamLoom
pnpm install --offline --frozen-lockfile
node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs ../theatre/packages/workbench/dist
pnpm --filter @dreamloom/script-core build
pnpm --filter @dreamloom/web build
pnpm --filter @dreamloom/desktop build
export DREAMLOOM_TEST_WEB_DIST=1
for name in stage-runtime script-core agent-runtime server agent-service desktop web; do
  pnpm --filter @dreamloom/$name exec tsc --noEmit
done
pnpm --filter @dreamloom/web exec tsc -p tsconfig.stage-e2e.json --noEmit
for package in packages/stage-runtime packages/script-core packages/agent-runtime apps/desktop apps/agent-service; do
  (cd "$package" && node ../../scripts/with-temp-dir.mjs vitest run)
done
for package in apps/server apps/web; do
  (cd "$package" && node ../../scripts/with-temp-dir.mjs vitest run --maxWorkers=4)
done
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/stage*.test.ts --maxWorkers=3)
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/stage-model-blobs.test.ts)
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/stage-authority*.test.ts test/stage-collaboration*.test.ts --maxWorkers=2)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage test/reproducible-build.test.ts --maxWorkers=3)
for name in stage-sharing stage-protocol4 p41-consistency p41-capabilities; do
  node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/$name.mts
done
for group in pose rigs path timeline motion; do
  node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/p41-gestures.mts "$group"
done
node scripts/with-temp-dir.mjs @playwright/test test -c playwright.app.config.ts stage-modeling.spec.ts agent-stage-copy.spec.ts stage-editor.spec.ts set-stage-create.spec.ts --output="$WORK/app" --reporter=line
cd apps/desktop && node ../../scripts/with-temp-dir.mjs @playwright/test test camera-studio.spec.ts camera-agent.spec.ts smoke.spec.ts quit-shortcut.spec.ts --output="$WORK/studio" --reporter=line
node ../../scripts/with-temp-dir.mjs @playwright/test test quit-shortcut.spec.ts smoke.spec.ts --grep 'macOS cancels quit|continuous Command-Q|macOS fullscreen' --output="$WORK/native-recheck" --reporter=line
```

macOS 临时应用沿用下方打包和签名命令，将输出子目录换成 `packaged73`。未更改本机发行包或签名设置。

## studio.6.1 历史结果

本轮起点为 DreamLoom `fb726f1d` 和 DreamBird `16784cded`。环境为 macOS arm64、Node 24.15.0、pnpm 10.33.2。最终制品为 Core `2.10.0-rc.1-studio.6` 和 Workbench `2.10.0-rc.1-studio.6.1`。以下区分开发中回归、制品复测和专项，重叠用例不累加。

### 单人 Studio 与 Agent

`apps/web/e2e/p41-gestures.mts` 七项合并执行全部通过。每项新建协议 4 场景，两个独立 Chromium 上下文分别作为编辑者和观察者。服务端使用 Fastify、临时 SQLite 和本地对象存储。测试用本地 HTTP 服务按固定序列返回模型工具请求，实际调用聊天、编辑器 WebSocket、Agent 委托和协议 4 权威。未调用外部生成式模型。

每项先执行真实鼠标操作，撤销、重做，再撤销到相同业务基线，调用 Agent 等价操作，复核个人撤销、重做和两端重开。每次写入只增加一个修订，两端需显示相同版本。比较范围为下表指定业务对象，不比较会话、时间戳、请求 ID、历史记录编号、视口及本地选区。对象、点和键的 ID 保留。读取投影用于鼠标定位，不直接修改场景。

| 操作 | 核验结果 | 最终修订 |
| --- | --- | --- |
| 初始 FK | Escape 放弃预览后原修订仍有效。左臂旋转使手腕移动 0.28531 m | 8 |
| 时间键 FK | 在第 0 秒已有姿势键上修改左臂。键元数据、右臂和静态属性不变，Agent 用 `applyCustomPose` 重放 | 9 |
| 局部 IK | Y 轴拖动，手腕位移 0.28217 m，目标残差 0.10150 m | 8 |
| 全身 IK | Y 轴拖动，手腕位移 0.34079 m，目标残差 0.00381 m | 8 |
| 路径 | 拖动首点后用 `editPath` 按原点 ID 重放。路径属性和点数组精确相等，双端坐标按界面显示取三位小数 | 8 |
| 单键 | `position.x` 第 2 秒键移至第 3 秒，第 1、4 秒键不变 | 9 |
| Shift 框选 | 两个键从第 1、2 秒一起移至第 2、3 秒，保留第 4 秒键。两种时间轴测试均以 `editTimelineKeys` 重放，整轨精确相等，双端屏幕标记相对位置按两位小数核对 | 9 |

骨架使用内置 Manny Mixamo。静态 FK 和两种 IK 从用户租约请求读取目标参数，由 Agent 先验证再执行 Pipe，核对全部 65 骨的持久化值。显示四元数按正负等价计算欧氏距离，双端旋转及腕部坐标误差小于 `1e-5`，已有姿势键的持久化旋转误差小于 `1e-10`。IK 检查目标轴、实际移动和残差降至初始距离的一半以下。局部 IK 在该目标仍有约 10 厘米残差。

### 回归与问题处理

| 范围 | 执行结果 |
| --- | --- |
| DreamBird | 场景、Core、utils、Saaz 四进程回归 337 套件、2975 项、8 个快照全通过，42.237 秒，无 Worker 退出警告。Workbench 场景外 53 套件中 235/237 首次通过，两个用例并行时超过默认 5 秒。原超时配置串行复测两个文件和两项架构检查，4 套件 39 项通过，12.232 秒。 |
| SDK 构建和浏览器 | utils、Saaz、Core、Workbench 构建，Workbench 和 browser-tests 类型检查，Core 和 Workbench 打包通过。macOS 默认 Chromium 10/10 通过，19.9 秒。ESLint 显式指定规则目录，0 错误，3 项类型导入警告。 |
| 宿主全量 | studio.6 阶段 stage-runtime 4、script-core 442、agent-runtime 119、agent-service 30、桌面 205、Web 211 文件 2105 项通过，Web 用时 195.35 秒。服务端初跑 50 MiB 用例超时，更新浏览器 Agent 回归和 SDK 后全量 122 文件 1390 项通过，39.87 秒。模型分片 4 项单独通过，5、20、50 MiB 分别用时 1616、3234、8027 毫秒。 |
| 制品与类型 | 离线冻结安装、五包独立安装、锁文件和摘要验证、WASM 编译、Worker 及关键模块与构建产物比对通过。宿主七包类型检查和 Web E2E 专项类型检查通过。Web、桌面生产构建成功。保留 Three CJS 弃用、API Extractor、Web 分块、桌面 import.meta 警告。 |
| studio.6.1 复测 | Web 摄影棚、可复现构建与生产 Worker 27 文件 221 项通过，31.10 秒。桌面建模资产和独立 Agent 无头 Chromium MCP 测试通过。Web Playwright 四个文件 12 项通过，2.9 分钟。macOS Electron 摄影棚与 Agent 27 项通过，4.2 分钟。已有 `camera-agent.spec.ts:750` 的双会话断流用例在 desktop 通过，在 camera-subprocess 按原条件跳过 1 项。 |
| 协议与一致性 | studio.6 阶段 `stage-sharing`、`stage-protocol4`、`p41-consistency` 和 `p41-capabilities` 均成功。旧协议三次同步 133、166、4875 毫秒，末次含断线恢复。studio.6.1 上 `p41-capabilities` 一次失败只保留了截断输出，原因未确定。单独原命令重跑 14 个检查点全部通过。手势开发期间一次切换上下文时 Vite 打印 ECONNRESET，七项合并复测正常。 |

Worker 排查先用 `--detectOpenHandles --runInBand`，306 套件 2700 项未报泄漏。并行退出跟踪找到在线状态订阅清理的 15 秒计时器和对象属性缓存的 5 秒计时器。修复后用原四进程配置验证，未加强制退出参数。SDK 浏览器曾遇到强制 SwiftShader 后 WebGL 不可用或 R3F 截图差 345 像素。macOS 使用系统图形后端并等待场景加载后，沿用原始基准图和 10 像素阈值通过。

### 桌面外壳与本机打包

首次外壳和退出测试 6/8 通过。旧场景的升级按钮在画布前占用 16 像素。宿主 `6fb34a3d` 把按钮移入工具栏，保留画布顶边断言，增加按钮位置、点击激活协议 4、状态和画布检查。更新后 Web 和桌面类型检查、Web 构建（24.97 秒）通过。复测窗口拖动区域和快照恢复、导出、关闭失败重试两个用例，2/2 通过，1.1 分钟。重新打包的 macOS arm64 应用通过中文路径重启持久化、令牌隔离、单实例和 Stage 路由 4/4，20.7 秒。

另一个失败见 `quit-shortcut.spec.ts:133`。长按 Command-Q 后第 1.6 秒提示消失。开发版诊断记录到按住期间焦点转到已安装的 DreamHorse，原生逻辑在失焦后取消退出。打包版退出套件 2/3 通过，长按用例也曾失败。打包版记录焦点时，第 1.6 秒保持前台的运行通过。移除诊断后，原用例分别在开发版（5.9 秒）和打包版（4.9 秒）独立复测通过。未改退出逻辑、计时、断言或测试跳过条件。桌面焦点竞争仍可能导致该项波动。

本轮在 macOS arm64 构建并运行临时签名的 .app，未验证发行签名、安装器、其他平台及真实外部模型对话。测试覆盖边界见[能力矩阵](p4-1-capability-matrix.md)。

### 本轮执行命令

下方保留主要参数，临时输出路径统一写作 `$WORK`。在 DreamLoom 根目录准备项目临时目录，设为绝对路径。独立安装需本机 pnpm 缓存。浏览器可通过 `CHROMIUM_PATH` 指定本机 Chrome。打包验收使用临时输出目录和原测试文件副本，避免改写现有 release。

```sh
WORK="$(mktemp -d "$PWD/.tmp/p4-XXXXX")"
export WORK
# DreamBird
cd ../theatre
ignore='/(\.worktrees|\.claude)/'
node node_modules/jest/bin/jest.js packages/workbench/src/scene packages/core/src packages/utils/src packages/saaz/src --maxWorkers=4 --modulePathIgnorePatterns="$ignore" --silent
git ls-files 'packages/workbench/src/*.test.ts' 'packages/workbench/src/*.test.tsx' | grep -v '/scene/' | xargs node node_modules/jest/bin/jest.js --maxWorkers=4 --modulePathIgnorePatterns="$ignore" --silent --runTestsByPath
node node_modules/jest/bin/jest.js packages/workbench/src/panels/OutlinePanel/sharedOutline.test.tsx packages/workbench/src/integration-tests/projectUserEditing.test.tsx devEnv/crossModeAnchors.test.ts devEnv/domainAnchor.test.ts --runInBand --modulePathIgnorePatterns="$ignore" --silent
for name in utils saaz core workbench; do pnpm --filter @dreamerbird/$name build; done
pnpm --filter @dreamerbird/workbench typecheck
for name in core workbench; do pnpm --dir packages/$name pack --pack-destination "$WORK"; done
pnpm --filter workbench-browser-tests exec tsc -p tsconfig.json --noEmit
pnpm --filter workbench-browser-tests exec playwright test --output="$WORK/sdk-final" --reporter=line
git diff --name-only 16784cded..ef93517a4 -- packages | xargs pnpm exec eslint --rulesdir ./devEnv/eslint/rules

# DreamLoom
cd ../DreamLoom
pnpm install --offline --lockfile-only
pnpm install --offline --frozen-lockfile
node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs
pnpm --filter @dreamloom/web build
pnpm --filter @dreamloom/desktop build
export DREAMLOOM_TEST_WEB_DIST=1
export CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
for name in stage-runtime script-core agent-runtime web server desktop agent-service; do
  pnpm --filter @dreamloom/$name exec tsc --noEmit
done
pnpm --filter @dreamloom/web exec tsc -p tsconfig.stage-e2e.json --noEmit
for pkg in packages/stage-runtime packages/script-core packages/agent-runtime apps/server apps/agent-service apps/desktop apps/web; do
  (cd "$pkg" && node ../../scripts/with-temp-dir.mjs vitest run)
done
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/stage-model-blobs.test.ts)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage test/reproducible-build.test.ts test/workbench-worker.test.ts)
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs vitest run test/modeling-assets.test.ts)
(cd apps/agent-service && node ../../scripts/with-temp-dir.mjs vitest run test/headless-camera.test.ts)
for name in stage-sharing stage-protocol4 p41-consistency p41-capabilities p41-gestures; do
  node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/$name.mts
done
node scripts/with-temp-dir.mjs @playwright/test test -c playwright.app.config.ts stage-modeling.spec.ts agent-stage-copy.spec.ts stage-editor.spec.ts set-stage-create.spec.ts --output="$WORK/app" --reporter=line
cd apps/desktop
node ../../scripts/with-temp-dir.mjs @playwright/test test camera-studio.spec.ts camera-agent.spec.ts --output="$WORK/studio" --reporter=line
node ../../scripts/with-temp-dir.mjs @playwright/test test smoke.spec.ts quit-shortcut.spec.ts --output="$WORK/smoke" --reporter=line
mkdir -p "$WORK/packaged/e2e"
cp e2e/packaged.spec.ts e2e/executable.ts "$WORK/packaged/e2e/"
cp playwright.packaged.config.ts package.json "$WORK/packaged/"
ln -s "$PWD/node_modules" "$WORK/packaged/node_modules"
CSC_IDENTITY_AUTO_DISCOVERY=false node ../../scripts/with-temp-dir.mjs electron-builder --mac --dir --publish never --config.directories.output="$WORK/packaged/release"
node ../../scripts/with-temp-dir.mjs @playwright/test test -c "$WORK/packaged/playwright.packaged.config.ts" --output="$WORK/pkg-results" --reporter=line
app="$WORK/packaged/release/mac-arm64/DreamHorse.app"
codesign --force --deep --sign - "$app"
DREAMLOOM_TEST_DESKTOP_EXECUTABLE="$app/Contents/MacOS/DreamHorse" node ../../scripts/with-temp-dir.mjs @playwright/test test quit-shortcut.spec.ts --output="$WORK/app-quit" --reporter=line
node ../../scripts/with-temp-dir.mjs @playwright/test test camera-studio.spec.ts smoke.spec.ts --grep 'window drag regions|restores snapshots' --output="$WORK/legacy" --reporter=line
node ../../scripts/with-temp-dir.mjs @playwright/test test quit-shortcut.spec.ts --grep 'continuous Command-Q' --output="$WORK/quit-dev" --reporter=line
DREAMLOOM_TEST_DESKTOP_EXECUTABLE="$app/Contents/MacOS/DreamHorse" node ../../scripts/with-temp-dir.mjs @playwright/test test quit-shortcut.spec.ts --grep 'continuous Command-Q' --output="$WORK/quit-pkg" --reporter=line
```

## studio.5 历史记录

studio.5 交付使用 DreamBird `3917ae754`、`16784cded` 和 DreamLoom `269264bc` 锁定的 Workbench `2.10.0-rc.1-studio.5`。以下记录区分最终制品复测与此前执行的全量回归，重复覆盖不累计计数。

| 检查 | 最终制品实测 |
| --- | --- |
| SDK | 聚焦 4 个文件 27 项通过。场景全量 306 套件 2700 项通过，32.641 秒，Jest 仍提示有 Worker 退出时被强制终止。类型检查、生产构建和打包通过。 |
| 独立安装 | 项目离线冻结安装及独立消费者安装通过。临时目录安装 115 个依赖，下载 0 个。五个 SDK 归档与锁文件校验一致。独立消费者能加载权威入口、编译 WASM，协作模块、WASM、Worker 与两个修复模块的摘要和源码构建相同。 |
| 宿主 | 服务端摄影棚 16 文件 118 项通过，21.34 秒。Web 制品与共享 Agent 测试 42 项通过。Web、桌面生产构建通过。后台 MCP 生产 Chromium 测试通过，24.755 秒。Web、服务端、桌面、独立 Agent、摄影棚 E2E 严格类型复测通过。模型和跨剧目导入、旧 WebSocket 冲突两项应用复测通过，36.9 秒。Web Worker 慢启动、超时与恢复验证通过，桌面生产 Worker 与 WASM 联合执行通过。 |
| 双 Chromium | 四个脚本全部通过。协议 3 同步耗时 57、98、4934 毫秒，末次包含断线恢复。协议 4 验证授权、冲突、Manny Mixamo、关键帧回滚和人机交替编辑。`p41-consistency.mts` 依序验证 X 平移、Z 旋转、X 缩放、XZ、XY、YZ 平面缩放和等比缩放。继续执行混合拆分、断线续传、关联 glTF、FBX、1000 条事务及跨剧目副本编辑、撤销重做和重开。 |
| macOS Electron | 其余 20 个项目用例中 19 项通过，耗时 1.9 分钟。Male、Female 分别在编辑器和后台执行局部及全身 IK，检查第 0、1 秒两个姿势键。覆盖后台切割与重开、相机导出、动画恢复和双会话。`camera-agent.spec.ts:750` 的既有条件仅在 desktop 项目执行双会话断流测试，该项目通过，camera-subprocess 项目跳过 1 项。连同前一组 8 项，共 27 项通过。 |

平面缩放初次选取 XZ 控件的坐标有误，按实际拾取块位置修正。随后 YZ 切换至等比缩放连续复现未提交。浏览器跟踪显示租约申请成功，之后直接释放。显式结束 Agent 回合、等待绘制和重新选择对象后仍复现。SDK 修复后，YZ 的三轴结果为 `[1, 1.2589973042151068, 1.3268123126612725]`，撤销后从单位缩放开始拖动等比块，三个分量均为 `1.3427697017850024`。两条路径逐轴核对并保留相同的用户历史断言。

## studio.4 及宿主验收

本轮从 DreamLoom `37b4a2cb`、DreamBird `64bc132d3` 开始。SDK 修复为 `d2a693457`，宿主锁定制品为 `255373e2`。下方旧版结果按执行阶段保留。优先验证新建单人协议 4 场景内用户与 Agent 的交替操作，同时回归旧场景和多人协议。

| 检查 | 本轮结果 |
| --- | --- |
| DreamBird 场景 | 304 套件 2695 项通过，30.995 秒。Jest 报一个 Worker 未正常退出，主进程退出码 0。 |
| SDK 构建及安装 | Workbench 类型检查、生产构建、打包通过。五个 SDK 包隔离目录离线冻结安装通过，协作模块、WASM 和 Worker 摘要与源码构建产物相同。安装提示现有工作区循环依赖及 Three 类型 peer 依赖。 |
| DreamLoom 包与服务 | stage-runtime 4、script-core 442、agent-runtime 119、服务端 1388、agent-service 30、桌面 205 项通过。服务端耗时 43.25 秒。 |
| Web | 全量 211 个文件中 210 个直接通过，2104 项通过，1 项失败。Sonner 已插入提示节点，动画挂载前元素仍不可见。保留可见性和原图断言，等待挂载完成后复测 `test/props-view.test.tsx`，9 项通过。最终全量复测 211 个文件、2105 项全部通过，耗时 104.16 秒。5、20、50 MiB 有效网格分片测试通过。 |
| 类型与生产 | 七个宿主包 `tsc --noEmit` 通过。Web 和桌面生产构建成功，Web 分块大小和桌面 CJS 的 import.meta 警告保留。Web Worker、WASM 及桌面生产资源实际执行通过。 |
| 协议与交互 | `stage-sharing`、`stage-protocol4`、`p41-consistency`、`p41-capabilities` 均退出 0。协议 3 三次同步耗时 65、96、4954 毫秒，末次包含断线恢复。协议 4 双端记录区分用户与 Agent，验证冲突、回执、真实人物 FK/IK、原生多键回滚、65 步 Pipe 及 1000 条分片事务与重开。 |
| macOS Electron | 本地生产构建下菜单、恢复、导出和关闭重试、内嵌及独立进程下的建模、复制、实例命名共 8 项通过，耗时 2.2 分钟。 |
| 应用 Playwright | 4 个文件共 12 项通过，耗时 2.0 分钟，包含角色、模型、复制、导出、封面、布景、WebSocket 同步与跨剧目导入。模型对话使用测试服务返回预设工具调用。 |
| 发布与导入修复后复测 | 服务端摄影棚 16 文件 117 项通过，Web 接口与目录 30 项通过。增加提交时权限失效测试后，发布、恢复、旧写入口与模型 4 文件 19 项通过。随后新增的损坏文件专项通过。重跑 Web、服务端类型检查及 Web、桌面生产构建成功。 |

### 业务字段对照与故障复测

- `stage-editor.spec.ts` 原先通过协议 3 的导入框查找新建场景里的模型。调整为实际协议 4 模型库后，点放 GLB、拖放 glTF、纹理、关键帧、播放和首次重开通过，跨剧目导入后大纲缺少两个模型。查明导入接口固定返回协议 3。`159c79e2` 修复后，目标场景以协议 4 打开，两个模型可见，位置 X 在第 1 秒为 0.35，刷新后仍相同。协议 3 的对话框、库写入及纹理校验保留在旧场景用例。补强对话框状态断言后复测 3 项通过，耗时 48.5 秒。
- `stage-model-blobs.test.ts` 将已发布的 5 MiB 模型截断，协议 4 导入返回 409，目标剧目无副本。恢复文件后重新导入，重启服务，快照包含相同资产，下载 SHA-256 与上传一致。`stage-legacy-write-closure.test.ts` 核对旧导入契约、拒绝未知协议、独立场景世代、空历史、旧写入拒绝及权限降级后的克隆清理。
- `p41-consistency.mts` 在同一 Box 基线上分别拖动并通过 Agent 重放。Z 旋转为 -1.521608765199418 弧度，X 缩放为 1.4116376818478078，XYZ 等比缩放为 1.3427799033319319。数值取自本次鼠标输入，每次运行用实际拖动结果作预期。分别撤销、重做、再撤销，比较持久化三轴至小数点后 10 位，两个页面按面板显示精度核对。平面缩放的后续验证见上方 studio.5 结果。
- 同一脚本将含 1000 条变换事务、GLB 及关联 glTF、FBX 资产的场景发布并导入另一剧目。Agent 将副本的 Box 从 X=2 改至 7，用户撤销回 2，重做并刷新后为 7。各步骤对照副本的完整资产列表和源场景的完整业务状态。Bob 在源剧目为编辑者，访问目标剧目被拒绝。切换剧目时最初在原页面加载后才安装 WebSocket 路由，未接收到命令，改为在页面加载前安装，完整脚本通过。
- 应用套件初次运行遇到本机 5173 端口断开。复测发现相机已移入添加菜单，旧静态路径偏移已由片段进度曲线取代，骨骼轨道返回根运动模式。修正入口后验证默认片段、新建 10% 起始进度曲线、读回与删除，并检查 `rootMotionMode: auto`。本机 Vite 专项与应用测试共享端口时也出现过连接拒绝，应用套件独立启动后通过。

- `p41-consistency.mts` 使用真实服务、临时 SQLite、独立 Alice 与 Bob 上下文，测试驱动注入 Agent 命令传输。对同一 Box 从 X=1 用鼠标拖动至 1.5159980545671374，再从 X=1 通过 Agent 写入同一变换。比较持久化三分量，Y、Z 保持 0，面板按显示精度核对。两条路径均实测撤销、重做、再次撤销。初次在 Agent 重放后直接进入下一次属性编辑，撤销正确回到重放值，补测重放自身的撤销后再进入下一用例。
- 两个实例最初引用同一网格。独立化一份后先请求不可用的来源恢复，断言修订不变。转换网格时首次撤销返回 BOUNDARY。SDK 修复后核对另一实例的摘要、转换前后摘要、用户历史和来源还原后的完整拓扑。后台另行验证错误输入摘要不提交、应用修改器前后顶点和面相同、加点和重开后的输入摘要及顶点数量。
- `headless-camera.test.ts` 使用生产 Web、真实 Chromium、MCP、临时文件数据库和对象存储，耗时 21.046 秒。首次资源查询被五工具白名单拒绝，扩展受控工具后发现重开首帧丢失锚点关系，补充已提交状态读取后通过。旧场景与协议 4 从空白分别执行插入、切线、倾角、定时及重置、追加、开闭、删除。比较全部路径点，按各自回执 ID 验证父级和瞄准关系及解绑，拒绝过期和跨页面修订。跨场景不比较随机对象名与绑定页面修订令牌。

### 专项测试的类型检查

Web 默认类型检查覆盖 `src` 和构建配置。新增 `apps/web/tsconfig.stage-e2e.json` 将四套应用测试和四个双浏览器脚本纳入独立严格检查。首次检查发现 ES2022 下的 `findLast`、人物元组可能缺项和可选 Chromium 路径显式传入 undefined。改用倒序查找、只读元组和共用的浏览器启动函数。未配置 `CHROMIUM_PATH` 时由 Playwright 选择浏览器。相关角色与 Agent 应用测试 6 项复测通过，耗时 49.1 秒。

真实人物专项中，服务端已完成撤销时页面尚未收到新修订，紧接着的重做快捷键未生效。`6a624773` 在发出两次快捷键前核对连接修订和按钮状态，操作后等待修订各推进 1，再比较全部姿势键。保留原键 ID、位置、控制柄和值的严格比较，专项复测通过。

### 复现命令

使用 Node 24、pnpm 10 和本机 Chromium。下列命令分别在对应仓库执行。Web、桌面与后台测试使用已构建的 Web 资源，实际执行按包分组。

```sh
# DreamBird
node node_modules/jest/bin/jest.js packages/workbench/src/scene --maxWorkers=4 --modulePathIgnorePatterns='/(\.worktrees|\.claude)/' --silent
pnpm --filter @dreamerbird/workbench typecheck
pnpm --filter @dreamerbird/workbench build
pnpm --dir packages/workbench pack --pack-destination "$(cd ../DreamLoom/.tmp && pwd)"

# DreamLoom
pnpm install --offline --lockfile-only
pnpm install --offline --frozen-lockfile
node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs
pnpm --filter @dreamloom/script-core build
pnpm --filter @dreamloom/web build
pnpm --filter @dreamloom/desktop build
pnpm --filter @dreamloom/web exec tsc -p tsconfig.stage-e2e.json --noEmit
export DREAMLOOM_TEST_WEB_DIST=1
export CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
for name in stage-runtime script-core agent-runtime web server desktop agent-service; do
  pnpm --filter @dreamloom/$name exec tsc --noEmit
done
for pkg in packages/stage-runtime packages/script-core packages/agent-runtime apps/server apps/agent-service apps/desktop apps/web; do
  (cd "$pkg" && node ../../scripts/with-temp-dir.mjs vitest run)
done
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run test/props-view.test.tsx)
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/stage*.test.ts)
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/stage-{legacy-write-closure,publishing,publishing-recovery,model-blobs}.test.ts)
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/stage-model-blobs.test.ts -t 'imports a 5 MiB')
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage/api.test.ts src/views/StageCatalogs.test.tsx)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run test/reproducible-build.test.ts src/stage/sharedCameraAgent.test.ts)
(cd apps/agent-service && node ../../scripts/with-temp-dir.mjs vitest run test/headless-camera.test.ts)
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs vitest run test/modeling-assets.test.ts)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run test/workbench-worker.test.ts)
for name in stage-sharing stage-protocol4 p41-consistency p41-capabilities; do
  node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/$name.mts
done
node scripts/with-temp-dir.mjs @playwright/test test -c playwright.app.config.ts stage-modeling.spec.ts agent-stage-copy.spec.ts stage-editor.spec.ts set-stage-create.spec.ts --output=.tmp/p4-app-results --reporter=line
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs @playwright/test test camera-studio.spec.ts camera-agent.spec.ts --grep "macOS application menu|restores snapshots|inspect modeling access|names and opens a copy|preserves an instance rename" --output=../../.tmp/p4-studio-results --reporter=line)
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs @playwright/test test camera-agent.spec.ts --grep-invert "macOS application menu|restores snapshots|inspect modeling access|names and opens a copy|preserves an instance rename" --output=../../.tmp/p4-agent5-results --reporter=line)
```

studio.4 打包时 pnpm 将相对目标解析到 Workbench 项目下，已清除空目录。studio.5 用相邻仓库的临时目录打包，归档重命名后移入 DreamLoom 的 `vendor/dreamerbird`。制品摘要和独立安装方式见 [SDK 清单](../vendor/dreamerbird/README.md)。

## studio.3 及更早版本记录

## 调整后的验收结论

新建协议 4 场景的单人工作流已实跑。Agent 放置 Box，用户在属性面板将 X 从 0 改为 1，Agent 改为 2，用户撤销回 1，重做至 2，刷新仍为 2。另一场景中，Agent 的 65 次变换只推进一个修订，用户撤销和重做后两个独立浏览器分别收敛到 2 和 65。服务端验证重启后恢复用户历史，代理越权撤销被拒绝。

全量回归后对场景复制、相机查询、桌面退出、FBX 关联资源与原生轨道批量编辑做了增量修改，下列结果按执行阶段记录。上一轮 SDK 为 DreamBird `64bc132d3`，DreamLoom 制品提交为 `154ce4cf`。最后一轮针对 SDK 导入、真实浏览器、服务端、Web、关键帧查询与编辑、生产资源和 MCP 复测。安装包、真实模型对话和逐手势一致性仍待验收。

## 验收环境与方法

- 环境：macOS，Node 24（`PATH=/opt/homebrew/opt/node@24/bin:$PATH`），pnpm 10，Chromium 与 Google Chrome；DreamLoom 工作目录 `/Users/huhui/Projects/DreamLoom`，DreamBird 工作目录 `/Users/huhui/Projects/theatre`。
- 最低基线为 DreamLoom `c0c9128a`、DreamBird `284347f5`。本轮从两个仓库已同步的本地提交 `3e446174`、`916bc8456` 继续开发。全量数据记录执行时的版本，SDK 更新后只对受影响链路复测。
- 测试类型：领域与权威单元测试、真实协议 4 服务端与临时 SQLite 集成测试、真实 WASM 内核测试、Web 组件测试、桌面进程与 IPC 测试、真实临时服务端与双 Chromium 用户上下文的浏览器端到端脚本、类型检查、生产构建、资源哈希核对及隔离离线安装。
- 数据库与临时文件：服务端测试通过 `scripts/with-temp-dir.mjs` 在独立临时目录创建真实临时数据库与对象存储；场景恢复通过临时目录中的实际服务端进程验证。

## 三模式一致性对比口径

按业务字段分组对照。对象键、层级、位置、旋转、缩放、建模参数、拓扑 ID、UV、法线、材质、修改器、动画轨道、关键帧、骨骼、资产摘要、撤销重做和重开分别由下列测试覆盖。只有同一输入重放的字段列作跨模式等价，其余标为单路径或多客户端收敛。

明确排除的非业务差异：

- 会话标识、演员会话派生 ID、请求 ID、上传会话 ID、连接 ID 与临时随机 UUID（仅当未成为持久引用时）。
- 时间戳：`createdAt`、`updatedAt`、`expiresAt`、租约时间、心跳时间与日志时间。
- 服务端运行元数据：监听端口、临时目录路径、数据库文件路径、进程 ID、日志文本与构建时间。
- 模式切换信封字段：`protocol`、`collaboration`、`canEdit`、顶层 `revision`、`incarnation` 与历史步骤序号；这些字段反映模式激活与并发代次，撤销重做与重开后的业务状态仍按上述持久化字段比较。
- 同一数值经 WASM `float32` 存储后再序列化时，颜色等分量允许 `1e-6` 数值容差；位置、拓扑 ID、曲线结构、对象引用与资产摘要按严格相等比较。

- 同一输入对照使用 `headless-camera.test.ts`。真实 MCP 在两个空场景执行相同的实体建模和切割，比较初始及编辑后的统计与拓扑，严格比较最终修改器，重开后复核哈希和结果。修复了配方文本多出换行的问题。旧模式对象名为 `model:参数化长方体`，协议 4 为 `model:part`，按各自回执中 part 的绑定定位。对象名差异保留为兼容性问题。
- 单路径历史和原子性由 `p41BatchGeometry.test.ts` 等验证。真实 rig、资产、分量曲线和稳定 ID 的具体断言见分项表。
- 多客户端收敛、旧场景升级、新场景人机交替由浏览器脚本验证。未对整张能力矩阵执行三份场景逐字段重放。

## 实际执行命令与结果

### 1. DreamBird SDK 回归

```sh
cd /Users/huhui/Projects/theatre
PATH=/opt/homebrew/opt/node@24/bin:$PATH node node_modules/jest/bin/jest.js \
  packages/workbench/src/scene --maxWorkers=4 \
  --modulePathIgnorePatterns='/(\.worktrees|\.claude)/' --silent
```

修复后的全量结果如下。

- 304 个测试套件全部通过。
- 2690 项通过。
- 耗时 30.024 秒。Jest 提示一个 Worker 被强制回收，进程退出码为 0。

之前两项超时源于假时钟与生产冷启动、后续请求的超时边界不符。更新断言后全量通过，生产限额未变。涉及以下两项。

- `packages/workbench/src/scene/modeling/runtime.test.ts`：`watchdog rejects queued work, a terminated worker cannot answer for a new session`
- `packages/workbench/src/scene/modeling/commands.race.test.ts`：`a worker fault (timeout) blocks writes until a clean rebuild`

此前按要求移除了旧 Blender 回归及其 CI 引用。本轮未删除或跳过用例。

本轮重点新增与修改测试已随上述全量执行通过：`p41BatchGeometry.test.ts`、`p41ActionHistory.test.ts`、`p41RigAndIk.test.ts`、`sharedPathClip.test.ts`、`domainAuthority.test.ts` 等。

类型检查与构建：

```sh
cd /Users/huhui/Projects/theatre
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamerbird/workbench typecheck
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamerbird/workbench build
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamerbird/workbench build:scene
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --dir packages/workbench pack --pack-destination /Users/huhui/Projects/DreamLoom/.tmp
```

结果：类型检查、生产构建、场景构建与打包均退出码 0；打包产物已覆盖 DreamLoom `vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-studio.3.tgz`。

FBX 修改后再次执行 `node node_modules/jest/bin/jest.js packages/workbench/src/scene/assetLibrary packages/workbench/src/scene/collaboration/projectModels --maxWorkers=3 --modulePathIgnorePatterns='/(\.worktrees|\.claude)/' --silent`，26 套件 169 项通过，耗时 5.497 秒。再次执行类型检查、构建与打包成功。

### 2. DreamLoom 包级与专项测试

```sh
cd /Users/huhui/Projects/DreamLoom
(cd packages/stage-runtime && node ../../scripts/with-temp-dir.mjs vitest run)
(cd apps/agent-service && node ../../scripts/with-temp-dir.mjs vitest run)
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/agent-runtime test
PATH=/opt/homebrew/opt/node@24/bin:$PATH pnpm --filter @dreamloom/desktop test

cd /Users/huhui/Projects/DreamLoom/packages/script-core
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run
```

各包结果：

| 包 | 测试文件结果 | 测试项结果 |
| --- | --- | --- |
| `@dreamloom/stage-runtime` | 1 passed | 4 passed |
| `@dreamloom/script-core` | 46 passed | 438 passed（4.83 秒） |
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

最终生产 MCP 用例 1 项通过，用例耗时 7.879 秒。桌面生产资源测试同样显式启用，1 项通过。

### 3. DreamLoom 服务端完整测试

```sh
cd /Users/huhui/Projects/DreamLoom/apps/server
PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run
```

服务端全量 122 个文件 1388 项通过，耗时 34.32 秒。复制与旧入口修改后，场景路由、协议与旧写入专项合计 29 项通过。

最终归档下，以下 6 个文件 43 项通过，耗时 14.77 秒。

```sh
cd apps/server
node ../../scripts/with-temp-dir.mjs vitest run test/stage-protocol.integration.test.ts test/stage-legacy-write-closure.test.ts test/stage-batch-transactions.test.ts test/stage-blob-uploads.test.ts test/stage-model-blobs.test.ts test/stage-real-rig.integration.test.ts
```

### 4. DreamLoom Web 完整测试

```sh
cd /Users/huhui/Projects/DreamLoom/apps/web
DREAMLOOM_TEST_WEB_DIST=1 PATH=/opt/homebrew/opt/node@24/bin:$PATH node ../../scripts/with-temp-dir.mjs vitest run
```

Web 全量 211 个文件 2105 项通过，耗时 100.50 秒。增量复测 cameraAgent、API 和 StageCatalogs 合计 78 项通过，agent-runtime 的 runtime 用例 49 项通过。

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
for pkg in desktop agent-service stage-runtime script-core agent-runtime; do
  pnpm --filter "@dreamloom/$pkg" exec tsc --noEmit
done
export DREAMLOOM_TEST_WEB_DIST=1
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run test/reproducible-build.test.ts test/workbench-worker.test.ts)
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs vitest run test/modeling-assets.test.ts)
```

Web、桌面生产构建及以上 7 个包的类型检查均通过。最终 Web 构建耗时 23.39 秒。Vite 提示大分块，桌面 CJS 构建提示 import.meta。最终 Web 制品及 Worker 测试 15 项通过，其中慢启动、超时与恢复用例耗时 30.010 秒。

### 6. WASM 与 Worker 生产资源

核对结果：

- Web 生产资源 `apps/web/dist/assets/kernel-C9ICga7G.wasm`、DreamBird 构建 `packages/workbench/dist/scene/modeling/kernel.wasm`、锁文件安装后的 `dist/scene/modeling/kernel.wasm` 与最终 tarball 内 `kernel.wasm` 的 SHA-256 均为 `fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11`。
- 最终包内 `dist/collaboration.mjs` SHA-256 为 `c631b24ef4531c851f0ce31113e34455877365b33eaa044745c84fdcb78811a4`；包内 `dist/scene/modeling/modeling.worker.js` SHA-256 为 `d67e4e0fdb1c89b349b186ae73ab3ac6ba8e0c55c44340231331e03591e7960e`。
- Web 生产 Worker 资源 `apps/web/dist/assets/modeling.worker-CaJFDnFt.js` SHA-256 为 `694cd89da050605c38abd0c6b9b6bdda309e89dddf0bcfd391eebc11ffafeefe`。
- `modelingProtocol = 25`，`modelingWorkerProtocol = 26`；服务端通过 `DREAMLOOM_STAGE_KERNEL_PATH` 或安装包解析同一 `kernel.wasm`，桌面端使用 `server-resources/stage-kernel.wasm`。

### 7. SDK 独立安装与锁文件

DreamLoom 根 `package.json` 与 `pnpm-lock.yaml` 引用本地 vendor tarball：

- 文件：`vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-studio.3.tgz`
- 大小：45,186,217 字节
- SHA-256：`ea2efe03f33a5e1f35f84d558637a18af99adb6b58edda3a4270bb6b5e851df2`
- SHA-512 base64 完整性：`Uh+tc/ILWZnjWNIWMdsSV2i4Xokr4wRBzsmxcJJeZymfJ/t7ggbeDmHQBIhEpJ3Y7PbX/3Oe8/9h2mink3qTXg==`

`pnpm-lock.yaml` 的 integrity 与上述 SHA-512 一致。隔离目录仅声明五个 vendor tarball 并显式声明匹配的 peer 依赖版本（`react 19.2.8`、`react-dom 19.2.8`、`three 0.187.0`、`@react-three/fiber 9.8.2`、`@types/react 19.2.18`、`@types/react-dom 19.2.4`），先执行 `pnpm install --offline --ignore-workspace --ignore-scripts --lockfile-only`，再使用已填充的 pnpm store 执行 `pnpm install --offline --frozen-lockfile --ignore-workspace --ignore-scripts`，安装 115 个包成功，安装后的 `collaboration.mjs` 、`modeling.worker.js` 与 `kernel.wasm` 哈希与归档一致。空 store 环境需先联网填充一次依赖。

最终工作区执行 `pnpm install --offline --frozen-lockfile`。`collaboration.mjs`、`kernel.wasm` 和 Worker 与独立消费者安装结果一致。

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
  上传专项在分片索引 1 连续三次失败后刷新并重选，复用会话，仅补传该片，Agent 使用已授权摘要导入。glTF 携带 BIN 和 PNG，FBX 携带 PNG，转换后分别为 7,370,692 和 6,581,416 字节。两者均检查网格、基础色纹理、内嵌图像、缓冲区、内容摘要、双用户重开和持久化引用。
- `p41-capabilities.mts`（协议 4.1 能力专项）：真实临时服务端、临时数据库与两个独立 Chromium 上下文；覆盖双用户快捷键撤销/重做收敛、共享结构菜单对象复制与父子重挂、材质标量覆盖、贴图上传并绑定 `mapBlobId` 后存储摘要校验、内置 Manny Mixamo rig 稀疏自定义姿势后 Agent Pipe FK/IK 提交、65 条 Agent Pipe `solid` 命令单修订原子提交并持久化 65 个对象、共享 UI 动作条与贝塞尔分量关键帧创建、刷新后持久化与无页面错误。
  新增单人场景、65 项结构化变换、复制重挂、Key Light 强度、贴图、自定义相机路径和时间键、实际 Mixamo Walk In Place 轨道与片段混合、Pipe 预检与执行失败无部分写入。上述证据来自浏览器操作与状态断言。

Agent 浏览器验收边界：`stage-protocol4.mts`、`p41-consistency.mts` 与 `p41-capabilities.mts` 使用 Playwright `page.routeWebSocket` 桥接 `/api/dramas/:dramaId/stage-agent` 的 Agent WebSocket 传输。页面连接的临时服务端、SQLite 数据库、认证与剧目成员校验、服务端授权、协议 4 权威、租约与资产上传均使用真实实现；桥接只替代 Agent 传输通道，独立真实模型对话服务未在本环境验收。

### 9. 原生关键帧增量验收

`a2c5bed` 的 `listResources(kind="timelineKeys")` 从权威快照分页读取模型姿势或变换分量的时间、插值、控制柄和修订。使用 Manny Mixamo 的 1 秒与 2 秒姿势键，在 3、4 秒创建副本，检查新 ID 与相同姿势值。故意让 4 秒键先移动到 5 秒，随后 2 秒键与 3 秒键碰撞。断言整场景未变且无新增修订。删除复制键后，把 1、2 秒键一起移动到 2、3 秒，验证原 ID 保留，用户撤销和重做，再验证两枚旋转键的贝塞尔控制柄、分页、角度换算与重开。真实双上下文 `p41-capabilities.mts` 退出码 0。

```sh
(cd packages/script-core && node ../../scripts/with-temp-dir.mjs vitest run test/camera-agent.test.ts)
(cd packages/agent-runtime && node ../../scripts/with-temp-dir.mjs vitest run test/camera-studio.test.ts test/runtime.test.ts test/boundary.test.ts)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage/sharedCameraAgent.test.ts src/stage/cameraAgent.test.ts src/stage/browserCameraAgent.test.ts src/stage/desktopCameraAgent.test.ts)
(cd apps/agent-service && node ../../scripts/with-temp-dir.mjs vitest run test/agent-service.test.ts)
```

以上各组分别通过 37、82、80、29 项。已复查 script-core、agent-runtime、Web、服务端、桌面端和 agent-service 类型，并重新构建 Web 和桌面端，验证生产资源和无头 MCP。

### 10. macOS 桌面端

```sh
cd apps/desktop
node node_modules/electron/install.js
node scripts/ensure-electron-native.mjs
node ../../scripts/with-temp-dir.mjs @playwright/test test camera-studio.spec.ts camera-agent.spec.ts --output=../../.tmp/p4-electron-results --reporter=line
node ../../scripts/with-temp-dir.mjs @playwright/test test camera-studio.spec.ts camera-agent.spec.ts --grep "macOS application menu|restores snapshots|inspect modeling access" --output=../../.tmp/p4-studio-results --reporter=line
node ../../scripts/with-temp-dir.mjs @playwright/test test camera-agent.spec.ts --grep "inspect modeling access|names and opens a copy|preserves an instance rename" --output=../../.tmp/p4-studio-results --reporter=line
```

本机恢复 Electron 38.8.6 运行时和原生 SQLite 后，首次 28 项中 25 项通过、2 项失败、1 项按原有项目条件跳过，耗时 7.9 分钟。双会话切换场景仅在内嵌 Agent 项目运行且通过。启动期间退出引发阻塞对话框，另一个用例依赖已变更的工具栏结构。修复后菜单、快照恢复与导出、两种进程的新场景协议与修订验证共 4 项通过，耗时 1.2 分钟。主进程、窗口、菜单 Vitest 复测 40 项通过。桌面对话由测试服务提供脚本响应，工具、IPC、场景、数据库、渲染与导出实际运行。

最终生产构建下，两种 Agent 进程新建场景、复制并继续编辑、实例重命名与复制保留共 6 项通过，耗时 32.4 秒。

## 性能数据

以下数据来自本轮最终回归日志观测，用作同环境回归对照，不构成 SLA：

| 场景 | 观测耗时 | 来源 |
| --- | --- | --- |
| DreamBird 场景 304 套件 2690 项 | 30.024 s | Jest |
| DreamLoom 服务端 122 个文件 1388 项 | 34.32 s | Vitest |
| DreamLoom Web 211 个文件 2105 项 | 100.50 s | 含生产 Worker |
| script-core 46 个文件 438 项 | 4.83 s | Vitest |
| 65、256、1000 条等批量事务共 12 项 | 1.927 s | `stage-batch-transactions.test.ts` |
| 5 MiB GLB 导入、重启、撤销重做 | 1.486 s | `stage-model-blobs.test.ts` |
| 20 MiB GLB 导入与重启 | 3.237 s | 同上 |
| 50 MiB GLB 导入与重启 | 7.904 s | 同上 |
| 四个真实浏览器 E2E 脚本 | 退出码均 0，未统一记录墙钟 | 浏览器回归执行结果 |
| 协议 3 三次操作，第三次含断线 | 总耗时 60、95、4970 ms，发出请求至同伴 13、38、4920 ms | `stage-sharing.mts` |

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
9. DreamBird 两项 Worker 超时按实际冷启动和复用时限修复，见第 1 节。
10. `script-core` 全量在默认沙箱下两个 HTTP contract 文件因 `listen EPERM` 失败，提升本地端口权限后 46 个文件 438 项全部通过。
11. 服务端初次 1387 项通过、1 项失败。50 MiB 夹具单一位置访问器超过四百万顶点上限。改为含有效法线的真实网格后通过，未放宽预算。
12. Web 初次 2103 项通过、1 项失败、1 项条件跳过。制品测试仍指向旧归档名。更新后同时核验 overrides 和各归档 SHA-512，显式启用生产资源测试后全量通过。
13. Electron 启动退出与菜单测试修复过程见第 10 节。
14. 复制场景增量修改后，Camera Studio 工具测试的两个平台分支仍断言旧请求体。`035a958` 要求请求中同时具备名称与 `inheritProtocol: true`，两项复测通过。

## P4.1 分项验收结论

| 项目 | 验收证据 | 状态 |
| --- | --- | --- |
| P4.1-A 编辑能力排查 | `docs/p4-1-capability-matrix.md` 覆盖清单所列全部能力维度，区分持久化、本地视图与受限操作，逐项列实现位置、测试证据与剩余缺口 | 已完成；未提供入口的能力如实列为缺口 |
| P4.1-B 高级 Geometry Pipe 配方 | `p41BatchGeometry.test.ts` 覆盖受控 recipe、修改器链确定性、烘焙后继续编辑、多来源布尔与冻结、拒绝非法 recipe；`p41-consistency.mts` 覆盖真实双端 Geometry Pipe 建模；`sharedCameraAgent.test.ts` 覆盖 Pipe 数量/结构/预算校验 | 已完成；未见任意合法 recipe 最坏运行时间上界断言 |
| P4.1-C 复杂 Scene Pipe | 共享 Agent 28 项、65 步原子提交、属性与贴图、复制重挂、预检失败、MCP 同输入几何对照 | 受控映射已验证，旧版分步失败、名称和本地副作用差异保留 |
| P4.1-D 大型模型 | 5/20/50 MiB 网格、外部关联文件、上传恢复与摘要、权限隔离、重启、Agent 引用和双用户刷新 | 实测通过，文件选择由宿主负责 |
| P4.1-E 批量事务 | 服务端 65/256/1000 条、委托 256 条、浏览器 65 项结构化及 65 步 Pipe、1000 条 HTTP 分片和重开 | 单修订和用户整体撤销重做通过 |
| P4.1-F 混合元素选区拆分 | `p41BatchGeometry.test.ts` 覆盖七种元素组合、多对象、不连续与重叠、无效与过期拒绝、拓扑记录与变换保留、撤销重做与继续编辑；`p41-consistency.mts` 覆盖混合选区拆分 | 已完成；单机 UI 混合选区无独立浏览器 E2E |
| P4.1-G 真实人物与动画 IK | `stage-real-rig.integration.test.ts` 使用内置真实 Manny、Quinn、Mixamo 骨骼 rig，覆盖 FK、局部/全身 IK、位置与旋转目标、镜像、指定时间姿势键、预设与自定义姿势、注册片段、混合层、分量曲线、多选关键帧事务、人机交替、并发与重启恢复；`p41RigAndIk.test.ts` 覆盖 rig 推导、缓存、空/稀疏姿势补齐、布尔 `limits` 与镜像历史；`p41-capabilities.mts` 覆盖真实浏览器内置 Manny Mixamo rig 稀疏自定义姿势后 Agent Pipe FK/IK 、实际步行动画混合并刷新持久化 | 协议 4 真实 rig 集成与浏览器稀疏姿势 FK/IK 已完成；studio.6.1 新增交互式骨骼操控器浏览器 E2E |
| P4.1-H 权限并发与异常恢复 | `stage-protocol.integration.test.ts`、`stage-batch-transactions.test.ts`、`stage-blob-uploads.test.ts`、`stage-model-blobs.test.ts`、`stage-legacy-write-closure.test.ts`、`stage-library-routes.test.ts`、`stage-sharing.mts` 覆盖多人同/异对象、用户与 Agent、只读成员、授权过期与撤销、断线重连、丢失确认、服务端重启、重复请求、旧版本冲突、版本恢复回滚与旧协议写路径关闭 | 已完成；默认单机身份不能区分多个真实用户。桌面本机真实推理及未签名 macOS 应用结果见 studio.7.6 |

## 未验收项与已知剩余问题

- 旧协议 3 场景保留本地执行器。`editGeometry`、`duplicateObject`、`setParent`、`updateProperty`、`transformModels`、`importModel` 和 `editTimelineKeys` 要求协议 4。旧 Pipe 在后续步骤失败时保留前序结果，协议 4 将持久化步骤一次提交，提交后的导出和播放失败不会撤销已提交事务。
- 同一脚本未显式指定名称时，本地与协议 4 可能生成不同对象名。消费方应读取回执绑定。动态骨骼、动画绑定和不可逆世界变换下的重挂受领域校验限制。
- 文件选择与转换由宿主完成。Agent 用授权摘要导入模型，无本地任意路径读取接口。如果宿主未提供目录信息，同名资源无法区分，导入会拒绝歧义项。浏览器验证了同标签页刷新、重选、补传，未做公网长时间丢包压测。
- 环境为固定 RoomEnvironment。灯光支持内置 Key Light 与宿主注册属性。运动烘焙和匹配需要已有可采样轨道。
- 已对照四套内置骨架和两套文件导入骨架、非零时间 FK 与 IK、路径切线、曲线手柄、跨对象多轨平移、步行接跑步和跑步接右转、烘焙、简化、平滑、时间重映射与首尾闭合。studio.7.9 新增 Y Bot 文件导入、Quinn 双腕目标以及 Chromium 双触点同时拖动与取消。
- 已验收 macOS 本地构建的 Electron、后台 Chromium 和 MCP 工具。桌面独立 Agent 与本机 Qwen3 对话通过，外部 DeepSeek 返回 402。签名安装包及 Windows、Linux 的平台验收未执行。
- 任意合法 Geometry recipe 的最坏运行时间上界未以断言固定；当前通过受控语法、8192 字符、32 条语句、64 个组合 token、事务预算与 1000 条编辑 5 秒内测试限制资源使用。
- SDK 隔离离线安装依赖已填充的 pnpm store 或一次联网补齐 peer 依赖，并在隔离目录显式声明匹配的 peer 版本；生产发布前需完成实际平台安装包与真实部署环境复核。

## 部署与回滚

部署前备份数据库、对象资产、旧锁文件和发布制品；协议 4 迁移使用增量 `0057_stage_authority`、`0058_stage_authority_archive`、`0059_stage_archived_versions`，不得改写已应用迁移。Web、服务端、桌面端、Worker 与 `kernel.wasm` 必须作为同一批次发布，确认 ABI 25、Worker 协议 26 与最终 SDK 哈希一致。回滚时先停止新写入并备份数据库，整体回退服务端、Web/桌面静态资源与资源文件，保留协议 4 表与已上传 blob 及授权行；恢复场景使用协议 4 `versions`/`restore` 或数据库备份，回滚期间禁止协议 4 与旧 PATCH/PUT/moves 混写同一场景。完整部署与回滚说明见 `docs/p4-1-implementation-report.md` 的兼容性、部署与回滚章节及 `docs/dreambird-integration.md`。

若回退版本无法读取签发人历史或静态父级记录，需要恢复匹配的数据库和对象存储快照。切换前单独备份升级后的增量编辑，先在隔离环境验证恢复。
