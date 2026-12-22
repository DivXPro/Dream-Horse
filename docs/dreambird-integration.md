# DreamBird 摄影棚集成

## 当前 SDK

Dream Horse 0.2.70 使用 DreamBird 2.15.1 正式版，对应源码 5cf2c209c。Web、Server、stage-runtime 直接锁定 npm 版本，使用仓库锁文件中的 SHA-512 校验。生产安装不再依赖本地 SDK 归档。

## 2.14.0–2.15.1 变更

DreamBird 2.14.0 增加 DB-01 空间计算层，提供只读快照、共享几何 BVH 缓存、空间查询、碰撞与间隙检测、放置求解、相机投影与可见性分析、布局求解和场景诊断，并导出 `@dreamerbird/workbench/spatial` 与 `@dreamerbird/workbench/spatial/node`。该版本同时提供冻结的 `spatial.*` Agent 命令、Scene Pipe 工具、授权协作桥和无头会话。

DreamBird 2.15.0 将建模属性面板拆分为间距一致的分区，补充紧凑修改器摘要、状态控件和溢出操作，并把过程几何脚本移入独立的 Base UI 编辑器，支持模板、输入校验以及显式应用和取消。

DreamBird 2.15.1 在协作草稿中显示模型放置失败的具体原因，区分模型未登记、模型校验失败、对象名称冲突和资源标识冲突。DreamLoom 服务端目录从 Workbench 内置资产清单登记 Female 与 Male，并为带骨骼模型读取内置骨架，使生产环境无需数据库素材行即可放置这两个人物模型。

DreamLoom 同步锁定 2.14.0–2.15.1 的 Workbench UI 与协作产物，现有摄影棚宿主、Agent 工具和 Skill 无需接口调整；`spatial.*` 命令与空间计算接口尚未接入 DreamLoom 的摄影棚工具注册。Server 的 `loadArchivedVersion`、`loadVersion` 与 `loadAuthority` 显式标注 `AuthorityRecord` 返回类型，避免 2.15.0 的 `AuthorityRecord` 引用未导出内部类型 `Reference` 时声明生成失败。

Workbench `2.15.1` 的场景产物仍引用未写入包声明的 `react-icons`。根清单通过 `pnpm.packageExtensions` 为 `@dreamerbird/workbench@2.15.1` 补充 `react-icons@5.7.0`，隔离安装与 Web 生产构建均按该依赖解析。

npm 发布的 Workbench `2.15.1` 缺少 `dist/uiComponents/propertyPanel.js` 与对应类型声明，而 `dist/scene/modeling/inspector.js` 等文件直接引用该模块。宿主补丁依据上游 `v2.15.1` 的 `packages/workbench/src/uiComponents/propertyPanel.tsx` 补入编译产物与类型声明。补丁同时保留 Agent 协作活动提示、对象锁标签、Agent 描边、轮廓透明度和资产库源列表快照等扩展，`patches/@dreamerbird__workbench@2.15.1.patch` 的 SHA-256 为 `951cacf6869f9f3023f91a681fcd96c4aee3c6a2906eeeca52cd9304b571b447`。

## 2.12.0–2.13.1 变更

DreamBird 2.12.0 重整对象检查器的修改器面板，支持搜索、编辑、复制和拖拽排序。复制出的修改器默认禁用，Boolean 操作增加分段按钮和视口工具对象选择。2.13.0 为本地与共享场景的 Agent API 增加 Boolean 建模：预检并应用 `difference`、`union`、`intersection`，替换刀体、冻结联动几何，并把修改器复制为禁用副本。2.13.1 补齐七种非英语摄影棚语言中的建模与修改器词条。

DreamBird 2.12.0 与 2.13.0 的 Release 构建未通过建模翻译完整性检查，未发布到 npm；2.13.1 是包含这两版功能和翻译修复的首个正式包。

