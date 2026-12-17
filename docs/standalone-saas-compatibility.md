# 单机 ↔ SaaS 双形态兼容策略

> 2026-09-17 定稿。约束性规则见根目录 `AGENTS.md`「双形态兼容」一节;本文是完整分析与背景,供查阅。
>
> 2026-11-01 术语更新:数据层已统一为 `dramas` / `dramaId`(见 `docs/glossary.md`)。
> 文中出现的「工作区 / workspace」指**未来的租户作用域**;当前实现没有独立租户,
> 一部剧目就是隔离域,两者 id 目前是同一个。
>
> 2026-11-19 Agent 运行时拆分:LLM、prompt、Skills、工具、附件转换与单轮编排已迁入
> `packages/agent-runtime`;系统 Server 保留路由、鉴权、DB、对象存储和 SSE,单机仍内嵌运行。
>
> 2026-11-20 独立 Agent 链路:新增 `apps/agent-service`。系统 Server 通过短期签名凭证委托用户
> 身份，独立进程通过 HTTP 执行工具并条件提交会话消息。
>
> 2026-11-19 身份透传更新:请求身份、剧目成员权限和 Agent 内部委托已落地;
> 真实登录/OAuth、成员管理接口和 scope 细粒度校验仍属于 SaaS 接入工作。

## 目标与总原则

系统当前以**单机版**(本地服务 + sqlite + 本地存储)为基础开发,但架构必须保留平滑升级为**多用户 SaaS** 的兼容。

总原则:**单代码库、不分叉**。每层环境差异收在接口(适配器)后面,由宿主和环境变量装配。仓库已有的三个样板:`ObjectStorage`(local/S3)、`AgentApi`(inject/HTTP)、LLM provider 注册表(env key)。

## 逐层兼容矩阵

| 层 | 单机形态 | SaaS 形态 | 现状 |
|---|---|---|---|
| 数据库 | sqlite 文件 | Postgres(见专项) | drizzle 已抽象,有少量移植点 |
| 对象存储 | 本地目录 | S3 | ✅ 已完成,env 切换 |
| 身份 | 隐式单用户(固定 user) | 认证 + userId 归属 | ⚠️ 身份适配器、成员权限与 Agent 透传已完成;真实认证待接入 |
| 文档同步 | HTTP 推拉 Loro 增量 + SSE 变更通知 | 跨实例广播与协作实时通道 | 已支持浏览器合并服务端写入 |
| 生成任务 | 持久化任务 + DB lease + 默认后台 sweep | 外置 worker 消费同一张 jobs 表 | ✅ 执行器已落地,SaaS 差独立 worker 入口 |
| DreamHorse agent | runtime 由系统 Server 内嵌，`AgentApi` 走 inject | `apps/agent-service` 独立运行，`AgentApi` 走 HTTP | ✅ 双形态可启动 |
| LLM 配置 | 本机 env key | 按租户配额/自带 key | ✅ env 机制两态通用 |
| 前端 | 打进单机包 | 托管 | ⚠️ dramaId 写死,需登录态 |

## 数据库专项:为什么 SaaS 目标定 Postgres 而非 MySQL

实测当前代码(2026-09):

- `onConflictDoUpdate` **9 处**(实体 upsert、快照写入都在用)——drizzle 的 MySQL 方言不支持此 API(MySQL 只有 `ON DUPLICATE KEY UPDATE`,需逐处改写);Postgres 原生支持,零改动
- sqlite 与 Postgres 的 SQL 语义亲缘近(都有 RETURNING、严格事务);MySQL 在 JSON 类型、布尔、事务隔离默认级别上差异面大
- 迁移的实际工作量集中在:schema 定义层 90 处 `text()`/`integer()` sqlite 列型改写、`createDb` 解绑 better-sqlite3、5 处 `.run()`(sqlite 专属终结符)改写;另有 2 处裸 `` sql`...` ``(均为标准 `LIKE ... ESCAPE`,恰好可移植)
- **2026-09 已清零(落实时的新发现)**:`.run()`/`.get()`/`.all()` 共 8 处全部改为 `await` / `(await …)[0]`。关键障碍:drizzle 的事务回调在 better-sqlite3 下**必须同步**、在 Postgres 下**必须异步**,无可移植形态。会话 transcript 的替换与时间戳更新收口到 `writeDbBatch`(`src/db/index.ts`),同步驱动下的多语句写入具备原子性;接入 Postgres 时只需在该适配层提供异步事务实现。`POST /updates` 仍为顺序 await 追加。`createDb` 已工厂化:`postgres://` 前缀明确抛「未实现」

