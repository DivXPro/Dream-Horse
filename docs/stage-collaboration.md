# 3D 摄影棚双客户端协作

## 完整协作（协议 4）

在有编辑权限的单人剧目场景中，结束当前拖动或输入，点击「开启完整协作」。旧版共享场景先关闭旧共享。宿主锁定编辑器、保存修改、预检资产并核对版本，成功后重新挂载同一场景。新建且尚未保存的空场景会初始化为空对象列表。原始场景保存在迁移备份中。

- 连接后，成员直接使用摄影棚的视口、属性、大纲和时间轴。状态栏显示连接状态、修订号及同场景成员。只读成员可以观察场景。选择、视角和播放位置由每个客户端独立管理。
- 编辑使用 SDK 的目标 ID、资源租约和修订校验。撤销与重做针对当前参与者。遇到冲突时先查看当前版本，再处理保留的草稿。离线或结果未知时保留页面，先查询回执。重启后无提交记录的会话可能需要重新加入。
- 摄影棚 Camera Agent 按命令预检，申请受当前用户权限约束的独立短期委托。过期修订会被拒绝，需重新观察后再决定是否编辑。单人模式继续使用本地编辑 API。协议 4 关闭整场景保存，浏览器、桌面和后台 Agent 均不得回退到旧写入。
- 每次提交最多 64 条领域命令。Scene Pipe 的播放、暂停和跳转在本地独立执行，不能与持久化编辑混为一次提交。自由形式的几何配方、未映射的脚本和混合元素选区拆分可能被拒绝。客户端应先调用 validatePipe，失败时保留原始脚本供用户调整。
- 场景内模型导入受当前 SDK 限制，单个上传上限 4 MiB，批次需小于 8 MiB 并预留协议头。纹理通过剧目资产库读写。封面独立更新，不推进场景版本。
- 关闭编辑器仅离开会话。恢复版本和退回激活前的场景均会改变场景世代，操作前停止写入，详见[接入与回退](dreambird-integration.md#候选迁移与回滚)。

## 旧版位置协作（协议 3）

在已保存的剧目场景中点击顶部双人图标，等待显示「协作中」。其他剧目成员从另一浏览器打开同一场景即可看到当前版本。编辑者选择静态物体，输入以米为单位的 X、Y、Z 绝对位置，点击「移动到此位置」。关闭协作会影响该场景的所有参与者。默认单机身份下两个窗口共享账号，区分作者需要宿主提供可信身份和剧目成员关系。

- 当前支持独立的静态盒体与轮廓挤出体。没有稳定 UID、已绑定动画或依赖其他资源的对象不出现在列表中。普通工作台在共享时只读，场景视角、选择和时间仍归本地管理。退出共享可恢复普通编辑方式。
- 正在编辑时收到新版本，输入会留在当前标签页。冲突时先记录仍需要的数值，再放弃草稿、查看最新版并重新决定位置。即使移动不同物体也要检查整场景版本。远程更新会清除本地旧撤销历史。
- 离线时保留当前页面的草稿。未确认的请求只能用原来的 ID 和内容重试，恢复连接时先核对该请求再追赶新版本。放弃草稿不会撤销服务器已经收到的提交。不要在未确认时刷新或关闭页面。关闭页面后无法恢复本地草稿。
- 共享期间暂停摄影棚 Agent 接管和旧版保存，拒绝删除该场景。可继续更新独立的封面元数据。退出共享前先解决本地未决请求。只读成员无权移动、开启或关闭协作。

## 协议与部署

先部署包含 0056 增量迁移的服务端，再更新 Web 端。已有场景默认关闭协作。数据由 DreamLoom 的剧目路由统一管理。每次写入都检查成员身份和场景版本。请求基址为 `/api/dramas/:dramaId/scenes3d/:sceneId`。

| 请求 | 用途 |
| --- | --- |
| GET、HEAD | 获取快照或仅校验 ETag。GET 返回 scene、collaboration、canEdit |
| POST /collaboration | 传入 enabled 和 If-Match。模式切换也推进版本，旧请求不能跨越模式切换 |
| POST /moves | 携带 If-Match、Idempotency-Key，正文为 sessionId、uid、position。只接受当前版本的绝对位置 |
| WebSocket /events | 发送版本通知，客户端通过 GET 读取已提交状态。漏通知时由客户端定期检查版本 |

服务端从已验证的用户身份与场景推导写入范围。版本、工程和回执在同一事务里提交。相同剧目、场景、用户、会话和请求键只能重放相同载荷。历史回执不授予新权限。WebSocket 在推送和心跳时复查访问资格。P3 的回执依赖现有数据库，在线通知使用当前进程事件总线，跨进程只能依靠版本检查追赶。没有跨资源合并或通用离线编辑。

## 旧版协议依赖及回归

当前 Workbench 为 2.10.0-rc.1。旧版协议的浏览器和服务端共用 `@dreamloom/script-core/p3`，其来源为 [DreamBird 56dfa42b](https://github.com/DivXPro/DreamBird/commit/56dfa42b82af66ff0740250a6b373e7e9e1b448c) 的独立 ESM 入口 `@dreamerbird/workbench/collaboration`。暂时随仓库收录构建产物、声明和 Apache-2.0 许可证，不依赖本地软链接。不要手改 vendor 文件。正式包提供该入口后可替换这层导出并删除快照。更新步骤如下。

```sh
# DreamBird
pnpm --filter @dreamerbird/workbench build:scene
# DreamLoom
node scripts/sync-dreambird-p3.mjs /path/to/DreamBird
pnpm --filter @dreamloom/script-core build
CHROMIUM_PATH=/usr/bin/chromium node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/stage-sharing.mts
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/server/scripts/verify-scene-recovery.mts project.json
```

完整协作回归从 DreamLoom 根目录执行，使用两个独立的 Chromium 上下文和真实临时服务端。Agent 指令通过测试传输注入，委托和提交走真实协议。

```sh
CHROMIUM_PATH=/usr/bin/chromium node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/stage-protocol4.mts
```

验收脚本只使用临时数据库。测试用身份提供者只在测试进程内启用，勿用于生产。

## P4 部署与验收

候选包位于 `vendor/dreamerbird/`，来源 DreamBird `b2467ec7`。升级整套 SDK 与资源时，在隔离环境审查 P4 契约，服务端先行部署，再部署 Web/桌面及匹配的 worker/kernel。发布前记录旧锁文件、发布制品和数据库备份；逐项验收上述七条路由，以及两客户端冲突、断线重连、旧 P3 编辑兼容与权限校验。检查 ABI 25、worker 26 配套，不能与生产 ABI 24 交叉加载。

若预检、激活或恢复验证失败，停止切流和新写入，查询 `GET /versions`，保留当前版本与回执，然后使用已实现并验证的 P4 rollback/restore 流程恢复场景；整体回退服务端和前端制品及 worker/kernel 到旧版，运行 P3 两客户端验收。不可只回退 UI，也不可重放未确认写请求。数据库迁移采用备份和新增前滚迁移，不删除或改写已应用迁移。
