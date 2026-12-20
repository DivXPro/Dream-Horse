# P4 单人 Studio 与 Agent 协作实现报告

## studio.7.12 实现

上轮复查定位到五组 SDK 已有但 Agent 缺少的操作，以及打包和拆包形成的历史边界。DreamBird 6698007b5 将转换纳入现有对象和原生序列快照，恢复前检查其他作者的改动。DreamLoom 5e5dea4 同步归档和锁文件。

新增操作沿用 editStage，按观察修订预检、申请短期委托和租约、提交、核对操作回显和递增修订。目录分页返回元数据。后台 Chromium 对目录中的协作修订执行会话转换，保留用于恢复的存储版本号。协议 3 不接受新增写操作。快照按源时间读取、目标时间写入。运行时只接收目录中的扩展及标量参数。

服务端按剧目和场景读取活动版本。retry 查询持久化状态，cache 查询权威缓存，backup 查询前一存储版本，history 查询指定存储版本或前一版本。恢复计划按租约固定，单请求最多预取四个版本。权限、引用、完整性和恢复结果仍由权威检查。没有可用副本时返回失败。删除与清场要求精确确认目标、修订和单操作委托，提交省略 edits 时由 SDK 复用已核验的租约内容。确认字段属于调用参数，未增加独立人工审批界面。

部署前备份版本库与对象存储，冻结安装并构建 Script Core、服务端、Web、桌面端和独立 Agent，配套更新。无数据库迁移。回滚时停止新写入，等待委托结束，将宿主和 SDK 一起退回本轮之前的 54f43a2c 与 9b07a7f55，重新冻结安装和构建。保留版本库，旧 SDK 不支持撤销新增的轨道转换历史。

## studio.7.11 增量

本轮基线为 DreamLoom `2bc05506` 和 DreamBird `7a5b5dc44`。下文 studio.7.9 及更早的报告保留对应版本的结果。

- DreamBird `d652a1f32`、`c69e87734` 将轨道增删、片段插入、移动与移除接入条件历史。insert_strip 兼容原六个位置参数，新增 sourceInMs、curve 选项。片段按裁剪后的长度校验，避免先按未裁剪长度插入导致误报重叠。
- `24d5c1d94` 在恢复对象行时保护其他作者的轨道和材质。整行创建或移除时检查原值，跨轨修改使用语义比较，避免 JSON 属性次序导致误判。冲突不写入修订。 `9b07a7f55` 只在整数毫秒可精确还原输入秒数时使用整数，避免 1.001 秒往返产生误差。
- DreamLoom `02213537` 保留建模计划和片段回执，预检与执行均使用 120 秒预算。`56295f95` 修复群组关键帧吸附改变间距的问题。`e721c997` 拒绝未知的批量动作名，防止误复制。
- `97cbfdb0` 在预检后释放运行时创建的临时分片，修复无正文 DELETE 的 Content-Type。协议调用者仍可自行复用暂存，精确委托按资源逐一校验。
- `9bf8c23e` 锁定 Workbench studio.7.11。`4df49ae4` 登记四套人物槽位并以 SDK 解析实际 GLB 核对。`5d2eddcb`、`e2bf0903` 补齐编辑转换、资源查询、Agent 工具提示与双端测试。
- 部署顺序为冻结安装、构建 script-core、构建 Web 和桌面端、同步升级服务端和客户端。未改数据库。新增历史记录使用扩展后的快照操作列表，旧 SDK 可能拒绝读取，回退必须先保留当前数据库和资产，再用升级前备份及原制品在隔离环境核对恢复。不得用旧快照直接覆盖在线场景。

## studio.7.9 实现

- DreamBird `c3a03bf91`、`7a5b5dc44` 按指针 ID 保存手脚目标的拖动平面与偏移。捕获的触点独立更新，忽略无关鼠标和额外触点。取消、失焦或回到起点恢复初始姿势。最后释放时提交一条全身 IK 编辑，有时间目标时沿用姿势键。
- DreamBird `b2bfc8c2b` 将 blend_track 和 blend_strip 纳入对象快照与条件历史。原先切换自动交叉淡化会清空之前的个人撤销记录。现已覆盖七次连续撤销、Agent 批量重放和烘焙。
- DreamLoom `faa4c745`、`1f6601aa`、`2fd90fb6` 增加配方、双腕、导入骨架和分层动画对照。复用原有建模与动画执行器。协议、表结构和迁移保持不变。
- 部署使用 `15dec218` 所含 SDK 制品及锁文件，冻结安装后一起构建 Web、桌面端和服务端。回滚时恢复 DreamLoom `bc3e5135` 的依赖、制品和应用构建，SDK 源码对应 `6f6479ce3`。保留场景和资产备份，回滚后复核已保存的混合轨道与个人历史。

## 概述

本轮优先交付一名用户与受委托 Agent 在同一场景交替编辑、撤销重做、保存和恢复的工作流。保留多人加入、租约、修订、独立身份和角色校验。下文表格以旧协议 3 单人模式作兼容对照，新建单人 Studio 使用协议 4。

两个仓库的基线分别为 DreamLoom `c0c9128a`、DreamBird `284347f5`。DreamBird 的修改已重新构建并打包为 `vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-studio.7.12.tgz`，同时更新 `pnpm-lock.yaml` 完整性；宿主不再使用 `pnpm.patchedDependencies` 修改 Workbench 包内容。

