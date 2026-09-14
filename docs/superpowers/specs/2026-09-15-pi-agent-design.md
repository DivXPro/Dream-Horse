# PI Agent 设计：系统内置 Agent + 内置 Tools + Chat UI

> 日期:2026-09-15
> 状态:设计已确认,待实施
> 参考:`docs/laper-reference.md`(AI 顾问象限)、https://ui.shadcn.com/docs/helpers/ai-sdk

## 1. 背景与目标

在 DreamLoom 中植入 **PI Agent** 作为系统内置 agent,帮助用户通过自然语言操作本系统。MVP 定位三件事:

1. **系统操作助手** —— 查/建人物、场地,发起生图/生视频任务,查 job 状态等,以 tools 调用现有应用层 API;
2. **创作顾问** —— 聊创意、给剧本/分镜建议(对应 Laper 的 AI 顾问象限);
3. **剧本读写 + 自动分镜** —— 直接读写剧本文档(建场景、写台词、改状态),并能从剧本自动生成 storyboard shots。

非目标(MVP 不做):laper 的可聘请顾问模板市场、知识库 RAG、usage 计费账本、多 workspace/权限层。

### 已确认的关键决策

| 决策点 | 结论 |
| --- | --- |
| 整体架构 | 方案 A:服务端 agent loop + AI SDK 流式协议 + 客户端文档工具 |
| LLM 接入 | Provider 抽象层,多家可插拔(仿 imagegen/videogen 的 env 注册) |
| 写操作审批 | 全部自动执行,靠 Loro undo / job 状态兜底;不做审批 UI |
| Chat 入口 | 全局悬浮气泡(右下角),展开为聊天面板,挂在 AppShell 浮于所有视图之上 |

## 2. 总体架构

```
┌─ apps/web ──────────────────────┐    ┌─ apps/server ────────────────────┐
│ PiChat 悬浮气泡 (useChat)        │◄──►│ POST /api/.../agent/chat (SSE)    │
│  ├ 服务端 tool 结果直接渲染卡片   │UI  │  ├ agent/llm/  provider 抽象层    │
│  └ 文档类 tool 在客户端执行───────┼──► │  │   (env 注册,AI SDK adapter)  │
│    (WorkspaceSession/commands)  │tool│  └ 服务端 tools:entities/assets/ │
│  └ 会话 CRUD (REST)             │◄──►│    imagegen/videogen/preferences │
└─────────────────────────────────┘    │    agent_session/agent_message 表│
                                       └──────────────────────────────────┘
```

- **LLM 调用在服务端**:API key 不出服务端;provider 抽象与 imagegen/videogen 一脉相承。
- **剧本文档工具在客户端执行**:剧本文档是 Loro CRDT,只在客户端内存可读(服务端仅存二进制 blob)。文档类工具由服务端声明 schema,经 AI SDK client-tool 机制下发到前端,用 `WorkspaceSession` / `commands.ts` 执行,结果回传。所有文档修改实时反映到编辑器,且进入 Loro undo 栈——这是「写操作全部自动执行」的安全网。
- **Agent loop 交给 Vercel AI SDK**:服务端用 `ai` 包的 `streamText`(多步 tool calling、`stopWhen`、流式),前端用 `@ai-sdk/react` 的 `useChat`。不手写 chat completions 协议与 tool 编排循环。

## 3. 服务端:agent 内核

### 3.1 目录结构

```
apps/server/src/agent/
  llm/
    types.ts       # AgentLlmProvider 接口:capabilities(模型名/支持 tool calling)+ AI SDK model 实例
    registry.ts    # createAgentLlmProvidersFromEnv:env key 存在才注册进 Map;
                   #   AGENT_LLM_DEFAULT_PROVIDER 校验(仿 imagegen/index.ts)
    minimax.ts     # MiniMax(@ai-sdk/openai-compatible;复用 MINIMAX_API_KEY/BASE_URL 约定,
                   #   默认模型独立 env:AGENT_MINIMAX_MODEL)
    anthropic.ts   # Claude(@ai-sdk/anthropic,ANTHROPIC_API_KEY 存在才注册)
  tools/
    registry.ts    # 工具注册表:AI SDK tool()(zod schema + execute);服务端工具含 execute,
                   #   文档类工具只声明 schema(execute 在客户端)
    entities.ts    # 人物/场地工具
    assets.ts      # 资产查询工具
    generation.ts  # 生图/生视频任务工具
    script.ts      # 剧本文档工具(仅 schema 声明)
  prompt.ts        # PI system prompt 组装:人设常量 + 从 agent-skills/ 读取技能文档
```

`buildServer` 通过 `app.decorate` 注入 `agentLlm`(与 `imageGen`/`videoGen` 同模式)。

### 3.2 流式端点与路由(`routes/agent.ts`)