除非有运维硬约束,**SaaS 数据库定为 Postgres**。

## 开发期纪律(成本最低点)

1. DB 访问只走 drizzle 可移植子集:不新增裸 SQL,不用 `.run()`,冲突/返回子句保持 pg 兼容写法
2. `createDb` 工厂化(**已落地**,src/db/index.ts):按连接串前缀分流——sqlite 路径/`:memory:` → better-sqlite3,`postgres://` → 抛「未实现」(SaaS 落地时在此接 pg 驱动)。调用点已全量 `await`,同步驱动换异步对业务透明
3. 新表/新列永远带 `dramaId`,用户体系落地后加 `userId`;单机版落固定 tenant/user。**数据模型缺"人"这一维是日后回填最痛的债**
4. 一切写入收口在路由层:SaaS 的鉴权、配额、审计将来全挂这一层;多一条直写库的路径,将来就多一个漏口
5. 配置全走 env,默认值即单机形态

## 身份透传现状(2026-11-19)

- `PrincipalProvider` 是入口身份适配器:单机固定返回 `user_local`,不增加本地注册/登录;
  SaaS 宿主可经 `buildServer` / `createServerRuntime` 注入真实认证实现。客户端声明的
  `userId` 不作为身份依据。
- `drama_members` 是剧目访问唯一依据,旧库迁移把创建者回填为 owner。owner/editor
  可写,viewer 只读,只有 owner 可重命名/删除剧目;非成员统一得到 404。`dramas.userId`
  仅保留创建者归属,不再决定成员可读范围。
- 每个剧目请求挂载 `RequestContext { principal, dramaId, role, requestId }`。Agent 的
  `AgentApi` inject 调用通过进程内异步上下文传递当前 principal。下游路由仍检查成员权限。
  浏览器请求由 `PrincipalProvider` 解析身份。独立 Agent 使用系统 Server 签发的 Ed25519
  短期凭证。系统校验用途、剧目和路由白名单，并在每次回调时按 `dramaId + userId + sessionId`
  核验数据库中的会话归属和当前成员权限。没有会话路径参数的剧目级路由也执行这两项核验。
- `Principal.scopes` 已随上下文透传,但尚未独立执行 scope 授权;当前写权限由成员角色决定。
  邀请、成员管理、OAuth 和登录 UI 属于 SaaS 接入工作。

## Agent 工具的数据访问

- Agent 运行时是 `packages/agent-runtime`:拥有 LLM provider 注册、system prompt、Skills、工具注册与执行、
  剧本命令、附件转换、PDF/OCR 和一轮聊天编排。它只依赖 `AgentApi`、会话 transcript 端口、列表资产函数
  和宿主注入的路径/OCR 配置,不依赖 Fastify、Drizzle、SQLite 或对象存储。
- 单机版由 `apps/server` 内嵌 runtime。独立 Agent 使用 `createHttpAgentApi` 访问应用业务路由，
  认证由传输适配器附加。后续 MCP 接入可复用 runtime 的 `createTools` 和 `AgentApi`。
- 会话存储留在应用侧：`AgentSessionsStore` 仍按 `dramaId + userId + sessionId` 校验和读写消息。
  独立 Agent 从现有消息 GET 路由读取 transcript 和 `ETag`，完成时向现有 PUT 路由提交 `If-Match`。
  版本检查和消息替换在同一事务内执行，版本冲突返回 412。
