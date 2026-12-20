# 摄影棚单人 Studio、Agent 与多人协作

## Agent 资产与运行时操作

协议 4 的 listResources 支持 sceneAssets 和 runtimeExtensions。每页最多 8 项，使用 nextOffset 翻页。directory.revision 用作 editStage.expectedRevision。资产目录还返回 directory.storedRevision，供后续 repairAsset 的 history 操作选取历史版本。骨骼映射从源骨骼 ID 指向目标骨骼 ID，空字符串表示跳过。运行时目录列出扩展版本、参数范围、实例状态和采样数。

只有用户明确要求时才调用 deleteSceneAsset 或 clearScene。前者要求 confirmAssetId 与 assetId 相同且 confirm 为 delete-unused-asset。后者要求 confirmSceneId 与当前 sceneId 相同且 confirm 为 clear-scene-and-history。两者各自使用单命令委托。服务端在签发、预检、获取租约及提交时约束目标，禁止借同一委托改动其他资产。清场不会删除项目库。

## 新建、复制与导入

Web 和桌面 Studio、Camera Agent 新建剧目场景时都发送 `protocol: 4`。服务端在同一数据库事务中写入场景、权威状态和初始版本。单个用户进入后即可委托 Agent 编辑。增加其他成员时沿用同一协议、成员校验、资源租约和冲突处理。复制场景时客户端传 `inheritProtocol: true`，协议 4 副本获得独立的修订号、历史和会话。旧调用方省略这些字段时保留旧行为。

全局库发布的是只读快照。Studio 调用 `POST /api/dramas/:dramaId/scenes3d/import`，请求体包含 `sourceSceneId` 和 `protocol: 4`。服务端预检已发布的资产，重映射库条目，复核来源修订和目标剧目写权限，初始化独立的协议 4 场景。源场景的会话、授权、审计、请求和撤销记录都留在原剧目。旧接口省略协议或传入 3 时保留协议 3 行为。无法通过协议 4 迁移预检的场景需先修复来源再发布。

委托中指定 `history: "issuer"` 后，用户可在 Studio 中撤销和重做 Agent 的事务。服务端从认证上下文确定签发者，保留独立的 Agent 审计身份。受委托的 Agent 不能借用用户历史执行撤销。普通委托仍沿用独立历史。

结构化操作 `editGeometry`、`duplicateObject`、`setParent`、`updateProperty`、`transformModels`、`importModel` 和 `editTimelineKeys` 需要协议 4。先用 `listResources` 的 `timelineKeys` 查询已有姿势或变换关键帧和对应修订号。主轨道由 `objectId`、`property`、`timesSeconds` 指定，`additionalTracks` 按相同结构列出其余轨道。各轨道须基于同一修订号。一次操作可移动、复制、删除或修改插值，共用一个 `edit`，限 64 条不同轨道、合计 512 个已有键。任一轨道存在冲突时整组失败。批量变换按展开后的命令数计入预算。模型导入引用已获访问权限的 GLB 摘要，放置使用返回的资产 ID。宿主负责文件选择和转换。在同一标签页刷新后重新选择原文件，客户端以上传 ID 查询 `GET /uploads/:id?verifyChunks=1`，仅补传缺失或摘要不符的片。显式取消清理会话，过期后重新上传。

跨轨道移动示例中，两个分量的四个键一起向后移动一秒。原有第 2 秒键先腾出位置，第 1 秒键再移入，整组只生成一个撤销步骤。

```json
{
  "type": "editTimelineKeys",
  "objectId": "model:TimelineBox",
  "property": "position.x",
  "timesSeconds": [1, 2],
  "additionalTracks": [
    { "objectId": "model:TimelineBox", "property": "position.y", "timesSeconds": [1, 2] }
  ],
  "edit": { "kind": "move", "deltaSeconds": 1 }
}
```

## 手势与历史