## studio.7.6 增量

- DreamBird `c9c16eeb1` 统一界面和权威端的骨架映射，精确拼写优先，大小写存在多个候选时拒绝推断。`b5fc34eb0` 让脊柱控制点使用协议已登记的 Spine 关节。UE 三段脊柱的该控制点由 spine_03 改为 spine_01，原骨骼名、动画通道和已存目标不变。
- `b2bbfec98` 在已有姿势轨且可提交 pose_key 时允许 IK。松开手柄时从拖动前姿势重新计算最终目标，避免指针事件数量影响保存结果。静态 IK 保留原有命令。已有姿势键保留 ID 和插值，FK 只更新指定骨骼，IK 捕获整条求解链。
- `6f6479ce3` 使用播放逻辑的 bakedAt 判断骨骼烘焙覆盖。开始和提交手势时复核，权威端在预检与提交时检查姿势键原位置和目标位置。撤销骨骼烘焙可恢复编辑。仅烘焙对象变换不会锁住姿势。
- DreamLoom `ac0e3d4` 让独立 Agent 复用 SSE 响应转发。接收流之前断开连接会取消请求，流已开始后继续消费并保存会话。主动停止会唤醒等待 drain 的写入。相机作用域随该轮结束释放，工具仍须逐次授权。
- 包和锁文件按同一构建更新。Server、stage-runtime 和隔离消费者显式声明与 Web 相同的 @types/three 版本。安装检查新增 stage-runtime 消费端，核对视口、骨架目录、动画片段及关键帧写入模块。升级无需新增数据库迁移。回退时一并恢复宿主、SDK 归档、锁文件及桌面与 Web 构建，重启系统和独立 Agent，避免混用关节映射。

## studio.7.3 增量

本轮从 DreamLoom `b51d70bf`、DreamBird `ef93517a4` 继续开发。单人 Studio 和受委托 Agent 共用协议 4 的权威端、资源租约和签发用户历史。观察用户只用于校验同步。保留协议 3 原有入口。各类手势的范围和剩余组合见[能力矩阵](p4-1-capability-matrix.md)，实际命令和失败记录见[验收报告](p4-1-acceptance-report.md)。

### 骨骼与时间

- DreamBird `a7cacdee2` 让控制点解析和关节编辑共用人体骨骼映射，UE 的 `upperarm_l` 等名称可用于 FK、局部及全身 IK。覆盖真实 Three.js 骨骼层级和四套内置人物。
- `f24b8e1b3` 在 `poseFrame.ts` 中优先匹配精确时间，再选择同一显示毫秒中距离最近的键，找不到才吸附到帧网格。原来 24 fps 下输入 0.033 会在 0.042 新建姿势键。姿势轨显式插入已有待处理时间时保留给定位置。宿主 `adjustPose` 复用相同的已有键选择逻辑。
- DreamLoom `eaed3713`、`55b619cf` 增加 `additionalTracks`。每个对象和属性组合只能出现一次，合计最多 64 轨、512 键。按移动方向处理重叠选区。原先统一保留九位小数会漏检 1/30 秒冲突。现在只消除浮点计算误差，未选键碰撞整批失败。预检核对基线和操作内容，最终回执还须晚于基线，允许其他资源先行提交。
- DreamBird `2a7fe1c23` 把宿主允许的编辑数传给时间轴，旧注册者未指定预算时沿用 64。共享编辑上限为 1024，仍受文本、分片和资源授权约束。路径切线和曲线手柄沿用现有逻辑，新增鼠标和 Agent 同基线对照。

### 动画事务与恢复

- DreamBird `5c552735b` 将匹配、烘焙的历史能力改为有条件可撤销。对象快照恢复修改前后的动作、片段和引用。独占烘焙仍设置写入边界，撤销和重做重新验证场景权限。可逆、单操作的烘焙保留之前的历史边界，用户可继续撤销匹配。不可逆操作和其他独占变更保留原边界。
- `858cbf1d4` 在新独占回执中记录 `previousBarrier`。恢复时按审计顺序核对独占修订链、写入边界及 `historyBarrier`。旧记录未写新字段时沿用原有边界。新字段进入既有 JSON 持久化，没有新增数据库迁移。
- Studio 精修原来在本地拒绝超过 64 个修改。现在复用现有分片事务。示例中 147 个删除分两片上传，统一获取租约并只增加一次修订。`5bd89d16` 将默认租约申请和提交等待时间分别设为 30 秒，避免慢提交已经落库而客户端仍需核对。读取与分片保持 10 秒，显式超时优先。超时后仍需按原请求 ID 查回执，租约有效期不变。
- DreamLoom `5d70eb9b` 在摄影棚存在聊天悬浮按钮时给动作编辑面板底栏预留空间。验收直接点击保存按钮，并检查分片响应。分组入口和手势夹具见 `82377bfd`、`d0e4ce3f`、`58387ef5`、`b1018ac2`。

### 部署与回退

停止写入并备份数据库和对象存储，部署 `f2aaa0d9` 的 Workbench 归档、锁文件及本轮宿主代码。运行 `pnpm install --frozen-lockfile`、`node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs`，重新构建 Web、桌面和 Agent 依赖，统一更新协议 4 服务端并刷新客户端。首次离线安装需要预先填充 pnpm 缓存。不要并行运行不同版本的写服务。

