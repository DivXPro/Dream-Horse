# 单机 ↔ SaaS 双形态兼容策略

> 2026-09-17 定稿。约束性规则见根目录 `AGENTS.md`「双形态兼容」一节;本文是完整分析与背景,供查阅。
>
> 2026-11-01 术语更新:数据层已统一为 `dramas` / `dramaId`(见 `docs/glossary.md`)。
> 文中出现的「工作区 / workspace」指**未来的租户作用域**;当前实现没有独立租户,
> 一部剧目就是隔离域,两者 id 目前是同一个。

## 目标与总原则

系统当前以**单机版**(本地服务 + sqlite + 本地存储)为基础开发,但架构必须保留平滑升级为**多用户 SaaS** 的兼容。

总原则:**单代码库、不分叉**——两种形态是同一构建产物的两套配置。每层环境差异收在接口(适配器)后面,切换由环境变量决定。仓库已有的三个样板:`ObjectStorage`(local/S3)、`AgentApi`(inject/未来 HTTP)、LLM provider 注册表(env key)。

## 逐层兼容矩阵

| 层 | 单机形态 | SaaS 形态 | 现状 |
|---|---|---|---|
| 数据库 | sqlite 文件 | Postgres(见专项) | drizzle 已抽象,有少量移植点 |
| 对象存储 | 本地目录 | S3 | ✅ 已完成,env 切换 |
| 身份 | 隐式单用户(固定 user) | 认证 + userId 归属 | ❌ 全缺,现在动手最便宜 |
| 文档同步 | HTTP 推拉 Loro update | HTTP + WS 实时枢纽 | ✅ 接口兼容,WS 日后加 |
| 生成任务 | 持久化任务 + DB lease + 默认后台 sweep | 外置 worker 消费同一张 jobs 表 | ✅ 执行器已落地,SaaS 差独立 worker 入口 |
| Dream Loom agent | 进程内 inject | agent 服务 HTTP 调 app | ✅ AgentApi 端口已就位 |
| LLM 配置 | 本机 env key | 按租户配额/自带 key | ✅ env 机制两态通用 |
| 前端 | 打进单机包 | 托管 | ⚠️ dramaId 写死,需登录态 |

## 数据库专项:为什么 SaaS 目标定 Postgres 而非 MySQL

实测当前代码(2026-09):

- `onConflictDoUpdate` **9 处**(实体 upsert、快照写入都在用)——drizzle 的 MySQL 方言不支持此 API(MySQL 只有 `ON DUPLICATE KEY UPDATE`,需逐处改写);Postgres 原生支持,零改动
- sqlite 与 Postgres 的 SQL 语义亲缘近(都有 RETURNING、严格事务);MySQL 在 JSON 类型、布尔、事务隔离默认级别上差异面大
- 迁移的实际工作量集中在:schema 定义层 90 处 `text()`/`integer()` sqlite 列型改写、`createDb` 解绑 better-sqlite3、5 处 `.run()`(sqlite 专属终结符)改写;另有 2 处裸 `` sql`...` ``(均为标准 `LIKE ... ESCAPE`,恰好可移植)
- **2026-09 已清零(落实时的新发现)**:`.run()`/`.get()`/`.all()` 共 8 处全部改为 `await` / `(await …)[0]`。关键障碍:drizzle 的事务回调在 better-sqlite3 下**必须同步**、在 Postgres 下**必须异步**,无可移植形态。两处多语句写(sessions.putMessages、POST /updates)因此摊平为顺序 await + 单语句批量插入;崩溃窗口自愈或安全,SaaS 落地时在 Postgres 适配层包回异步事务。`createDb` 已工厂化:`postgres://` 前缀明确抛「未实现」

除非有运维硬约束,**SaaS 数据库定为 Postgres**。

## 开发期纪律(成本最低点)

1. DB 访问只走 drizzle 可移植子集:不新增裸 SQL,不用 `.run()`,冲突/返回子句保持 pg 兼容写法
2. `createDb` 工厂化(**已落地**,src/db/index.ts):按连接串前缀分流——sqlite 路径/`:memory:` → better-sqlite3,`postgres://` → 抛「未实现」(SaaS 落地时在此接 pg 驱动)。调用点已全量 `await`,同步驱动换异步对业务透明
3. 新表/新列永远带 `dramaId`,用户体系落地后加 `userId`;单机版落固定 tenant/user。**数据模型缺"人"这一维是日后回填最痛的债**
4. 一切写入收口在路由层:SaaS 的鉴权、配额、审计将来全挂这一层;多一条直写库的路径,将来就多一个漏口
5. 配置全走 env,默认值即单机形态

## SaaS 缺口清单(评估于 2026-09)

1. **用户体系(最大缺口)**:无 users 表、无登录、无鉴权;`dramaId` 取自 URL 参数且不校验,谁拿到 id 就能读写谁的工作区。需 users + 认证(token/OAuth)+ 路由鉴权中间件 + workspace↔user 成员/权限表
2. **Dream Loom session 归属**:`agent_sessions` 只有 dramaId 没有 userId——共享工作区里所有人看到所有人的聊天。工具经 `AgentApi` 调路由时传身份头(端口已预留)
3. **前端单工作区写死**:`apps/web/src/boot.ts` 的 `WEB_WORKSPACE_ID` 常量;需登录态 + 工作区列表/切换
4. **文档协作无实时通道**:无 WebSocket,同步靠 HTTP 推拉;多人同编一集靠轮询收敛能用,光标 presence/即时性需 WS 枢纽
5. **生成任务**:状态、attempt 与 lease 在 DB;CLI/桌面默认启动后台 sweep,生图同步调用也已移到请求外执行。条件 UPDATE 抢占与 `finalizing` 幂等落资产支持并发 worker;SaaS 多实例仍需独立 worker 入口与跨实例限流
6. **运维面**:限流/配额/计量/审计全无;LLM key 为全租户共用 env 配置

## 演进路径

- **Phase 1(单体多用户)**:认证 + 各表/会话挂 userId + 前端登录与工作区切换。sqlite 也能扛,先解锁"多人各自用"
- **Phase 2(多实例)**:Postgres 移植与双方言 CI、生成任务外置 worker(**执行器已落地**:两个 gen service 实现 `GenJobAdvancer.advanceRunningJobs()` 请求外推进,`createGenJobSweep`(src/genjobs.ts)默认驱动,届时只剩独立 worker 入口与多实例配额)、WS 实时同步
- **Phase 3(商业化)**:配额/计费/审计

以上 Phase 内容现在一律不做——接口已留好,届时是"实现另一个适配器"而不是"重构"。