`p41-gestures.mts` 默认执行全部用例，也可在命令后追加一个或多个组名 `pose rigs ik complex touch path timeline motion layers recipes timing material outline assets snapshots`。全身 IK 同时拖动多个末端时，最后一个触点释放后才提交。取消或失焦会还原整次拖动。各组创建独立的场景。播放头、框选和拖动预览留在本地。修改已有姿势时，先按原时间及毫秒显示值匹配原键，再对新位置吸附。已有姿势轨可在指定时间执行 FK、局部及全身 IK。骨骼烘焙片段驱动姿势期间，先撤销烘焙或移除该片段再改下层姿势键。仅烘焙对象变换时仍可编辑姿势。独立 Agent 的对话开始流式响应后，切换页面不会停止该轮，主动停止仍会中断执行。

`match_motion`、`bake_motion`、`refine_action` 可分别预检。独占烘焙仍要求完整场景授权，拒绝基于烘焙前修订的写入。仅单独提交且有可逆快照的烘焙可以连续撤销至前一项编辑，历史冲突检查仍生效。编辑和分片合并后共用一个回执。远程申请租约和提交默认各等待 30 秒，读取和分片默认 10 秒。确认丢失时按原请求 ID 核对回执。

## Agent 编辑与查询

浏览器 Agent 可连接协议 4 场景。服务端对每次命令检查场景协议与页面绑定，旧协议共享期间继续拒绝接管。以剧目编辑成员进入场景，保持页面在线。可在仓库根目录执行 `node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/p41-gestures.mts`，在两个独立 Chromium 上下文中验证鼠标编辑、Agent 重放、个人历史和重开。

- 查询路径时用 `listResources` 指定 `kind: "pathPoints"`、`pathId` 和从零开始的 `offset`，每页最多 32 个点。使用返回的 `path.revision` 和点 ID 调用 `editPath`。点坐标和切线偏移使用路径局部坐标。定时参数 `u: null` 恢复自动分配。
- 用 `createAnchor` 创建锚点，`setAnchorParent` 和 `setCameraAim` 接收目标 ID 或用于解绑的 `null`。通过 `inspect` 的 `anchorParent` 和 `aimTarget` 验证结果。后台 MCP 创建及更新相机必须带当前绑定页面返回的修订号，重开后重新查询。
- 协议 4 下先用 `inspectModel` 读取 `geometryActions`、`inputHash` 与修订号。`editGeometry` 的 `action` 从返回列表选取，`expectedInputHash` 填输入摘要。共享实例可先执行 `makeIndependent`，再单独编辑。`convertTopology` 保留可恢复来源，`restoreTopology` 会回到该来源。`applyModifiers` 生成可编辑网格并消耗修改器栈，回退使用个人撤销。

## 完整协作（协议 4）

升级旧协议 3 场景时，在有编辑权限的单人剧目场景中，结束当前拖动或输入，点击「开启完整协作」。旧版共享场景先关闭旧共享。宿主锁定编辑器、保存修改、预检资产并核对版本，成功后重新挂载同一场景。新建且尚未保存的空场景会初始化为空对象列表。原始场景保存在迁移备份中。