回退时先导出新增记录，在隔离环境验证旧版对新增历史的读取。旧版不维护独占回执链，也不接受新增多轨参数。使用升级前备份和对应资产验证 DreamLoom `b51d70bf`、DreamBird `ef93517a4` 的配套版本。先处理新增编辑的迁移，再切换服务，避免用旧记录覆盖新版本数据。

## studio.6.1 增量

- DreamLoom `bed35b91` 修复浏览器 Agent 拒绝协议 4 的问题。原先 `apps/server/src/agent/browser-camera.ts` 只看共享标志，旧测试直接连接编辑器时没有经过这项检查。现在 `stage.ts` 从数据库查询协议归属，每次调用检查已绑定场景，继续拒绝旧共享模式。协议 4 沿用操作者、委托、租约、修订和回执检查。`stage-protocol.integration.test.ts` 覆盖共享限制及升级后的聊天调用。
- DreamBird `67e2b1c57` 修正 `domainIK.ts` 的根骨定位。原逻辑向上走到临时 Object3D，求解位移随容器丢失，两个独立骨架也可能被判为同根。现在只沿 Bone 父链移动。领域测试覆盖超出原链长的目标、写回和跨根拒绝。
- DreamBird `b223968e7` 在共享视图提供骨架。静态姿势通过 `composePose` 从静止姿势补齐，已有姿势键优先保留原始数据。工具栏使用姿势编辑权限。原操控器命中后还启动平面拖动，第二次移动会改变旋转中心。现在区分轴向操控和控制点自由拖动，比较前归一化四元数。
- DreamBird `31beb03e1` 修复 Node 退出时仍存活的在线状态清理和属性缓存计时器。SaazFront 释放订阅时取消待执行任务，Node 后台计时器调用 `unref()`，浏览器保留原有延时。三个资产库测试恢复原始 Object URL 方法，避免污染同进程的资源读取。DreamBird `ef93517a4` 在 macOS 使用原生图形后端，R3F 用例等待场景控件就绪。
- DreamLoom `514d92be` 锁定 Core `2.10.0-rc.1-studio.6` 与 Workbench `2.10.0-rc.1-studio.6.1`。同名 tarball 曾命中本地旧缓存，全身 IK 修复后递增版本并核对安装文件与构建结果。手势验收从 `a1f7e5dc` 起使用真实聊天路由、浏览器连接和临时 SQLite。测试代码只读取投影和姿势，鼠标操作与 Agent 工具分别触发写入。
- 桌面旧协议场景的“开启完整协作”按钮原来直接放在画布前，参与列布局，使画布向下移动 16 像素。`DesktopStageEditor.tsx` 通过 React Portal 将按钮放入 SDK 提供的 `headerActions` 插槽，沿用宿主的禁用条件与激活回调。`smoke.spec.ts` 保留画布和工具栏位置断言，增加点击升级、连接状态及画布可见性验证。

### 升级与回退

部署时一起检出宿主、制品和锁文件，执行 `pnpm install --frozen-lockfile` 和 `node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs`，重新构建 Web 和桌面，更新服务端并刷新客户端。本轮不改数据库、协议 4、WASM ABI 或 Worker 协议。回退时将宿主及制品恢复到 `fb726f1d`，对应 SDK 源码为 `16784cded`，按同样步骤构建部署。回退会恢复原有的 Agent 访问限制和 IK 问题，不会自动改写已保存姿势。

## studio.5 增量

- 双浏览器顺序执行 YZ 平面缩放、用户历史、Agent 重放和轴端等比缩放。修复前，服务端在第 48 版批准租约，视口的缩放分量始终为 1，客户端释放租约。three-stdlib 的轴端名称 `XYZX/XYZY/XYZZ` 不触发平面重选，导致后续拾取沿用 YZ 平面。DreamBird `3917ae754` 在轴变化时只更新等比缩放的拖动平面，保留原拾取、显示及领域提交逻辑。真实 TransformControls 覆盖三个轴端。
- DreamBird `16784cded` 为 glTF、FBX 导入传入基准文件，按所选文件的相对路径解析缓冲区与贴图。按 File 对象复用和回收 URL。未提供目录信息时保留唯一文件名匹配，遇到同名歧义时报告解析失败。测试使用不同内容的同名文件和实际对象 URL 读取。
- 宿主使用打包制品和锁文件。`scripts/verify-stage-sdk.mjs` 执行离线隔离安装，`apps/web/tsconfig.stage-e2e.json` 独立检查摄影棚端到端脚本。studio.5 沿用协议 4、WASM ABI 25 与 Worker 协议 26，无数据库迁移。

## studio.4 增量

从 DreamLoom `37b4a2cb` 和 DreamBird `64bc132d3` 继续开发。新建单人场景仍使用协议 4，多人权限、资源租约、修订和回执逻辑保持共用。