DreamLoom 的 `editModifiers` 已接入 `boolean`、`setBooleanOperand`、`freeze` 和 `duplicateModifier`。`inspect_camera_studio_model` 为布尔修改器返回 `linked` 与当前绑定工具的 `operand`，不向 Agent 暴露内部 `source` 字符串或三角面缓存。共享场景通过现有 `modeling` 协议提交同一组操作，并沿用协议 4 的预检、租约和版本检查。摄影棚 Skill 与工具描述已同步修改器栈、Boolean 输入条件、联动快照语义和禁用副本规则。

## 已保留的 2.11.0 行为

2.11.0 新增的「导演自由漫游」继续作为用户视口交互提供。用户开启后用 WASD 移动、Q/E 升降、鼠标观察，按住 Shift 加速、滚轮调速，按 Esc 或再次点击工具栏按钮退出。该模式临时隔离视口输入与编辑快捷键，只在本地改变观察位置，不写入场景、机位、时间轴、历史或协作事务，退出后视口停在当前漫游位置。

Agent 的观察继续使用 `preview_camera_studio_frames` 的 `observe`、`view` 与 `cameraId`。用户处于自由漫游时，Workbench 的交互上下文返回 `busy: true` 与 `tool: "free-roam"`，宿主和 Agent 的写入按 busy 处理，等待用户退出自由漫游后再继续。

## 2.10.0 候选阶段记录

Workbench studio.7.12 支持变换轨道打包与拆包的撤销和重做，并在恢复前校验其他作者对轨道的修改。

Workbench studio.7.11 在插入动画片段时校验裁剪区间与播放曲线，并保留轨道和片段增删、移动的个人历史。撤销和重做前检查其他作者的修改，整毫秒时间在往返转换后保持精确。

Workbench studio.7.9 支持全身 IK 多触点手脚拖动、取消与单事务重放，图层和片段混合参数支持个人历史。

Workbench studio.7.6 对齐脊柱关节，并在骨骼烘焙覆盖时保护原有姿势键。

Workbench studio.7.5 支持已有姿势轨的 IK 拖动。服务端和界面采用同一骨架映射，精确拼写优先，大小写变体出现歧义时拒绝推断。

Workbench studio.7.3 增加 UE 骨架控制点解析、已有姿势键时间匹配、跨轨道批量编辑和可撤销的动画匹配及烘焙。仅在独占烘焙可逆时单独记录历史边界。部署前备份数据库及资产，新旧服务端不要混用。运行 `node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs` 检查独立安装和宿主制品。附加参数可指定 DreamBird 的 Workbench 构建目录，逐文件核对。

Workbench studio.6.1 允许从静止姿势直接操作 FK 和全身 IK，修复旋转环拖动、全身根骨位移和跨根目标校验。Core studio.6 与 Workbench 的缓存及在线状态维护任务均可随 Node 宿主退出。部署时同步更新服务端、Web、后台 Agent 与桌面端，协议 4、WASM ABI 25、建模 Worker 协议 26 保持不变。

Core 归档为 `dreamerbird-core-2.10.0-rc.1-studio.6.tgz`，大小 188,412 字节，SHA-256 `bf5e946c4822a7cd83f25f4b7a7e5b3e9170e992c97be3aaad5f4537c0cb81c9`，SHA-512 base64 `5XXuecmwPHKMhON7GD50yaA/bMpvcExZnJqI9VvwsVBBVbR2IanviA/pfYbIWs+Eu9+GLjMvYB2Zd4FoOh1OxA==`。

studio.5 修复了先拖动 YZ 平面再操作等比缩放块时变换未提交的问题。模型导入会按所选文件的相对路径解析缓冲区和纹理。仅有名称时使用唯一匹配的文件，多个同名候选会导致解析失败。

studio.4 将建模、锚点和静态相机与路径操作接入对象历史。恢复已有对象时只还原事务改变的属性，保留其他成员对独立属性的更新。时间轴编辑继续使用原有逆操作与边界检查。历史记录会引用新支持的操作，部署时同步更新服务端、Web 与桌面端，回滚时配套恢复升级前数据库与对象存储快照。