| 路由 | 说明 |
| --- | --- |
| `POST /api/workspaces/:id/agent/chat` | 请求 `{ sessionId, messages: UIMessage[] }`;响应为 `streamText(...).toUIMessageStreamResponse()` 的 SSE 流。Fastify 侧封装一个 web-Response → `reply.raw` 的透传 adapter(系统首个流式端点) |
| `GET /api/workspaces/:id/agent/providers` | 已注册 LLM provider 能力广告(仿 imagegen providers 路由) |
| `GET/POST/DELETE /api/workspaces/:id/agent/sessions` | 会话列表/新建/删除 |
| `GET /api/workspaces/:id/agent/sessions/:sid/messages` | 历史消息(从 `agent_message.parts_json` 还原 UIMessage) |
| `PUT /api/workspaces/:id/agent/sessions/:sid/messages` | 前端在流式完成后回写全量 messages(覆盖式,前端为真相来源) |

### 3.3 System prompt 与技能文档(agent-skills)

System prompt 由两部分组装:代码中的 PI 人设常量 + 从磁盘读取的 markdown 技能文档。

**技能文档**位于 `apps/server/agent-skills/`(用户可编辑的知识文档,中文书写):

| 文件 | 内容 |
| --- | --- |
| `system-operation.md` | 如何操作本系统:视图地图(写作/人物/场地/制片)、实体与资产概念、jobs 异步模式、各工具的行为约定(写前确认参数、写后汇报动作、生成任务返回 jobId 的说明方式) |
| `screenwriting.md` | 剧本编写原则:格式规范(场景标题/动作行/台词块,对齐系统数据模型)、结构与节拍、人物与对白写作指导 |
| `storyboarding.md` | 自动分镜原则:景别体系、镜头时长、视觉连贯性、分镜 prompt 编写规范(对齐 shot 数据模型与生图/生视频 pipeline) |

**加载方式**:`prompt.ts` 在首次构建 prompt 时读取三份文件,拼接为 `PI 人设 + 操作指南 + 剧本原则 + 分镜原则` 的完整 system prompt(读入后缓存)。文件缺失时跳过该节并 warn,不阻断启动。首版不做模板化。

## 4. 工具体系(PI 内置 tools)

**分界原则**:服务端 SQLite/service 能拿到的 → 服务端工具(`execute` 在服务端);剧本文档(Loro CRDT)→ 客户端工具(服务端只声明 schema,execute 在前端)。

### 4.1 服务端工具

| 工具 | 读/写 | 说明 |
| --- | --- | --- |
| `list_characters` / `get_character` | 读 | 人物列表/详情(含关系图谱边) |
| `upsert_character` | 写 | 新建/更新人物,走 entities 现有 zod 校验 |
| `delete_character` | 写 | 含孤儿资产 reap |
| `list_locations` / `upsert_location` / `delete_location` | 读/写 | 场地同上 |
| `list_assets` | 读 | 按类型查资产(形象图/分镜图/视频等) |
| `list_image_providers` / `create_image_job` | 读/写 | 生图:查能力 → 发任务(复用 imagegen service) |
| `list_video_providers` / `create_video_job` | 读/写 | 视频同上(复用 videogen service) |
| `get_job_status` | 读 | 生图/生视频 job 状态与结果(懒轮询推进) |
| `get_preferences` / `set_preference` | 读/写 | 键值偏好(制片设置等),支持 prefix 查询 |

实现上复用现有 service 层函数,不经过 HTTP 自调;输入校验复用 `@dreamloom/script-core` 的 zod schema。

### 4.2 客户端文档工具

| 工具 | 读/写 | 前端执行体 |
| --- | --- | --- |
| `read_script` | 读 | 从 WorkspaceSession 投影出剧集/场景/台词的结构化纯文本(控制长度:按场景摘要 + 按需展开),作为创作顾问与自动分镜的上下文 |
| `create_scene` | 写 | `commands.ts` 的 `createScene` |
| `create_character_cue` | 写 | `createCharacterAndAssignCue`(建人物并派台词) |
| `set_scene_status` | 写 | `setSceneStatus` |
| `move_block` | 写 | `moveBlock` |
| `get_shots_by_scene` | 读 | WorkspaceSession 现有 `getShotsByScene` |
| `create_storyboard_shots` | 写 | **自动分镜核心**:接收 shot 列表(sceneId、镜头描述、prompt、时长等),批量写入对应 scene 的 storyboard |

典型多步链路(用户一句「把第 2 集自动分镜并生成分镜图」):
`read_script`(客户端)→ LLM 产出镜头方案 → `create_storyboard_shots`(客户端)→ `create_image_job`(服务端,批量)→ 回复用户汇总 + jobId 列表。全程在 chat 消息流中以 tool 卡片展示。

## 5. 数据模型(migration 0007)

