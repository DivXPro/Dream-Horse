# DreamHorse Agent Guide

## 技术栈约定

- 包管理器:pnpm@10(pnpm-workspace 单仓,`apps/web` + `packages/*`)
- 测试:vitest(运行 `node scripts/with-temp-dir.mjs vitest run <file>`)
- **迁移只增不改**:`apps/server/drizzle/` 里已经生成/落过库的迁移文件禁止重写(改 SQL、改名、重新生成覆盖)。
  drizzle 用 `__drizzle_migrations.created_at` 与 `meta/_journal.json` 的 `when` 比对判断是否已应用,
  重写旧迁移会让它对不上账,在已升级过的库上重跑 `CREATE TABLE` 直接 `table already exists` 崩溃。
  上了库之后要改结构,一律新增下一个迁移。
  开发期确实需要覆盖时(迁移还没发布、本地库是空的),必须同时清掉本地库里那两张表并删掉
  `__drizzle_migrations` 里对应的 `created_at` 行,而不是删整个 `app.db`(会丢剧目数据)。

## 临时文件与测试产物

- 优先使用仓库现有的测试、打包和验收命令。临时的 Node 或 npm 包命令可用
  `node scripts/with-temp-dir.mjs <node|包名> ...` 运行。它为每次运行分配独立的 `.tmp/run-*`,
  并在命令返回或退出信号处理完成后删除该目录。
- 临时源码副本、解包目录和验收产物放在项目 `.tmp/`。只复制任务所需文件，任务结束前删除本次创建的目录。
- 新增 Node 测试继续使用 `node:os` 的 `tmpdir()`,并用 `try/finally` 或
  `afterEach`/`afterAll` 清理自己创建的目录;新增 shell 脚本用
  `trap 'rm -rf "$WORK"' EXIT`。
- 需要交付的安装包、测试报告和截图应在清理前移到约定的输出目录。
- 强制 `SIGKILL` 或断电可能遗留 `.tmp/run-*`。确认任务已停止后，仅清理该任务的残留目录。

## 国际化文案

- 新增、修改或删除面向用户的文案时，同步检查并更新 `apps/web/src/i18n/locales/` 中所有受影响的语言，
  包括菜单、提示和无障碍文本；保持翻译的含义、语气和交互意图一致，并符合各语言的自然表达。
- 同步更新引用旧文案的测试，检查各语言的翻译键和插值参数保持一致。仅调整特定语言时，以用户明确要求为准。

## UI 组件:shadcn + Base UI

- **组件库采用 shadcn/ui 的 `base-nova` 风格,底层原语是 `@base-ui/react`(不是 Radix)。**
  `apps/web/components.json` 已声明 `"style": "base-nova"`,现有 `button/popover/dialog/...` 均基于此。
- 新组件优先用 CLI 从 registry 引入:`npx shadcn@latest add <component>`,落在
  `apps/web/src/components/ui/`,再按需调整。
- 组合式 API:`Tooltip`/`Popover`/`Dialog` 等以 `Xxx` + `XxxTrigger` + `XxxContent` 导出;
  触发器包裹 Button 等自定义组件时用 Base UI 的 `render` prop,如
  `<TooltipTrigger render={<Button ... />}>`,不要多包一层 DOM。
- 样式:Tailwind v4(CSS-first,无 tailwind.config)+ `tw-animate-css` 动画工具类 + `cn()`(`@/lib/utils`)。
  Base UI 状态用 `data-open` / `data-closed` / `data-[side=...]` 属性选择器挂动画。
- 动效数值对齐 motion-token 规范(transitions-polish skill):tooltip 150ms 淡入 + 0.98 微缩放、
  icon swap 250ms ease-in-out 对称、open/close 不对称(open 慢 close 快)等;hover 意图延迟用组件的
  `delay` prop(Base UI 里 `delay` 属于 Provider 层)。

## 双形态兼容(单机 ↔ SaaS)

系统以单机版为基础开发,但一切代码必须保留升级为 SaaS 的兼容(完整分析见
`docs/standalone-saas-compatibility.md`):

- **DB 只走 drizzle 可移植子集**:不新增裸 SQL;不用 `.run()`(sqlite 专属终结符);
  冲突写入保持 Postgres 兼容——SaaS 目标库定为 Postgres(MySQL 方言不支持 `onConflictDoUpdate`)。
  调用点全量 `await`,不依赖 better-sqlite3 的同步语义;`createDb` 演进为按连接串前缀分流驱动。
- **写操作收口在路由层**。Agent 运行时位于 `packages/agent-runtime`。系统 Server 默认内嵌运行，
  设置 `AGENT_SERVICE_URL` 后将聊天流转发给 `apps/agent-service`。工具通过 `AgentApi` 的 inject 或
  HTTP 适配器复用现有业务路由，`list_assets` 复用系统侧只读资产目录。
- **服务间委托由系统 Server 签发**。独立 Agent 使用短期凭证调用系统，系统在各业务请求上校验
  剧目、会话和成员权限。签名私钥留在系统 Server。
- **MCP 复用 Agent 工具注册和 HTTP AgentApi**。外部客户端以短期 Bearer 凭证连接系统的剧目／会话
  MCP 入口，系统完成身份和会话归属校验后转发给独立 Agent。MCP 的内部委托仅用于工具路由。
  `AGENT_MCP_SERVICE_URL` 可单独启用 MCP，同时保留内嵌聊天。
- **MCP 自动签发复用宿主认证**。配置可信 `PrincipalProvider` 后可为当前用户拥有的会话签发凭证。
  刷新凭证保存摘要，按 `dramaId + userId + sessionId` 轮换并重新校验成员资格。单机沿用 CLI 签发。
- **MCP OAuth 由系统 Server 提供**。通过 `MCP_OAUTH_ORIGIN` 启用 OAuth 发现和浏览器确认，
  使用同一身份解析器、成员校验与凭证存储。OAuth 凭证还绑定完整的 MCP 会话资源。
- **Agent 剧本命令在服务端执行**。复用 `script-core` 命令和 `AgentApi` 的文档同步、
  实体、变更历史路由。浏览器收到 SSE 变更通知后拉取并合并 Loro 增量。
- **Agent 会话消息在服务端提交**。聊天流正常结束时以已存 transcript 为基线保存本轮
  user + assistant 消息，编辑/重试按用户消息 ID 替换旧分支。浏览器只读取会话消息，
  不再回写整段对话；所有读写按 `dramaId + userId + sessionId` 校验。独立 Agent 复用消息
  GET/PUT 路由，以 `ETag` 和 `If-Match` 进行条件提交。
- **新表/新列必带 `dramaId`**(用户体系落地后同样带 `userId`);单机版落固定
  tenant/user,不为单机省掉隔离列。
- **环境差异只走 env + 适配器**:存储(`ObjectStorage` local/S3)、DB、LLM key 全部由
  环境变量决定,代码里不出现「单机/SaaS」判断分支。