| 问题 | 实现与验证 |
| --- | --- |
| 单人界面能改路径点、锚点和瞄准目标，Agent 缺少查询及写入 | `cameraStageResources.ts` 对接 SDK 的本地与委托资源 API。`cameraAgent.ts` 分页读取路径点和修订。重开时若视口尚未挂载，从已提交对象属性读取锚点父级和瞄准关系。生产 MCP 分别重放两种场景，比较全部点数据并验证重开和解绑。 |
| 后台只注册五个建模工具 | `headlessCameraTools` 统一脚本契约、Web 桥和后台白名单，增加资源列表、动作、相机路径、座位接触查询及创建、更新相机。后台保留单场景绑定，禁止管理场景和导出。相机写入要求页面绑定修订，嵌套的轨道和路径修订也参与映射。 |
| Agent 无法独立化实例或显式转换网格 | `sharedCameraAgent.ts` 从 SDK 计算的对象操作列表筛选可用动作。`sharedAgentModeling.ts` 复用建模目标摘要、WASM 预演及权威提交。错误动作和过期输入在写入前拒绝。旧协议沿用原有编辑器，不接受此新增命令。 |
| Studio 撤销网格转换返回 BOUNDARY | DreamBird `d2a693457` 在 `domain.ts`、`authority.ts` 扩展对象历史，记录受影响的对象、注册项和轨道。恢复已有对象时按变化的属性合并，避免覆盖独立的材质修改。原生序列仍由逆操作及原有边界处理。测试覆盖序列化重开、授权用户撤销与重做、双人同对象材质保留。 |
| 跨剧目导入后大纲缺失模型 | `stage/api.ts` 请求协议 4。`stage/publishing.ts` 在原有克隆组发布事务中复核来源修订与成员角色，写入独立权威和首个版本。失败沿用克隆组清理，旧请求保持协议 3。 |
| 全局快照与新剧目没有原上传授权 | `authority/manager.ts` 校验已持久化引用的内容摘要，加载原场景固定的外置资产。新增导入命令仍须校验剧目的上传授权。迁移预检核对库条目与二进制依赖集合，错误在副本可见前返回。 |

DreamLoom `255373e2` 更新制品及锁文件。生产升级和回滚须同步 Web、服务端与桌面端。先备份数据库、对象存储及原制品。旧服务端无法识别新操作的快照历史，回滚时恢复同一时间点备份，避免直接降级读取新增历史。历史保留的几何数据会增加存储量。

## 本轮修改与验证位置

| 改动前问题 | 实现与本地提交 | 验证 |
| --- | --- | --- |
| 新场景要先手动激活，复制丢失协议 | DreamLoom `7b72ece9`、`fb0d04a4` 在新建接口显式请求协议 4，复制传 `inheritProtocol`。服务端批量写入场景、独立权威记录、备份和初始版本 | `stage-protocol.integration.test.ts`、`stage-legacy-write-closure.test.ts`、`p41-capabilities.mts` |
| 用户无法撤销 Agent 操作，结构事务缺逆操作 | DreamBird `508a9df93`、`4cfe72b17`、`f466a693c` 支持签发人历史和结构事务的对象、轨道恢复，视口统一渲染静态父子关系。DreamLoom 从认证身份派生历史所有者，保留独立 Agent 审计身份，拒绝代理直接操作用户历史 | SDK 权威、跨重启和跨用户测试，服务端重启后用户撤销重做，浏览器人机交替 |
| Agent 缺复制、重挂、注册属性、批量变换、模型引用 | DreamLoom `5bd1a5b8` 增加五个结构化操作与严格返回值校验。Pipe 支持复制、父级、属性和贴图。保留 Geometry Pipe 原文，修复路径查询修订 | `script-core` 契约、`79d76e09` 双上下文和 MCP 对照 |
| 原生轨道缺少 Agent 多键操作 | DreamLoom `a2c5bed` 使用 SDK `delegatedTrack` 查询选区，按精确秒数和修订号提交 `pose_key` 或 `transform_key`。同向移动按时间顺序腾出目标，复制保留曲线及连接属性 | Camera Agent 契约和真实浏览器 `p41-capabilities.mts` |
| 上传失败后重传全部内容，FBX 外部贴图不能随文件载入 | DreamLoom `e907f7dc` 增加服务端分片校验和客户端会话恢复。DreamBird `64bc132d3` 解析同批所选贴图并等待解码。DreamLoom `154ce4cf` 同步 SDK、锁和浏览器测试 | 三种格式分片导入、摘要校验、重开和 Agent 引用 |
| 桌面启动期间退出触发阻塞对话框 | DreamLoom `78c4ac8b` 处理退出与窗口销毁，更新原生菜单、相机预览、多语言和导出验证 | macOS Electron 实跑，内嵌与子进程 Agent 均读取新场景协议和修订 |
| Worker 测试假时钟未跟随冷启动和复用时限 | DreamBird `cd943aaa4` 分别推进到现行 30 秒和 15 秒边界 | 场景 Jest 全量通过 |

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