本轮采用 DreamBird `6698007b5` 的 Workbench 归档。Studio 通过协议 4 请求 `history: "issuer"`，服务端根据认证身份建立委托。用户可以从自己的撤销栈恢复本轮 Agent 编辑，Agent 无权直接操作该栈。未选择该模式的委托继续使用独立历史。

本仓库通过根 `package.json` 的 `pnpm.overrides` 安装 `vendor/dreamerbird/` 下的五个 2.10.0-rc.1 包：`@dreamerbird/core`、`@dreamerbird/react`、`@dreamerbird/r3f`、`@dreamerbird/dataverse`、`@dreamerbird/workbench`。Workbench 归档为 `vendor/dreamerbird/dreamerbird-workbench-2.10.0-rc.1-studio.7.12.tgz`，大小 45,747,858 bytes，SHA-256 `67ac3587e19fb9c81ea99c30f0c0bd759aaafd2ba13dd189fef23dc97757431e`，SHA-512 base64 `ckVRh9ve8Qj7iH3XIX6xHcvO1xLcwmYL6GPrufNCQftHi+H2SDV8FW06H3HJh8ZxNEKAq5K6FTfglb54uVN02A==`；`pnpm-lock.yaml` 中的 integrity 与该 SHA-512 一致。根 `package.json` 不含 `pnpm.patchedDependencies`，旧 Workbench 宿主补丁已从工作区移除。

Workbench 归档已包含异步权威端 `createAsyncSharedAuthority`、关键帧分量曲线 `componentCurves`、无骨骼外置模型的 rig 推导缓存、空或稀疏姿势补齐、共享 FK/IK 布尔 `limits` 与旋转目标、对象与路径片段可逆历史等修复，宿主直接安装 tarball 中的完整构建产物，不应用 pnpm 补丁。归档内 `dist/collaboration.mjs` 的 SHA-256 为 `c88410a7d402d2e788d432c647e2dbef511dadee2dc38d154b8ea16a063d37dc`，`dist/scene/modeling/kernel.wasm` 的 SHA-256 为 `fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11`，`dist/scene/modeling/modeling.worker.js` 的 SHA-256 为 `d67e4e0fdb1c89b349b186ae73ab3ac6ba8e0c55c44340231331e03591e7960e`；安装后的文件与 DreamBird 构建产物一致。

2.10.0 要求 ABI 25 的 `kernel.wasm` 与 Worker 协议 26 配套加载，不能与 ABI 24 混用。桌面端将服务端依赖中的 `kernel.wasm` 复制为 `server-resources/stage-kernel.wasm`，并通过 `DREAMLOOM_STAGE_KERNEL_PATH` 指定；服务端也优先读取该变量，未设置时解析 `@dreamerbird/workbench/collaboration/kernel.wasm`。

独立离线安装验证在仅声明五个 vendor tarball 的隔离目录执行 `pnpm install --offline --frozen-lockfile --ignore-workspace --ignore-scripts`，需显式声明匹配的 peer 依赖版本（`react 19.2.8`、`react-dom 19.2.8`、`three 0.187.0`、`@react-three/fiber 9.8.2`、`@types/react 19.2.18`、`@types/react-dom 19.2.4`）并使用已填充的 pnpm store；空 store 环境需先联网填充一次依赖。本轮在本地已填充 store 下安装成功，安装后的 `collaboration.mjs` 与 `kernel.wasm` 哈希与归档一致。仓库根目录使用 `pnpm install --frozen-lockfile` 复现相同 tarball 摘要与依赖树。生产发布前仍需完成实际平台安装包验证。

## 候选迁移与回滚

宿主已提供 SDK、会话适配、持久化及协议 4 服务端。摄影棚界面的旧版协作按钮控制协议 3，协议 4 在 Web 与桌面摄影棚中通过「开启完整协作」逐场景激活。详见[协作编辑与验收](stage-collaboration.md)。

