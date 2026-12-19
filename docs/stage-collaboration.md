# 3D 摄影棚双客户端协作

本文说明旧版协议 3 的界面与操作。当前仓库已使用 2.10.0-rc.1。协议 4 服务支持按场景激活，现有摄影棚仅提供只读访问。详见[接入与回退](dreambird-integration.md#候选迁移与回滚)。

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

## 未发版 SDK

Web 端继续使用锁文件中的 Workbench 2.7.0。浏览器和服务端共用 `@dreamloom/script-core/p3`，其来源为 [DreamBird 56dfa42b](https://github.com/DivXPro/DreamBird/commit/56dfa42b82af66ff0740250a6b373e7e9e1b448c) 的独立 ESM 入口 `@dreamerbird/workbench/collaboration`。暂时随仓库收录构建产物、声明和 Apache-2.0 许可证，不依赖本地软链接。不要手改 vendor 文件。正式包提供该入口后可替换这层导出并删除快照。更新步骤如下。

```sh
# DreamBird
pnpm --filter @dreamerbird/workbench build:scene
# DreamLoom
node scripts/sync-dreambird-p3.mjs /path/to/DreamBird
pnpm --filter @dreamloom/script-core build
CHROMIUM_PATH=/usr/bin/chromium node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/web/e2e/stage-sharing.mts
node scripts/with-temp-dir.mjs node apps/server/node_modules/tsx/dist/cli.mjs --conditions=development apps/server/scripts/verify-scene-recovery.mts project.json
```

验收脚本只使用临时数据库。测试用身份提供者只在测试进程内启用，勿用于生产。

## P0–P3 候选升级运行手册

候选包位于 `vendor/dreamerbird/`，来源 DreamBird `19453e84`。当前应用依赖仍保持 2.7.0；候选尚未发布到生产，也没有 P4 UI。将其作为整套 SDK 与资源升级：在隔离环境审查 P4 契约，服务端先行部署，再部署 Web/桌面及匹配的 worker/kernel。发布前记录旧锁文件、发布制品和数据库备份；逐项验收上述七条路由，以及两客户端冲突、断线重连、旧 P3 编辑兼容与权限校验。检查 ABI 25、worker 26 配套，不能与生产 ABI 24 交叉加载。

若预检、激活或恢复验证失败，停止切流和新写入，查询 `GET /versions`，保留当前版本与回执，然后使用已实现并验证的 P4 rollback/restore 流程恢复场景；整体回退服务端和前端制品及 worker/kernel 到旧版，运行 P3 两客户端验收。不可只回退 UI，也不可重放未确认写请求。数据库迁移采用备份和新增前滚迁移，不删除或改写已应用迁移。只有 P4 服务端契约、授权和幂等行为落实后，才将这些步骤作为正式操作规程。