- 统一领域逻辑位于 DreamBird `src/scene/collaboration/`。旧协议 3 单人模式通过 `WorkbenchApi` 与本地命令总线调用同一领域实现，协作模式和 Agent 通过协议 4 `SharedRequest` 进入同一 `validateEdit`、`applySharedEdits`、`reversibleSharedChange` 与历史步骤。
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
| 大纲树、分组及父子关系 | 支持 | 支持（共享结构菜单复制与父子重挂双端收敛） | 支持 `createGroup/updateGroup/deleteGroup/transformGroup`、`renameObject`、`setParent` 及 Pipe `parent`。 | `domainStructure.ts`、`domainParent.ts`、`sharedCameraAgent.ts` | SDK domain 测试、`sharedCameraAgent.test.ts`、`p41-capabilities.mts` | 父级必须可重建世界变换。循环、剪切、奇异缩放及未验证的动态绑定会被拒绝。 |
| 模型创建、导入、复制、删除 | 支持 | 支持（含外部 blob 引用与共享 UI 复制） | 支持 `duplicateObject`、`placeModel`、`placePrimitive`、`importModel`、`deleteObject` 与 `bakeModel`。 | `domainAssets.ts`、`projectModels.ts`、`manager.ts`、`sharedCameraAgent.ts` | `stage-model-blobs.test.ts`、`stage-blob-uploads.test.ts`、`httpLibrarySource.largeUpload.test.ts`、`sharedCameraAgent.test.ts`、`p41-consistency.mts`、`p41-capabilities.mts` | 文件由用户或授权宿主上传。Agent 用已授权的 SHA-256 引用导入内嵌 GLB。 |
| 几何建模与拓扑编辑 | 支持 | 支持 | 支持结构化 `createMesh/editMeshes/editTopology/editModifiers/bakeModel` 与建模 Pipe | `domainModeling.ts`、`domainPipe.ts`、`domain.ts` | `p41BatchGeometry.test.ts`、`sharedAgentModeling.test.ts`、`p41-consistency.mts`、`p41-capabilities.mts` | 无 |
| 修改器及 Geometry Pipe | 支持 | 支持（受控配方、多来源布尔、烘焙重编辑） | 支持结构化修改器/拓扑与 Pipe `modeling/bevel/resize`；共享无单独 `applyMulti` 命令 | `modeling/recipes.ts`、`domainModeling.ts`、`sharedCameraAgent.ts` | `p41BatchGeometry.test.ts`、`sharedCameraAgent.test.ts`、`p41-consistency.mts` | 配方语法限制为受控内核表达式，不执行任意 JavaScript；共享批量经单事务多个 `meshEdit`/`separateMesh` 等价实现 |
| 材质、纹理、灯光及环境 | 支持材质标量、五贴图槽与 `property`（含内置 `Key Light`） | 支持（材质/贴图/属性 `exclusive`；环境无持久化场景参数） | `updateMaterial` 修改材质与五个贴图槽，`updateProperty` 修改已注册属性。Pipe 支持 `texture` 与 `property`。 | `domainTexture.ts`、`domainProperty.ts`、`domainPipe.ts`、`sharedCameraAgent.ts`、`cameraStageAgent.ts` | `domainTexture.test.ts`、`domainProperty.test.ts`、`sharedCameraAgent.test.ts`、`cameraAgent.test.ts`、`p41-capabilities.mts`（材质覆盖与贴图绑定） | 浏览器验证 Key Light 强度与贴图引用。RoomEnvironment 为固定视口渲染配置。 |
| 摄像机及路径 | 支持（含路径片段与 `path_orientation default` 可逆历史） | 支持（路径片段跨重开撤销/重做） | 支持相机、预设/自定义路径、路径绑定与片段结构化命令及 Pipe | `domainCamera.ts`、`domainPathClip.ts`、`sharedCameraAgent.ts` | `sharedCameraAgent.test.ts`、`sharedPathClip.test.ts`、`cameraAgent.test.ts`、`stage-protocol4.mts` | 已验证自定义路径、相机独立进度、时间键与重开。`p41-gestures.mts` 已核对路径控制点拖动与 `editPath` 的持久化结果。切线手柄待测。 |
| 骨骼、姿势、FK、IK | 支持（真实 rig、空/稀疏姿势补齐、位置与旋转目标、镜像、布尔 `limits`） | 支持（共享 `fk/ik limits`、稀疏姿势补齐与撤销恢复原快照） | 支持结构化 `applyPose/applyCustomPose/adjustPose` 与 Pipe `pose/fk/ik/mirror_pose/...`；Pipe 原样转发布尔 `limits`，非布尔拒绝 | `domainIK.ts`、`domainPosePreset.ts`、`rigCatalog.ts`、`builtinRigs.ts`、`sharedCameraAgent.ts`、`poseMode/jointEditing.ts` | `p41RigAndIk.test.ts`、`stage-real-rig.integration.test.ts`、`sharedCameraAgent.test.ts`、`p41-capabilities.mts`（内置 Manny Mixamo 稀疏自定义姿势后 FK/IK） | `p41-gestures.mts` 覆盖交互式骨骼操控器；完整骨骼/IK 链路由真实 rig 集成与领域测试覆盖 |
| 动画、混合器及时间轴 | 支持 | 支持（全部结构化轨道、片段、混合与根运动路由） | 支持结构化动画路由与 Pipe 动画/运动工具 | `domainAnimation.ts`、`domainSequence.ts`、`sharedCameraAgent.ts` | `sharedCameraAgent.test.ts`、`stage-real-rig.integration.test.ts`、`p41-capabilities.mts`（动作条与分量关键帧） | 真实 Manny Mixamo 验证 Walk In Place 轨道和片段权重。烘焙、精修和匹配的完整 UI 流程待测。 |
| 关键帧及曲线 | 支持 | 支持（分量曲线、多键事务、动作分叉、跨重开历史） | `timelineKeys` 分页查询姿势与变换轨。`editTimelineKeys` 按秒批量移动、复制、删除和调整曲线。 支持 `setActionKeyframe/moveActionKeyframe/deleteActionKeyframe/setActionCurve/editActionKeys`、定时姿势键与路径键 | `domainAnimation.ts`、`domainSequence.ts`、`sharedAgentActions.ts` | `p41ActionHistory.test.ts`、`sharedCameraAgent.test.ts`、`stage-real-rig.integration.test.ts`、`p41-capabilities.mts`  `p41-capabilities.mts` 实测姿势轨和旋转分量的批量操作、冲突回滚、用户撤销重做与重开。 | 单次原生键操作限定一个模型的一条轨道。`p41-gestures.mts` 覆盖单键拖动及 Shift 框选双键平移。曲线切线和跨轨道拖动待测。 |
| 撤销、重做和冲突恢复 | 支持（含路径片段与 `path_orientation` 跨重开可逆历史） | 支持（含混合拓扑拆分、分片事务、双用户快捷键收敛） | Agent 通过独立身份提交，Studio 指定 `history: "issuer"` 后用户可撤销和重做受委托事务。 | `authority.ts`、`domainPathClip.ts`、`manager.ts`、`stage-runtime/index.ts` | `authority.test.ts`、`p41BatchGeometry.test.ts`、`stage-batch-transactions.test.ts`、`sharedPathClip.test.ts`、`p41-capabilities.mts` | 受委托代理不能直接撤销用户历史。恢复时检查资源依赖与修订。 |
| Agent 命令及 Scene Pipe | 支持（单步失败保留已完成步骤） | 支持（`validatePipe` 无副作用；`executePipe` 一次权威事务；播放/导出提交后执行） | `cameraPipePlan` 负责预检与执行计划，支持复制、父级、属性、贴图。无效后序命令使整笔持久化编辑失败。 | `sharedCameraAgent.ts`、`sharedAgentActions.ts`、`domainPipe.ts`、`camera-agent.ts` | `sharedCameraAgent.test.ts`、`cameraAgent.test.ts`、`p41-capabilities.mts`（65 条 Agent Pipe 单修订）、协议 4 浏览器回归 | 旧协议 3 本地执行器保留已完成步骤。协议 4 的视图与导出副作用在持久化提交后执行。 |
| Web、桌面端及后台 Agent 入口 | 支持（Web 单机 Agent） | 支持（Web 与桌面共享 Agent，经 IPC/进程边界） | 支持独立 Agent Service 无头相机；`headless-camera.test.ts` 条件实跑 1 项通过 | `cameraAgent.ts`、`apps/desktop/src/camera-agent`、`apps/agent-service`、`packages/script-core/src/camera-agent.ts` | Web 2105 项、桌面 205 项、Agent 服务 30 项、Agent Runtime 119 项及新增背压测试、Script Core 443 项。真实推理见 `live-camera.mts` | 未签名 macOS 应用 4 项通过。macOS 前台按键和全屏已复测通过 |