部署前备份数据库、对象资产、旧锁文件和发布制品，停止新写入并关闭旧共享及确认场景保存。协议 3 依赖增量迁移 `0056_stage_collaboration`；协议 4 在其上增加 `0057_stage_authority`、`0058_stage_authority_archive` 和 `0059_stage_archived_versions`。多实例必须按 `dramaId + sceneId` 固定路由到单一权威进程；数据库比较并交换可以拒绝过期写入，不能在多实例间转移内存会话、暂存事务或租约。使用可信 `PrincipalProvider` 与剧目成员关系；默认单机身份不能区分多个真实用户。

所有操作位于 `/api/dramas/:dramaId/scenes3d/:sceneId`。每次请求重新验证成员。权限来自宿主身份，客户端不提交 actor。

1. `GET` 场景，确认保存完毕并关闭旧共享，记录响应 ETag。`POST /preflight` 预检资产和 UID，不写数据库。失败先处理资产和旧格式。
2. `POST /activate`，携带带引号的 `If-Match`。事务保留激活前场景备份，生成新 incarnation，SDK 修订从 0 开始，宿主 revision 继续递增。激活后旧 PATCH、移动、删除和协作切换被拒绝，封面写入带 `canWrite` 角色条件，引用该场景的素材库条目禁止 PUT 覆盖并返回 409 `ASSET_IN_USE`。缺少 `If-Match` 返回 428，版本过期返回 412。
3. `POST /sessions` 创建或恢复会话，将 `sessionId` 放入 `X-Scene-Client` 请求头；会话有效期 30 分钟，有提交历史的重启后用户使用原 `sessionId` 作为 `resume` 重新加入。`POST /protocol` 提交协议 4 信封，请求体上限 8 MiB；使用 SDK 的 incarnation、revision 和租约预检、获取与提交。保留 `requestId`，未知结果或丢失响应先查询回执；已完成回执按 `requestId` 持久化并可在服务重启后重放，未完成暂存事务与内存租约不跨重启恢复。大型编辑通过 `POST /transactions`、`PUT /transactions/:id/chunks/:index`、`GET /transactions/:id`、`DELETE /transactions/:id` 分片暂存，单事务上限 1024 条命令、源文本 8 MiB、内联上传 128 MiB，每片最多 128 条且 1 MiB、最多 32 片，暂存有效期 2 分钟、每会话 4 个、每场景 32 个。通知通过 `/events` 发送宿主版本，SDK 传输使用轮询补偿。
4. `GET /capabilities` 和 `GET /assets/health` 查询可用操作与健康问题。`POST /delegations` 传 operations、resources、maxEdits 和 ttlMs，取得绑定签发用户的独立会话，有效期 1–300 秒；`DELETE /delegations/:id` 撤销。委托限制编辑，不代替宿主读权限，不把原始快照、会话密钥传给模型；重启须重新授权。摄影棚内的 Camera Agent 按指令申请短期委托，独立 Agent Service 与 MCP 无头宿主复用同一工具注册、委托校验和协议 4 路由，配置见后文。
5. `GET /versions` 查询已保存的宿主与权威版本列表。`POST /restore` 传最新 `If-Match` 和目标宿主版本 `{"revision":3}`，恢复的内容获得新世代，旧会话失效。`POST /rollback` 携最新 `If-Match` 恢复激活前场景并将 collaboration 置为 false，协议 4 版本及引用保留在归档表，供受信维护代码调用 `loadArchivedVersion`。回退前先停止写入并核对备份，不要直接删除迁移表或替换原始 SQL。
6. 每次编辑保存完整 AuthorityRecord，历史容量随场景和提交次数增长。监控数据库容量、提交延迟和冲突率。资产二进制仍需独立备份。确认迁移和回滚可用后再扩大范围。

整体版本回退时，服务端、Web/桌面、Worker 与 `kernel.wasm` 必须一起回退，并在回退后运行协议 3 双客户端验收。不能只回退 UI，也不能重放未确认写请求。数据库回退使用备份恢复或新增前滚迁移，不删除、不改写迁移表或已应用 SQL。

## 依赖与升级