```text
agent_session
  id TEXT PK
  workspace_id TEXT NOT NULL
  title TEXT NOT NULL          -- 首条用户消息截断自动生成,可改
  provider TEXT                -- 当时使用的 LLM provider/model(记录用)
  model TEXT
  created_at INTEGER NOT NULL
  updated_at INTEGER NOT NULL

agent_message
  id TEXT PK
  session_id TEXT NOT NULL REFERENCES agent_session(id) ON DELETE CASCADE
  role TEXT NOT NULL           -- user | assistant | system
  parts_json TEXT NOT NULL     -- UIMessage parts 全量(文本 + tool 调用 + 结果)
  created_at INTEGER NOT NULL
```

消息回写策略:前端 `useChat` 的 `onFinish` 拿到完整 messages 后 PUT 覆盖式回写;断线/刷新后从服务端恢复会话。

## 6. 前端 Chat UI

### 6.1 目录

```
apps/web/src/agent/
  api.ts            # session CRUD + providers 查询,沿用 {error:{code,message}} 错误信封约定
  PiChat.tsx        # 悬浮气泡 + 展开面板(根组件,挂 AppShell)
  ChatPanel.tsx     # 消息列表 + 输入区;useChat(transport 指向 agent/chat)
  ToolCard.tsx      # tool call 卡片:工具名、参数摘要、状态(进行/完成/失败)、结果摘要
  client-tools.ts   # 客户端文档工具执行体,桥接 WorkspaceSession / commands
  sessions.ts       # 会话列表/切换/新建 hook
```

新增依赖:`ai`、`@ai-sdk/react`(web);`ai`、`zod`、`@ai-sdk/openai-compatible`、`@ai-sdk/anthropic`(server)。开发期可选 `@shadcn/helpers` 用于脚本化会话驱动 UI(见 §8)。

### 6.2 UI 形态(悬浮气泡,Laper 顾问风格)

- 右下角固定悬浮按钮(Lucide `Sparkles`,主色令牌),点击展开约 400px 宽、60vh 高的面板,scale/fade 轻动效;再点按钮或 ESC 收起。
- 面板结构:顶栏(「PI」+ 会话切换下拉 + 新会话)/ 消息流(用户靠右、PI 靠左,PI 消息渲染 markdown;tool 调用以 `ToolCard` 嵌于消息流,进行中显示 spinner 与人性化文案如「正在读取剧本…」)/ 输入区(Enter 发送、Shift+Enter 换行、流式中变为停止按钮)。
- 全局挂载于 `AppShell`,浮于所有视图之上,不改现有 rail/视图布局。
- 样式全部走 `app.css` 的 shadcn oklch 令牌,暗色自动跟随;组件用现有 `ui/` 体系(button/input/dropdown-menu/sonner + Base UI)。

### 6.3 客户端工具执行

`useChat` 的 `onToolCall` 分发到 `client-tools.ts`;执行体从 `boot.ts` 注入的 `WorkspaceSession` 读文档状态、调 `commands.ts` 执行写操作,结果经 `addToolOutput` 回传服务端继续 agent loop。

## 7. 错误处理

| 场景 | 行为 |
| --- | --- |
| 未配置任何 LLM key | chat 端点返回错误信封;面板显示「未配置模型」引导态(说明 env 变量),输入禁用 |
| LLM 流中断/超时 | stream error part;UI 内联错误 + 重试按钮;半成品消息不落库 |
| 服务端 tool 失败 | 作为 tool error output 回给 LLM,由 agent 决定重试或向用户解释;卡片标红 |
| 客户端 tool 失败(命令校验不通过等) | 同上路径;Loro 命令失败不破坏文档一致性,用户可 undo |
| 生成类任务 | tool 调用立即返回 jobId(异步 job 模式);卡片附进度入口,agent 可用 `get_job_status` 后续查询 |
| 会话回写失败 | toast 提示,不影响当前对话;下次成功回写覆盖 |

## 8. 测试

- **服务端单测**:provider registry(env 组合 → 注册结果)、各 tool 的 schema/execute(mock service 层)。
- **服务端集成**:chat 路由挂 mock LLM provider,断言 SSE 帧序列、tool 编排、错误信封。
- **前端单测**:`client-tools.ts` 在内存 Loro doc 上跑命令(读投影/写命令/undo)。
- **UI 确定性测试**:用 `@shadcn/helpers` 的 `createChat()` 脚本化会话驱动 `useChat`,对 `ChatPanel`/`ToolCard` 做无网络渲染测试(对应参考文档的核心用法)。
- **手工验收**:一条「读剧本 → 自动分镜 → 批量生成分镜图」端到端指令全链路。

## 9. 实施顺序(供 plan 参考)

1. server:LLM provider 抽象 + chat SSE 端点(echo/无工具先通流式)
2. server:session/message 表 + CRUD 路由
3. server:agent-skills 三份技能文档(system-operation / screenwriting / storyboarding)+ prompt.ts 组装
4. web:PiChat 悬浮气泡 + ChatPanel(先用脚本化假数据)/ 接通真实端点
5. server:服务端 tools(entities → generation → assets/preferences)
6. web:client-tools(文档读写)→ 自动分镜链路
7. ToolCard 完善、错误态、测试补齐