- 连接后，成员直接使用摄影棚的视口、属性、大纲和时间轴。状态栏显示连接状态、修订号及同场景成员。只读成员可以观察场景。选择、视角和播放位置由每个客户端独立管理。
- 编辑使用 SDK 的目标 ID、资源租约和修订校验。撤销与重做针对当前参与者。遇到冲突时先查看当前版本，再处理保留的草稿。离线或结果未知时保留页面，先查询回执。已完成提交的回执按 `requestId` 持久化，服务重启后仍可重放原结果；会话有效期 30 分钟，有提交历史的用户以原 `sessionId` 重新加入。未完成的分片暂存事务、内存租约和未确认草稿不跨重启恢复，未知写请求先查询回执，不自动重放。
- 摄影棚 Camera Agent 按命令预检，申请受当前用户权限约束的独立短期委托。过期修订会被拒绝，需重新观察后再决定是否编辑。未升级的协议 3 单人模式继续使用本地编辑 API。协议 4 关闭整场景保存，浏览器、桌面和后台 Agent 均不得回退到旧写入。
- 协议 4 单次事务最多包含 1024 条领域命令，源文本累计预算 8 MiB，内联上传累计预算 128 MiB。`@dreamloom/stage-runtime` 在直接提交超过 64 条或序列化编辑超过 512 KiB 时自动转为分片暂存事务，客户端分片目标为 512 KiB；包含内联 `upload` 的编辑不走自动分片暂存。服务端每片最多 128 条命令且不超过 1 MiB，最多 32 片。场景路由下的暂存接口为 `POST /transactions`、`PUT /transactions/:id/chunks/:index`、`GET /transactions/:id` 和 `DELETE /transactions/:id`；manifest 请求体上限 16 KiB，分片请求体上限为 `maxTransactionChunkBytes + 256 KiB`。`acquire`、`preflight` 和 `commit` 通过 `staged` 标识引用暂存事务，正文不携带内联 `edits`；分片拒绝内联 `upload`。服务端校验清单、每片摘要、整体摘要、命令总数和源文本预算，暂存事务按场景、用户和会话隔离，有效期 2 分钟，每会话最多 4 个、每场景最多 32 个，取消或过期后清理。完整事务作为单个宿主修订原子提交。集成测试覆盖 65、256、1000 条编辑提交为单个原子修订并支持撤销重做，也覆盖最终编辑被拒后无部分状态、摘要与清单校验、重放竞争、会话与角色隔离以及委托范围限制。
- 提交时重新校验当前剧目成员身份、角色、资源租约和 fence；只读成员不能取得编辑租约。完整事务失败不产生部分状态。分片请求遇到网络错误或 5xx 响应时最多尝试 3 次，最终失败会尝试取消暂存事务。
- 旧版 Scene Pipe 解析保留脚本长度 32768 字符和最多 128 步的限制，旧通用脚本适配保留单脚本 1–64 条编辑限制。`pipe.validate` 与 `validatePipe` 只解析、检查资源与上下文，不写入持久化状态；`pipe.execute` 与 `executePipe` 使用同一解析和计划流程后执行。协议 4 的 `validatePipe` 先执行 `cameraPipePlan`，再通过 `validateOnly` 预检，`executePipe` 使用同一计划提交。播放、暂停和跳转在本地独立执行，不进入持久化编辑事务。
- 支持自定义 Geometry Pipe 配方。配方采用受控语法，由无导入的 WASM 内核解析和求值，不执行任意 JavaScript；校验限制为 8192 字符、最多 32 条语句和 64 个令牌，要求包含 `result =`，拒绝文件访问和脚本注入。混合元素选区拆分已支持，`separateMesh` 接受 `vertices`、`edges`、`faces` 的非空任意组合，在一笔事务内完成拆分；无效或陈旧 ID 会使整笔事务被拒绝且无部分状态。
- 大模型资产通过剧目资产库的分片上传写入内容寻址 blob，协议 4 模型导入只携带 `blobId` 引用，避免在事务中重复传输二进制。服务端单文件上限 128 MiB，默认分片 4 MiB，分片范围 256 KiB 至 8 MiB，最多 256 片，上传会话有效期 1 小时；Web 端大于 4 MiB 的资产使用 4 MiB 分片，小于等于 4 MiB 的资产走普通 `/blobs` 上传。创建上传时记录总大小、SHA-256、MIME 和分片大小，分片可通过 `x-chunk-sha256` 校验长度与摘要，完成时检查缺片、总长度和整体 SHA-256，按内容哈希存储并去重；清单和分片保存在对象存储，服务重启后可继续上传。服务端测试覆盖 5 MiB、20 MiB、50 MiB 默认 4 MiB 分片上传、缺片与损坏重试、去重、隔离、取消清理和重启恢复。协议 4 导入模型时由服务端校验 `blobId` 的剧目授权、读取对象并核对 SHA-256，再注册为外部资产；5 MiB 模型测试中场景 JSON 保持在 100 KB 以内，重启、撤销和重做后仍保留 `blob:<blobId>` 引用，20 MiB 与 50 MiB 模型测试验证不携带内联字节的 blob 引用导入。事务不能同时为同一编辑提供 `blobId` 与内联 `upload`。
- 不支持的协作操作、越界参数和未知命令明确返回错误。服务端权威层对未知协作请求返回 `INVALID`，领域 Pipe 对不支持的协作操作抛出明确错误，Camera Agent 对非法或未知分支返回 `INVALID_STAGE_EDIT` 或 `COMMAND_FAILED`，这些错误不会被静默忽略。`validatePipe` 失败时保留原始脚本供用户调整。
- 关闭编辑器仅离开会话。恢复版本和退回激活前的场景均会改变场景世代，操作前停止写入，详见[接入与回退](dreambird-integration.md#候选迁移与回滚)。

## 旧版位置协作（协议 3）

在已保存的剧目场景中点击顶部双人图标，等待显示「协作中」。其他剧目成员从另一浏览器打开同一场景即可看到当前版本。编辑者选择静态物体，输入以米为单位的 X、Y、Z 绝对位置，点击「移动到此位置」。关闭协作会影响该场景的所有参与者。默认单机身份下两个窗口共享账号，区分作者需要宿主提供可信身份和剧目成员关系。

- 当前支持独立的静态盒体与轮廓挤出体。没有稳定 UID、已绑定动画或依赖其他资源的对象不出现在列表中。普通工作台在共享时只读，场景视角、选择和时间仍归本地管理。退出共享可恢复普通编辑方式。
- 正在编辑时收到新版本，输入会留在当前标签页。冲突时先记录仍需要的数值，再放弃草稿、查看最新版并重新决定位置。即使移动不同物体也要检查整场景版本。远程更新会清除本地旧撤销历史。
- 离线时保留当前页面的草稿。未确认的请求只能用原来的 ID 和内容重试，恢复连接时先核对该请求再追赶新版本。放弃草稿不会撤销服务器已经收到的提交。不要在未确认时刷新或关闭页面。关闭页面后无法恢复本地草稿。
- 共享期间暂停摄影棚 Agent 接管和旧版保存，拒绝删除该场景。可继续更新独立的封面元数据。退出共享前先解决本地未决请求。只读成员无权移动、开启或关闭协作。

## 协议 3 路由与部署

先部署包含 0056 增量迁移的服务端，再更新 Web 端。已有场景默认关闭协作。数据由 DreamLoom 的剧目路由统一管理。每次写入都检查成员身份和场景版本。请求基址为 `/api/dramas/:dramaId/scenes3d/:sceneId`。

| 请求 | 用途 |
| --- | --- |
| GET、HEAD | 获取快照或仅校验 ETag。GET 返回 scene、collaboration、canEdit |
| POST /collaboration | 传入 enabled 和 If-Match。模式切换也推进版本，旧请求不能跨越模式切换 |
| POST /moves | 携带 If-Match、Idempotency-Key，正文为 sessionId、uid、position。只接受当前版本的绝对位置 |
| WebSocket /events | 发送版本通知，客户端通过 GET 读取已提交状态。漏通知时由客户端定期检查版本 |

服务端从已验证的用户身份与场景推导写入范围。版本、工程和回执在同一事务里提交。相同剧目、场景、用户、会话和请求键只能重放相同载荷。历史回执不授予新权限。WebSocket 在推送和心跳时复查访问资格。P3 的回执依赖现有数据库，在线通知使用当前进程事件总线，跨进程只能依靠版本检查追赶。没有跨资源合并或通用离线编辑。

## 协议 4 服务端接口

协议 4 增量迁移为 `0057_stage_authority`、`0058_stage_authority_archive` 和 `0059_stage_archived_versions`。以下请求均位于 `/api/dramas/:dramaId/scenes3d/:sceneId`，每次请求重新验证成员身份和当前角色，客户端不提交 actor。

| 请求 | 用途 |
| --- | --- |
| POST /sessions | 创建会话或使用原 sessionId 作为 resume 重新加入，会话有效期 30 分钟，返回 sessionId、incarnation、revision |
| POST /protocol | 提交 SDK 协议 4 信封，请求体上限 8 MiB。请求头 X-Scene-Client 标识会话，acquire、preflight、commit 与租约、修订和 requestId 绑定 |
| POST /transactions、PUT /transactions/:id/chunks/:index、GET /transactions/:id、DELETE /transactions/:id | 创建、上传、查询和取消分片暂存事务。单事务最多 1024 条命令、源文本 8 MiB、内联上传 128 MiB；每片最多 128 条且 1 MiB，最多 32 片 |
| GET /capabilities、GET /assets/health | 查询当前可用操作、资源范围和资产健康问题 |
| POST /delegations、DELETE /delegations/:id | 创建或撤销绑定签发用户的独立短期委托，有效期 1–300 秒，委托限制编辑范围，不替代宿主读权限 |
| POST /preflight | 预检资产和 UID，不写数据库 |
| POST /activate | 需要最新 If-Match，保存激活前场景备份，生成新 incarnation，SDK 修订从 0 开始，宿主 revision 继续递增 |
| GET /versions | 查询已保存的宿主与权威版本列表 |
| POST /restore | 需要最新 If-Match 与正文 `{ "revision": n }`，按目标版本恢复内容并生成新 incarnation，旧会话随世代失效 |
| POST /rollback | 需要最新 If-Match，恢复激活前备份并将 collaboration 置为 false，原协议 4 版本及引用保留在归档表，供受信维护代码调用 `loadArchivedVersion` 读取 |

缺少 `If-Match` 返回 428，版本过期返回 412。摄影棚 Camera Agent 按命令申请受当前用户权限约束的短期委托；独立 Agent Service 与 MCP 无头宿主复用同一工具注册、委托校验和协议 4 路由。

## 部署、回滚与 ABI 配套

服务端迁移按增量发布：协议 3 使用 `0056_stage_collaboration`，协议 4 增加 `0057_stage_authority`、`0058_stage_authority_archive` 和 `0059_stage_archived_versions`。已应用迁移文件、名称和 SQL 保持不变；数据库采用备份和前滚迁移，不删除或改写迁移表与已应用迁移。

1. 备份数据库、对象资产、旧锁文件和发布制品；停止新写入，关闭旧共享及确认场景保存。记录当前场景版本与未确认请求回执。
2. 先部署包含增量迁移的服务端，再部署 Web/桌面及配套 Worker 与 `kernel.wasm`。多实例按 `dramaId + sceneId` 将同一场景固定路由到唯一权威进程；会话、暂存事务和内存租约保存在当前进程。
3. 当前 2.10.0-rc.1 协议 4 要求 ABI 25 的 `kernel.wasm` 与 Worker 协议 26 配套加载，不能与 ABI 24 混用。桌面端将服务端依赖中的 `kernel.wasm` 复制为 `server-resources/stage-kernel.wasm`，运行时通过 `DREAMLOOM_STAGE_KERNEL_PATH` 指定；服务端也优先读取该变量，未设置时解析 `@dreamerbird/workbench/collaboration/kernel.wasm`。
4. 发布后运行下方协议 3 与协议 4 浏览器回归，三个入口均要求进程退出码为 0。专项测试覆盖 65、256、1000 条原子事务、撤销重做、失败回滚、权限、租约、委托、幂等、服务重启后的回执重放、5、20、50 MiB 分片上传与模型 blob 引用。

预检、激活或恢复验证失败时停止切流与新写入，查询 `GET /versions`，保留当前版本与回执。单场景使用 `POST /restore` 或 `POST /rollback`，两者均要求最新 `If-Match`；`restore` 恢复目标版本并生成新世代，`rollback` 恢复激活前备份并关闭协议 4，归档记录由受信维护代码读取。整体版本回退时，服务端、Web/桌面、Worker 与 `kernel.wasm` 必须一起回退，不能只回退 UI。未确认写请求先查询回执，不重放未知写请求。数据库回退使用备份恢复或新增前滚迁移，不删除、不改写迁移表或已应用 SQL。

## 旧版协议依赖及回归

当前 Workbench 为 2.10.0-rc.1。协议 3 的浏览器与服务端共用 `@dreamloom/script-core/p3`，其实现为仓库内接入 DreamBird 协作协议的独立 ESM 快照，来源为 [DreamBird 56dfa42b](https://github.com/DivXPro/DreamBird/commit/56dfa42b82af66ff0740250a6b373e7e9e1b448c) 的 `@dreamerbird/workbench/collaboration` 入口。`scripts/sync-dreambird-p3.mjs` 可从 DreamBird `packages/workbench/dist` 同步该快照、类型声明与 Apache-2.0 许可证。不要手改 vendor 文件。协议 4 直接使用 `@dreamerbird/workbench/collaboration` 的 2.10.0-rc.1 产物。

```sh
# DreamBird
pnpm --filter @dreamerbird/workbench build:scene
# DreamLoom
node scripts/sync-dreambird-p3.mjs /path/to/DreamBird
pnpm --filter @dreamloom/script-core build
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/server/scripts/verify-scene-recovery.mts project.json
```

浏览器回归从仓库根目录执行，使用 `scripts/with-temp-dir.mjs` 分配独立临时目录，`CHROMIUM_PATH` 指向本机 Chromium 或 Chrome 可执行文件。脚本启动真实临时服务端并使用两个独立浏览器上下文；进程退出码为 0 才判定通过，非零退出即失败。以下示例使用当前 macOS 的 Chrome 路径。

```sh
CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs \
--conditions=development apps/web/e2e/stage-sharing.mts

CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs \
--conditions=development apps/web/e2e/stage-protocol4.mts

CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs \
--conditions=development apps/web/e2e/p41-consistency.mts
```

- `apps/web/e2e/stage-sharing.mts` 为协议 3 回归入口，覆盖协作开关、双人移动、412 冲突与草稿保留或放弃、丢失确认后的相同幂等键重放、丢弃版本通知后的追赶与撤销、离线提交与重连、画布连接保持；脚本内通过 `page.routeWebSocket` 模拟 `/events` 版本通知丢包。
- `apps/web/e2e/stage-protocol4.mts` 为协议 4 浏览器回归入口，覆盖双用户加入、协作撤销重做、Camera Agent 命令、修订冲突、Scene Pipe 创建对象、结构重命名，以及确认后不再通过旧 PATCH、PUT 或 moves 路径写入。
- `apps/web/e2e/p41-consistency.mts` 为协议 4.1 浏览器回归入口，覆盖双用户一致性、协作撤销重做、Agent Pipe 对象创建、自定义 Geometry Pipe、混合拓扑选区拆分、大于 5 MiB 的 GLB 分片上传及双方可见与下载 SHA-256 校验、1000 条编辑分片事务提交及刷新后收敛。

本轮验收结果：上述三个脚本从仓库根目录执行后，进程退出码均为 0。

Agent 浏览器验收边界：`stage-protocol4.mts` 与 `p41-consistency.mts` 通过 Playwright `page.routeWebSocket` 桥接 `/api/dramas/:dramaId/stage-agent` 的 Agent 命令通道，Agent WebSocket 传输由测试桥接驱动。页面连接的临时服务端、SQLite 数据库、认证与剧目成员校验、服务端授权以及协议 4 权威提交均使用真实实现；桥接只替换 Agent 传输通道。

验收脚本只使用临时数据库。测试用身份提供者只在测试进程内启用，勿用于生产。