## 新增与修改的测试

### DreamBird

- `packages/workbench/src/scene/collaboration/p41BatchGeometry.test.ts`：65/256/1000 条命令原子事务与撤销重做、部分失败回滚、目录模型约束、源码与上传预算、重启历史恢复、混合元素选区组织为同一拓扑规则、多对象混合选区拆分与过期 ID 拒绝、配方修改器链确定性求值、烘焙后继续拓扑编辑、多来源布尔与冻结、跨对象资源读取。
- `packages/workbench/src/scene/collaboration/p41ActionHistory.test.ts`：动作键添加、更新、移动、删除的逆操作与重开恢复，删除最后关键帧后的通道重建，动作分叉隔离共享片段及其撤销，非法分叉载荷不留状态。
- `packages/workbench/src/scene/collaboration/p41RigAndIk.test.ts`：Mixamo 与 UE 命名 rig 推导、非人物骨架保留、缓存复用与隔离、镜像姿势撤销重做与重启恢复、非法镜像方向拒绝、旋转目标与 fullbody 多目标 IK、空姿势初始化与撤销回原状态、稀疏自定义姿势补齐后 FK/IK/镜像及撤销恢复原稀疏快照、`fk/ik limits` 相对静止姿态钳制与 `false`/缺省全旋转、非布尔 `limits` 拒绝、目录模型与旧场景权威 rig 注入、模型替换后 rig 更新。
- `packages/workbench/src/scene/characterPaths/sharedPathClip.test.ts`：路径片段创建/编辑/移除逆操作跨重开撤销重做，`path_orientation default` 恢复未设置状态并保留显式覆盖。
- `packages/workbench/src/scene/collaboration/domainAuthority.test.ts`、`domainPipe` 与 `poseMode/jointEditing.ts` 对应测试：对象父子快照撤销重做、共享 `fk/ik` 布尔限制与遗留骨骼镜像映射等。
- 场景 Jest 全量 304 套件、2690 项通过。FBX 修改后资产与工程模型 26 套件、169 项通过。

### DreamLoom