先确认 DreamBird 的九个包均已发布，再同步更新三个消费者的直接依赖及 pnpm-lock.yaml。执行 pnpm install --frozen-lockfile，再运行 node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs。该检查使用本地缓存执行隔离安装，并逐文件比较三个消费者的 Workbench 生产文件。升级前备份数据，回滚时使用对应版本的清单、锁文件和安装包。

## 建模命令

| 摄影棚工具或 operation | DreamBird 接口 | 使用要点 |
| --- | --- | --- |
| inspect_camera_studio_context | modeling.capabilities | 检查 modeling、topologyOperations、busy 与 readOnlyReason |
| inspect_camera_studio_model | modeling.inspect | 按需读取 topology 或语义 faces。宿主将 topology.mesh.generation 映射到 topology.generation |
| selectModels | selection.selectObjects | 替换会话选区，先选主对象。重新打开会话需重新选择 |
| editModifiers、editTopology | modeling.apply | 共用场景版本与对象输入哈希，拓扑编辑还需代次。join 和按 sources 分离各自独立提交 |
| editMeshes | modeling.applyMulti | 每个目标独立提供哈希、代次和操作，整批失败不提交 |
| validate_camera_studio_pipe、executePipe | pipe.validate、pipe.execute | 复用 SDK 解析、校验和执行。meshEdit 仅保证该步的原子性 |

[高级建模示例](../packages/agent-runtime/agent-skills/system/camera-studio-production/references/modeling-27.md) 覆盖来源树恢复、拓扑引用、连续边倒角、挤出、桥接、栅格填充、布尔、穿透切割和单孔修复。MCP 通过同一工具注册和命令校验，需服务为会话显式绑定无头执行器，验证签名授权含 `drama:write` 并检查成员权限。选择只在同一编辑会话内有效。辅助编辑模式的单对象限制仍适用。

## 原生建模与玻璃

Agent 接管时，宿主只在当前 project 和命令有效期内提供建模权限。取消或命令结束后授权失效。预检和执行失败时，查看回执的 `error.pipe` 获取错误码、命令、行列和已完成步骤数。

```text
玻璃板 = solid("result = box(2, 2, 0.05)") | material("#e1f6ff", roughness=0.06, metalness=0, opacity=1, transmission=0.96, ior=1.52)
```

## 一次取图

在已打开的摄影棚中，支持图片的聊天模型可以调用 `preview_camera_studio_frames({sceneId, observe: "scene"})`。一次只取一个时间点，默认用 Agent 播放头。observe、cameraId 和 view 互斥。返回给模型的是一张动态拼图。仅 observe 支持 quality，draft、standard（默认）、high 每格分别为 256、512、768 像素。JPEG 和 WebP 转码保留原始尺寸。每次观察只返回一张图片，工具回执只包含场景、机位和时间，不发送像素数组、机位清单或采样结果。普通单机位预览仍为 640×360。

底层调用 `api.exports.captureFrame({camera: {observe: "object model:Desk"}, timeMs: 0, quality: "standard"})`，通过原有 jobs 接口取得 PNG。命令属于只读预览，不走编辑场景的 executePipe。详见摄影棚 Skill 的 scene-layout.md。

## 验证

在仓库根目录运行 `pnpm install --frozen-lockfile`、`pnpm --filter @dreamloom/script-core build`，再执行下列检查。浏览器测试使用独立的临时剧目、模型和服务端数据目录。

```sh
node scripts/with-temp-dir.mjs vitest run packages/script-core/test/camera-agent.test.ts
(cd packages/agent-runtime && node ../../scripts/with-temp-dir.mjs vitest run test/camera-studio.test.ts test/runtime.test.ts)
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs vitest run test/*camera*.test.ts)
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/agent-skills.test.ts test/camera-exports.test.ts test/camera-studio-delegation.test.ts)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage src/views/StageEditorView.test.tsx src/i18n/batch-stage.test.tsx test/reproducible-build.test.ts test/workbench-pipe.test.ts test/workbench-modeling-skill.test.ts test/workbench-kernel.test.ts)
pnpm test:e2e:app stage-editor.spec.ts stage-modeling.spec.ts
```