- 实体、关系、偏好、生图与生视频任务、会话附件统一通过 `AgentApi` 调用现有业务路由。
  inject 适配器传递当前请求的 principal，路由负责剧目成员权限和会话归属校验。
- `list_assets` 由系统侧只读资产目录提供。内嵌模式注入目录函数，独立模式通过仅接受委托凭证的
  `GET /api/dramas/:dramaId/agent/asset-catalog` 调用同一函数。资产内容访问沿用原有 URL。
- 工具层只依赖操作端口和返回数据。数据库、对象存储和生成服务由应用侧接入，生成任务的异步执行
  和结果回填继续由生成服务和后台任务处理。
- 剧本工具在服务端用 `AgentApi` 读取现有快照和增量，恢复 `DramaSession` 后执行
  `script-core` 命令。实体写入、Loro 增量与变更历史均走现有路由。工具结果在同一次对话请求中
  交还模型，历史批次使用该轮回复的消息 ID。`create_episode`、`update_episode`、`delete_episode`
  管理剧集型剧目的分集：名称与删除随 Loro 增量持久化，删除时同步清理分集大纲；电影单集不受支持，
  最后一集不能删除。`read_episode_outlines`、`update_episode_outline`、`delete_episode_outline`
  复用分集大纲路由，按 `episodeId` 读取、完整替换或清空梗概与时长；重命名保留大纲，删除剧集时一并
  清理。整套变更在 Agent 的工具卡中显示。
- 浏览器在发送对话前先提交本地剧本编辑。收到现有 SSE 通道的 `script` 变更通知或重新连接后，
  按序号拉取增量并与本地文档合并。首次打开剧目时用条件写入建立唯一快照，后续编辑追加增量。
- `POST /agent/chat` 先读取该
  `dramaId + userId + sessionId` 下已存的消息，以它作为上下文基线，只接受本轮最新一条用户消息。
  编辑历史消息或重试时按该用户消息 ID 裁掉旧分支。浏览器读取服务端生成的对话。
- 内嵌 Agent 在首个完整 step 后保存本轮用户消息和助手回复，后续每个完整 step 更新同一条助手消息。
  每步提交成功后才继续下一步。SSE 断开后，正在运行的回合仍可执行到结束。
  聊天面板用 `DELETE /sessions/:id/turns` 同时取消本会话正在执行和已排队的回合，无需等聊天响应头。
  停止后保留最后一个完整 step 的内容。需要单独取消某个回合的客户端可用 `X-DreamLoom-Agent-Turn`
  响应头中的 ID 请求 `DELETE /sessions/:id/turns/:turnId`。应用退出会停止执行，重新启动后可读取已保存的消息。
- 会话列表返回当前用户有回合在执行的 `runningSessionId`，供重新挂载的聊天面板恢复会话。
  `GET /sessions/:id/messages` 同时返回 `running` 和消息 `version`。面板重新打开时向系统 Server 核对执行状态，
  回合仍在执行时显示「停止」并继续轮询。带 `?afterVersion=<version>` 的请求只在版本变化时返回消息。
- 内嵌聊天的 `write_todos` 返回本轮完整待办清单，随助手消息的工具结果进入相同的 step 检查点。
  恢复后台回合时，信息流和待办清单随已提交的检查点更新。全部待办完成时移除卡片，发送按钮根据回合的执行状态恢复。
  手动停止后按已提交的版本重新判断是否显示。
- 独立 Agent 仍在聊天流正常完成时通过 `PUT /sessions/:id/messages` 条件提交。该路由也兼容显式替换调用。
  同一进程内，同一会话的对话按会话串行执行。提交失败时向客户端返回流错误，并保留最近一次成功写入的 transcript。

## 本地运行两个进程

先在仓库根目录安装依赖并构建 `script-core`。生成一对 Ed25519 PEM 密钥，私钥只交给系统 Server，
公钥提供给独立 Agent。以下示例从仓库根目录运行，两个终端使用同一个密钥目录的绝对路径。

