# DreamLoom Agent Guide

## 技术栈约定

- 包管理器:pnpm@10(pnpm-workspace 单仓,`apps/web` + `packages/*`)
- 测试:vitest(运行 `npx vitest run <file>`)
- **迁移只增不改**:`apps/server/drizzle/` 里已经生成/落过库的迁移文件禁止重写(改 SQL、改名、重新生成覆盖)。
  drizzle 用 `__drizzle_migrations.created_at` 与 `meta/_journal.json` 的 `when` 比对判断是否已应用,
  重写旧迁移会让它对不上账,在已升级过的库上重跑 `CREATE TABLE` 直接 `table already exists` 崩溃。
  上了库之后要改结构,一律新增下一个迁移。
  开发期确实需要覆盖时(迁移还没发布、本地库是空的),必须同时清掉本地库里那两张表并删掉
  `__drizzle_migrations` 里对应的 `created_at` 行,而不是删整个 `app.db`(会丢剧目数据)。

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
- **写操作收口在路由层**:server 侧 agent 工具一律经 `AgentApi` 端口
  (`apps/server/src/agent/tools/api.ts`,当前为 inject 适配器)调用业务路由,禁止 drizzle 直写库。
  `tools/entities.ts` 的既有工具是待迁移的旧模式,不要仿照。
- **新表/新列必带 `dramaId`**(用户体系落地后同样带 `userId`);单机版落固定
  tenant/user,不为单机省掉隔离列。
- **环境差异只走 env + 适配器**:存储(`ObjectStorage` local/S3)、DB、LLM key 全部由
  环境变量决定,代码里不出现「单机/SaaS」判断分支。