- 新增 `apps/server/test/stage-batch-transactions.test.ts`（12 项）：65/256/1000 条分片 HTTP 原子事务、整体撤销重做、部分失败无残留、摘要不匹配与重放竞争、源码与数量预算、会话与角色隔离、取消与过期清理、丢失响应后的重启回执重放、委托操作范围与资源范围及撤销校验、委托 256 条分片事务单修订提交与回执重放。
- 新增 `apps/server/test/stage-blob-uploads.test.ts`（8 项）：缺失与损坏分片重试、整体摘要、内容寻址去重、损坏完成拒绝与取消清理、剧目用户角色隔离、服务重启后续传、长空闲后仅补传缺失分片、5/20/50 MiB 分片上传。
- 新增 `apps/server/test/stage-model-blobs.test.ts`：协议 4 以稳定 `blobId` 导入 5/20/50 MiB 模型、重启与撤销重做后保持引用、跨剧目与无授权外部资产拒绝。
- 新增 `apps/server/test/stage-real-rig.integration.test.ts`（5 项）：内置 Manny/Quinn/Mixamo 真实 rig 的 FK、IK、镜像、并发、撤销与重启恢复，多根旧版人物局部与 fullbody IK，旧场景激活注入 rig，预设与自定义姿势、指定时间 `pose_key`、人机交替编辑与恢复，动画片段登记、混合层、分量曲线、多选关键帧同事务移动与重启恢复。
- 新增 `apps/server/test/stage-legacy-write-closure.test.ts`：协议 4 激活后旧场景写路由全部关闭且不触碰状态、修订与权威历史；封面仅更新元数据，publish/import/duplicate 不写入已激活场景；委托 Agent 与只读成员不能经旧路由写入。
- 扩展 `apps/server/test/stage-library-routes.test.ts`、`stage-blob-uploads.test.ts`、`stage-batch-transactions.test.ts`：素材库条目 PUT 在协议 4 场景引用时返回 409 `ASSET_IN_USE`；分片事务与大文件上传的最终断言。
- 扩展 `apps/web/src/stage/sharedCameraAgent.test.ts`：除原有 Pipe 动作键/曲线/选区、IK、运动工具、`bake_motion`、`refine_action`、`match_motion`、`display_path`、接触与待处理姿势、`ik_contact` 采样、`follow` 路径键外，新增结构化 `placeModel/placePrimitive/deleteObject/createGroup/updateGroup/deleteGroup/applyPose/applyCustomPose/adjustPose`、全部轨道/片段/混合/根运动、`updateMaterial` 与 `bindPath/insertPathClip/updatePathClip/removePathClip` 的独立断言，以及 Pipe `fk/ik limits` 转发、材质共享提交、路径/锚点变换与 `root_motion` settings 断言。
- 扩展 `apps/web/src/stage/cameraAgent.test.ts` 与 `packages/script-core/test/camera-agent.test.ts`：单机 `updateMaterial` 分发与无槽拒绝、`updateMaterial` schema/回执/精确匹配、单机 1000 条顺序 `transformModel` 编辑修订号单调递增。
- 新增 `apps/web/src/stage/httpLibrarySource.largeUpload.test.ts`（1 项）：单机 Studio 资产库 5/20/50 MiB 模型分片上传与摘要校验。
- 新增 `apps/web/e2e/p41-capabilities.mts`：真实临时服务端、临时数据库与两个独立 Chromium 用户上下文，覆盖协议 4 双用户快捷键撤销/重做收敛、共享结构菜单对象复制与父子重挂、材质标量覆盖、贴图上传与 `mapBlobId` 绑定及存储摘要校验、内置 Manny Mixamo rig 稀疏自定义姿势后 Agent Pipe FK/IK、65 条 Agent Pipe 命令单修订提交、共享 UI 动作条与贝塞尔分量关键帧、刷新持久化。
- 新增 `apps/web/e2e/p41-consistency.mts`：真实临时服务端、临时数据库与两个独立 Chromium 上下文，覆盖单人编辑持久化、协议 4 双用户协作撤销重做、Agent Pipe 创建对象、自定义 Geometry Pipe 与混合拓扑拆分、8,393,291 字节 GLB 分片上传与双方可见、1000 条编辑分片事务提交及刷新收敛。
- 修改 `apps/agent-service/test/headless-camera.test.ts` 的可执行路径环境变量读取，并显式设置 `DREAMLOOM_TEST_WEB_DIST=1` 与 Chromium 路径实跑通过 1 项。

## studio.5 及此前测试摘要

完整命令、失败修复和性能数据见 [验收报告](p4-1-acceptance-report.md)。全量测试后修改的功能执行增量回归。

- 服务端全量 122 个文件 1388 项通过。加入导入、权限和完整性测试后以 studio.5 复测摄影棚 16 个文件 118 项通过。
- Web 启用生产资源验证后 211 个文件 2105 项通过。更新 SDK 后重新构建，制品与共享 Agent 两个文件 42 项通过。
- script-core 442 项，stage-runtime 4 项，agent-runtime 119 项，agent-service 30 项含生产 MCP，桌面端 205 项含生产资源。DreamBird 场景 306 套件 2700 项通过。
- macOS Electron 分两组实跑，27 项通过，1 项按已有项目条件跳过。双会话断流测试在内嵌 Agent 项目通过。
- 四个真实浏览器脚本均退出码 0：协议 3 `stage-sharing.mts`、协议 4 `stage-protocol4.mts`、`p41-consistency.mts`、`p41-capabilities.mts`。
- DreamBird `pnpm --filter @dreamerbird/workbench typecheck`、`build`、`build:scene`、`pack` 通过；DreamLoom Web Vite 生产构建、Web 与服务端 `tsc --noEmit`、桌面端 `pnpm --filter @dreamloom/desktop build` 通过；Web 的 `kernel.wasm` 与 SDK 摘要相同。Vite 构建后的 Worker SHA-256 为 `694cd89da050605c38abd0c6b9b6bdda309e89dddf0bcfd391eebc11ffafeefe`，与归档中的未打包 Worker 分别校验。

## 兼容性、部署与回滚