```sh
pnpm --filter @dreamloom/script-core build
key_dir="$(mktemp -d)"
(umask 077; openssl genpkey -algorithm ED25519 -out "$key_dir/private.pem")
openssl pkey -in "$key_dir/private.pem" -pubout -out "$key_dir/public.pem"
printf '%s\n' "$key_dir"
```

系统 Server 默认在 `127.0.0.1:8787` 监听。设置 `AGENT_SERVICE_URL` 启用独立模式。

```sh
AGENT_SERVICE_URL=http://127.0.0.1:8788 \
AGENT_DELEGATION_PRIVATE_KEY_FILE="$key_dir/private.pem" \
pnpm --filter @dreamloom/server start
```

独立 Agent 默认在 `127.0.0.1:8788` 监听。第二个终端设置 `key_dir` 和模型供应商环境变量，
例如 `OPENAI_API_KEY`。Agent 的模型配置来自其进程环境，系统设置页的数据库配置仍供内嵌模式和系统侧功能使用。

```sh
AGENT_SYSTEM_URL=http://127.0.0.1:8787 \
AGENT_DELEGATION_PUBLIC_KEY_FILE="$key_dir/public.pem" \
pnpm --filter @dreamloom/agent-service start
```

浏览器仍访问系统 Server，模型列表、会话标题和聊天 SSE 由系统转发。系统通过现有 `DATA_DIR`
持久化会话，独立 Agent 的 `AGENT_DATA_DIR` 用于 OCR 等本地运行资源。
跨主机部署时使用受保护的服务网络或 HTTPS，并在对外的系统 Server 注入经过认证的
`PrincipalProvider`。CLI 未设置 `AGENT_SERVICE_URL` 时沿用内嵌模式。桌面也默认内嵌，
可通过[桌面 Agent 子进程](desktop-packaging.md#桌面-agent-子进程)的启动开关试用独立模式。
桌面宿主为本地用户聊天提供 Camera Studio 的逐轮窗口绑定，并按请求交给子进程当前选中的模型配置。
独立部署的 Agent Service 从自己的环境加载内置供应商，系统可随聊天或标题请求传入默认自定义供应商。

## 外部 Agent 通过 MCP 调用工具

独立 Agent 提供 Streamable HTTP 工具执行。外部客户端连接系统 Server 的
`/api/dramas/<dramaId>/agent/sessions/<sessionId>/mcp`，使用 `Authorization: Bearer <token>`。
系统校验凭证、剧目成员和会话归属，再签发内部委托。独立 Agent 复用现有工具注册、输入校验
和 HTTP `AgentApi`。浏览器 Origin 请求会被拒绝。既有 Web 和桌面聊天入口照常使用。

按上节启动独立 Agent。系统 Server 配置 `AGENT_SERVICE_URL` 后也会启用 MCP。若只希望把
MCP 工具交给独立进程，设置 `AGENT_MCP_SERVICE_URL=http://127.0.0.1:8788` 和
`AGENT_DELEGATION_PRIVATE_KEY_FILE`，系统聊天仍在系统 Server 内嵌运行。MCP 工具执行
可以独立于聊天模型配置运行。

### 使用现有认证自动签发和刷新

先在 DreamHorse 中创建会话。宿主为系统 Server 注入经过认证的 `PrincipalProvider` 并启用 MCP 后，
可在 MCP 地址下调用以下两个端点：

| 方法与路径后缀 | 认证 | 用途 |
|---|---|---|
| `POST /credentials` | 现有用户认证，JSON 请求体可传 `{}` | 为认证用户所拥有的会话签发访问凭证与刷新凭证 |
| `POST /credentials/refresh` | `Authorization: Bearer <refreshToken>` | 为同一个剧目、用户和会话轮换凭证 |

响应包含 `accessToken`、`accessTokenExpiresAt`、`refreshToken`、`refreshTokenExpiresAt` 和
`tokenType`。过期时间使用 Unix 毫秒。访问凭证最多有效 15 分钟。刷新授权从首次签发起有效
30 天，每次刷新只能使用当前凭证一次。数据库只保存刷新凭证的摘要，刷新时重新校验剧目成员和
会话归属。`viewer` 仍按剧目规则只读。跨主机访问使用 HTTPS。

TypeScript 外部 Agent 可以将现有认证请求函数 `authenticatedFetch` 传给 `issueMcpCredentials`。
随后把 `createMcpCredentialFetch` 提供给 MCP SDK，宿主可在 `onCredentialsChanged` 中保存轮换后的
凭证，进程重启后从保存的凭证恢复：

```ts
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createMcpCredentialFetch, issueMcpCredentials } from '@dreamloom/agent-runtime/mcp-credentials'

const credentials = await issueMcpCredentials(mcpUrl, authenticatedFetch)
await saveCredentials(credentials)
const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
  fetch: createMcpCredentialFetch({ mcpUrl, credentials, onCredentialsChanged: saveCredentials }),
})
```

该适配器在发起 MCP 请求时检查剩余有效期，进入最后一分钟便提前刷新，并合并同一实例中的并发刷新。
刷新授权到期或凭证丢失后，使用现有用户认证重新签发。使用 MCP OAuth 发现流程的客户端需要通过
下面的 OAuth 流程取得授权。

### 使用 MCP OAuth 授权

在系统 Server 配置 `MCP_OAUTH_ORIGIN=https://dreamloom.example.com`，并启用独立 MCP 服务。
由宿主注入可信 `PrincipalProvider`，使浏览器访问 `/oauth/authorize` 时能用现有登录态解析用户。
如果登录由网关负责，登录完成后应回到原授权地址。外部客户端使用与该 origin 一致的完整会话 MCP URL。

| 入口 | 用途 |
|---|---|
| `GET /.well-known/oauth-protected-resource/api/dramas/<dramaId>/agent/sessions/<sessionId>/mcp` | 由 MCP 401 的 `WWW-Authenticate` 指向，返回资源及授权服务器地址 |
| `GET /.well-known/oauth-authorization-server` | 发现注册、授权和令牌端点 |
| `POST /oauth/register` | 动态注册公开客户端，使用 `token_endpoint_auth_method=none` |
| `GET` / `POST /oauth/authorize` | 解析现有用户身份，校验剧目成员和会话归属，由用户确认或拒绝授权 |
| `POST /oauth/token` | 用 PKCE S256 兑换授权码，或轮换刷新凭证 |

授权和令牌请求的 `resource` 都填入完整会话 MCP URL。授权范围为 `mcp:tools`，具体工具权限由当前成员角色决定。
回调地址采用注册时的完整 URI，支持 HTTPS
和本地回环 HTTP。授权码有效期为五分钟，只可兑换一次。客户端注册时可在 `grant_types` 中声明
`authorization_code` 和 `refresh_token`，以取得可轮换的刷新凭证。OAuth 访问凭证最长有效 15 分钟，
刷新授权最长 30 天。刷新绑定客户端和会话资源，重复使用已轮换的刷新凭证会撤销该次授权的刷新链。
成员资格和 `dramaId + userId + sessionId` 归属在兑换、刷新和工具请求时重新校验。

OAuth 启用需要公网 origin、可信用户认证和独立 MCP 服务三项配置。单机仍可用下方 CLI 签发。
目前以动态注册接入支持 PKCE 的公开客户端。

### 单机使用 CLI 签发

单机默认沿用 `agent:mcp-token`，由持有系统私钥的操作员在系统侧签发访问凭证。默认用户为
`user_local`，也可通过第三个参数指定用户。访问凭证有效期为 15 分钟，到期后可重新运行签发命令。

```sh
export AGENT_DELEGATION_PRIVATE_KEY_FILE="$key_dir/private.pem"
drama_id='<dramaId>'
session_id='<sessionId>'
token="$(pnpm --silent --filter @dreamloom/server agent:mcp-token "$drama_id" "$session_id")"
mcp_url="http://127.0.0.1:8787/api/dramas/$drama_id/agent/sessions/$session_id/mcp"
```

默认 CLI 凭证不授予摄影棚编辑权限。需编辑 3D 场景时，在上述签发命令末尾追加 `--camera-editor`，例如
`pnpm --silent --filter @dreamloom/server agent:mcp-token "$drama_id" "$session_id" --camera-editor`。
该选项在签名范围中加入 `drama:write`。系统仍会核对当前会话归属和 owner 或 editor 角色。
仅当独立 Agent 服务为此会话绑定了无头编辑器时，摄影棚检查、预检与编辑工具才会出现。
选择操作依赖同一编辑会话，关闭后需重新选择。MCP 不会自动接管已打开的浏览器或桌面编辑器。

将 `mcp_url` 配置为客户端的 Streamable HTTP 地址，并设置 `Authorization: Bearer $token` 请求头。
客户端可通过 `tools/list` 获取当前工具和参数结构，通过 `tools/call` 调用。MCP 传输本身无状态。
URL 中的会话用于限定调用和附件归属，工具结果返回给外部客户端。`viewer` 成员可调用读取工具，
写入仍由业务路由拒绝。将独立 Agent 的内部端口留在受保护的服务网络中，对外客户端使用系统 Server 地址。

## SaaS 缺口清单(更新于 2026-11-20)

1. **真实用户认证**:已有 users 表、身份适配器、`drama_members` 和路由鉴权;仍需接入
   token/OAuth、匿名请求拒绝策略、用户/成员管理接口与 scope 校验
2. **DreamHorse session 归属**:会话已按 `dramaId + userId` 隔离,Agent 工具也保留当前
   principal;共享剧目内不同用户的聊天互不可见。远程 transcript 已支持事务内条件提交。
   同一会话的整轮执行仍在单个 Agent 进程内串行，跨实例的工具副作用需要单独协调
3. **前端单工作区写死**:`apps/web/src/boot.ts` 的 `WEB_WORKSPACE_ID` 常量;需登录态 + 工作区列表/切换
4. **文档同步扩展**:Agent 每次执行工具时读取整部剧目的快照和已存增量。浏览器追加增量，
   停用旧的客户端快照压缩流程，避免压缩时重置增量序号或删除并发写入。写入排序和 SSE
   广播目前限于单进程。多实例部署需要共享的序号分配、跨实例广播和服务端压缩。
5. **生成任务**:状态、attempt 与 lease 在 DB;CLI/桌面默认启动后台 sweep,生图同步调用也已移到请求外执行。条件 UPDATE 抢占与 `finalizing` 幂等落资产支持并发 worker;SaaS 多实例仍需独立 worker 入口与跨实例限流
6. **运维面**:限流/配额/计量/审计全无;LLM key 为全租户共用 env 配置
7. **MCP 凭证部署**:系统已提供 OAuth 发现、用户确认和刷新。部署时需配置公开 HTTPS origin，
   并由宿主接入真实浏览器登录态。

## 演进路径

- **Phase 1(单体多用户)**:真实认证 + 前端登录与工作区切换 + 成员管理。身份透传、
  剧目成员鉴权和 Agent 会话按用户归属已完成;sqlite 也能扛,先解锁"多人各自用"
- **Phase 2(多实例)**:Postgres 移植与双方言 CI、生成任务外置 worker(**执行器已落地**:两个 gen service 实现 `GenJobAdvancer.advanceRunningJobs()` 请求外推进,`createGenJobSweep`(src/genjobs.ts)默认驱动,届时只剩独立 worker 入口与多实例配额)、WS 实时同步
- **Phase 3(商业化)**:配额/计费/审计

未启动的 Phase 内容暂不扩张;身份接入按适配器边界实现,避免侵入业务路由。