新增的 Agent 操作和 Pipe 示例见 [摄影棚 Skill](../packages/agent-runtime/agent-skills/system/camera-studio-production/references/workbench-24.md)。Pipe 示例测试使用 npm 包的实际解析器和执行计划，场景宿主由测试替身提供，建模示例用安装包内的 WASM 求值。浏览器验收另行验证模型加载、关键帧、保存冲突、封面、场景复用以及图片和视频附件。

## 生产资源回归

在仓库根目录运行以下命令。桌面测试通过本地令牌从桌面运行时读取打包后的 Worker 和 WASM，检查 MIME 类型，在 Node Worker 中执行实际产物并验证盒体。浏览器用例另行验证真实 Web Worker、选区与保存重开。

```sh
pnpm install --frozen-lockfile
pnpm --filter @dreamloom/script-core build
pnpm --filter @dreamloom/web build
(cd apps/desktop && DREAMLOOM_TEST_WEB_DIST=1 node ../../scripts/with-temp-dir.mjs vitest run test/modeling-assets.test.ts)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage test/reproducible-build.test.ts test/workbench-*.test.ts)
```

## 独立 MCP 无头宿主

独立 Agent Service 默认不开启摄影棚。在受信的服务主机上安装与 `playwright-core` 兼容的 Chromium，把 `AGENT_MCP_CAMERA_BINDING_FILE` 指向仅服务账户可读的 JSON 配置。单实例绑定一个剧目、一个用户、一个会话和一个场景。以下值需替换为当前部署中的实际值。

```json
{
  "origin": "https://studio.example.com",
  "dramaId": "drama_1",
  "userId": "user_1",
  "sessionId": "session_1",
  "sceneId": "stage_1",
  "executablePath": "/usr/bin/chromium",
  "storageState": "/run/secrets/studio-browser.json"
}
```

`origin` 为提供 Web 与同源 API 的站点源，不带路径或尾斜线，只接受 HTTPS 或本机回环 HTTP。使用该用户专用的 Playwright storageState，按凭证保护，不要写入版本库。无需登录的本机实例可省略 storageState。未指定 executablePath 时使用 Playwright 对应的已安装浏览器。生产入口启用 Chromium 沙箱，主机必须支持它。更新绑定后重启服务。

系统仍需原有 MCP 委托密钥和服务地址配置。单机 CLI 在签发命令末尾显式加入 `--camera-editor` 才携带写范围。服务验证两份签名和会话权限，首次调用按需启动隔离浏览器，复用前重新检查会话归属。工具参数无法选择浏览器、切换绑定或传入凭证。并发请求在上一条命令未结束时会被拒绝。

先用 `inspect_camera_studio` 或 `validate_camera_studio_pipe` 获取当前 revision。无头宿主为每次编辑器挂载分配独立版本范围。只回传最近读取的值，不要推算，也不要将其与数据库版本或其他编辑器的版本互换。重新挂载后必须重新读取版本、输入哈希和代次。连接断开时释放浏览器，写命令不自动重放。多步 Pipe 中已完成的步骤可能保存，重试前检查当前场景。

## Worker 与长命令

几何与拓扑 Worker 首次求值限时 30 秒，复用后每次 15 秒。拓扑 Worker 的空闲回收仍为 15 秒。模型挂载和只读检查共享 35 秒等待窗口，检查传输限时 45 秒。建模长命令限时 120 秒，MCP 摄影棚工具调用预留 130 秒。超时后先重新检查场景，勿自动重放写命令。

生产 Web 构建后可运行以下专项测试。MCP 测试使用隔离的本地数据库与测试浏览器，需在可隔离测试进程的主机上运行。

```sh
(cd apps/web && DREAMLOOM_TEST_WEB_DIST=1 node ../../scripts/with-temp-dir.mjs vitest run test/workbench-worker.test.ts)
(cd apps/agent-service && DREAMLOOM_TEST_WEB_DIST=1 CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node ../../scripts/with-temp-dir.mjs vitest run test/headless-camera.test.ts)
```