- SDK 制品：`vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-studio.7.12.tgz` 大小 45,747,858 字节，SHA-256 `67ac3587e19fb9c81ea99c30f0c0bd759aaafd2ba13dd189fef23dc97757431e`，SHA-512 base64 `ckVRh9ve8Qj7iH3XIX6xHcvO1xLcwmYL6GPrufNCQftHi+H2SDV8FW06H3HJh8ZxNEKAq5K6FTfglb54uVN02A==`。包内 `dist/collaboration.mjs` SHA-256 `c88410a7d402d2e788d432c647e2dbef511dadee2dc38d154b8ea16a063d37dc`，`dist/scene/modeling/kernel.wasm` SHA-256 `fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11`，`dist/scene/modeling/modeling.worker.js` SHA-256 `d67e4e0fdb1c89b349b186ae73ab3ac6ba8e0c55c44340231331e03591e7960e`；`pnpm-lock.yaml` 使用同一 SHA-512 完整性值。隔离目录离线安装需显式声明匹配的 peer 依赖版本（`react 19.2.8`、`react-dom 19.2.8`、`three 0.187.0`、`@react-three/fiber 9.8.2`、`@types/react 19.2.18`、`@types/react-dom 19.2.4`）并使用已填充的 pnpm store，空 store 需先联网填充一次依赖；本轮在该条件下安装成功且安装后文件哈希与归档一致。
- 协议兼容：协议 3 场景保持旧版快照与协作开关路由，已通过 `stage-sharing.mts` 回归；协议 4 场景启用权威服务端、租约与修订号，已通过 `stage-protocol4.mts`、`p41-consistency.mts` 与 `p41-capabilities.mts`。激活后旧 PATCH、PUT、moves、协作切换均被拒绝，素材库中引用协议 4 场景的条目禁止 PUT 覆盖并返回 409 `ASSET_IN_USE`，封面写入带 `canWrite` 角色条件，旧版补丁文件不再由 pnpm 应用。
- 数据库迁移：协议 3 使用 `0056_stage_collaboration`，协议 4 使用 `0057_stage_authority`、`0058_stage_authority_archive`、`0059_stage_archived_versions`，全部为增量迁移；已应用迁移文件不改写。
- WASM 与 Worker：协议 4 需要 ABI 25 的 `kernel.wasm` 与 Worker 协议 26 配套。服务端优先读取 `DREAMLOOM_STAGE_KERNEL_PATH`，未设置时解析 `@dreamerbird/workbench/collaboration/kernel.wasm`；桌面端使用 `server-resources/stage-kernel.wasm`。部署时同步替换 Web 构建产物 `apps/web/dist/assets/kernel-*.wasm`、服务端依赖和桌面资源，避免混用旧 ABI。
- 资产存储：新上传会话使用对象存储前缀 `stage/uploads/<uploadId>/`，完成后写入 `stage/<blobId>` 并登记 `scene3d_blobs` 与 `scene3d_blob_grants`。部署回滚需保留已生成 blob 与授权表行，避免已引用资产变为不可见；取消或过期的上传会话由服务端清理。
- 回滚时先暂停写入并保存当前快照。如果旧版无法读取新的委托历史或静态父级记录，先在隔离库验证升级前数据库与对应资产备份，核对升级后新增编辑的迁移方案，再整体切换 SDK、服务端、Web 和桌面端。禁止直接改写已应用迁移或恢复旧写接口。
- 上传清单及分片在对象存储中，重启后按授权校验续传。未提交的批量编辑和租约在内存中，重启后重新申请。已提交事务先查询持久化回执。多进程按剧目和场景固定路由。

## 尚未解决的问题

- 旧协议 3 场景保留本地执行器。`editGeometry`、`duplicateObject`、`setParent`、`updateProperty`、`transformModels`、`importModel` 和 `editTimelineKeys` 要求协议 4。旧 Pipe 在后续步骤失败时保留前序结果，协议 4 将持久化步骤一次提交，提交后的导出和播放失败不会撤销已提交事务。
- 同一脚本未显式指定名称时，本地与协议 4 可能生成不同对象名。消费方应读取回执绑定。动态骨骼、动画绑定和不可逆世界变换下的重挂受领域校验限制。
- 文件选择与转换由宿主完成。Agent 用授权摘要导入模型，无本地任意路径读取接口。如果宿主未提供目录信息，同名资源无法区分，导入会拒绝歧义项。浏览器验证了同标签页刷新、重选、补传，未做公网长时间丢包压测。
- 环境为固定 RoomEnvironment。灯光支持内置 Key Light 与宿主注册属性。运动烘焙和匹配需要已有可采样轨道。
- 已对照四套内置骨架和两套文件导入骨架、非零时间 FK 与 IK、路径切线、曲线手柄、跨对象多轨平移、步行接跑步和跑步接右转、烘焙、简化、平滑、时间重映射与首尾闭合。studio.7.9 新增 Y Bot 文件导入、Quinn 双腕目标以及 Chromium 双触点同时拖动与取消。
- 已验收 macOS 本地构建的 Electron、后台 Chromium 和 MCP 工具。桌面独立 Agent 与本机 Qwen3 对话通过，外部 DeepSeek 返回 402。签名安装包及 Windows、Linux 的平台验收未执行。
- 任意合法 Geometry recipe 的最坏运行时间上界未以断言固定；当前通过受控语法、8192 字符、32 条语句、64 个组合 token、事务预算与 1000 条编辑 5 秒内测试限制资源使用。
