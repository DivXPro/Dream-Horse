# Agent 会话附件设计

日期：2026-10-27
状态：已确认

## 背景与目标

Agent 输入区已有附件按钮，但尚未实现上传。此次增加会话级附件能力：

- 支持任意扩展名和 MIME 类型的文件上传、持久化与下载。
- 附件仅属于 Agent 会话，不进入项目 `assets`，也不供人物、分镜等项目资产复用。
- 单机模式保存到本地目录，SaaS 模式保存到 S3 兼容对象存储，业务层不感知部署差异。
- 图片、PDF、文本等按模型能力转换；其他二进制文件只提供元数据、下载和显式解析扩展点，不宣称模型能直接理解任意格式。
- 首版统一经应用服务端 multipart 上传，不实现浏览器直传 S3。

首版默认限制为单文件 20 MiB、单条消息 10 个附件、单会话总容量 200 MiB。“任意文件”指不限制格式，不指不限容量。

## 方案选择

采用统一服务端上传：

```text
浏览器 multipart
  → Fastify 附件路由
  → AgentAttachmentService
  → ObjectStorage.put
  → local / s3
```

现有 `createObjectStorageFromEnv` 已根据 `ASSET_STORAGE=local|s3` 选择实现，本地目录由 `ASSET_DIR` 决定，S3 使用既有 bucket、endpoint、prefix 和凭证配置。业务代码不出现单机/SaaS 分支。

不采用 Base64 随聊天消息上传：该方式会重复传输完整会话、扩大 `agent_messages` 并突破请求体限制。预签名直传作为以后的大文件优化，不在首版增加预签名 PUT、完成校验、CORS 和孤儿直传对象处理。

## 抽象边界

新增 `AgentAttachmentService`，作为路由、Agent 消息转换和附件工具的唯一业务入口：

```ts
interface AgentAttachmentService {
  upload(input): Promise<AgentAttachment>
  getMetadata(input): Promise<AgentAttachment>
  list(input): Promise<AgentAttachment[]>
  read(input): Promise<AttachmentContent>
  download(input): Promise<AttachmentDownload>
  delete(input): Promise<void>
  deleteForSession(input): Promise<void>
}
```

职责划分：

- 路由只解析 HTTP/multipart、调用 service、映射响应和错误。
- Service 校验工作区、用户和会话归属，执行大小、数量和容量限制，生成存储 key，维护元数据，处理模型读取、引用检查和对象清理。
- 元数据 Repository 只使用 Drizzle 可移植子集，所有调用全量 `await`，不新增裸 SQL 或 SQLite 专属终结符。
- `ObjectStorage` 只处理字节对象。Route、chat 和 tool 不直接 import local/S3 实现，不拼接文件路径或存储 key。
- 后续改为流式读取时，只改变 service 和存储适配层，不改变业务调用方。

下载结果统一为应用层内容响应，由路由转换成 HTTP：

```ts
type AttachmentDownload = {
  kind: 'content'
  data: Buffer
  mimeType: string
  filename: string
}
```

本地与 S3 后端都返回 `content`，附件字节一律经应用路由代理。当前 `ObjectStorage` 预签名 API 不能保证最终 S3 响应携带 `X-Content-Type-Options: nosniff`，在 302 上添加该头也不能保护重定向后的响应，因此附件不使用预签名重定向。`ObjectStorage` 的预签名能力保留给其他资产业务，附件安全边界不依赖具体存储后端。

## 数据模型

新增 `agent_attachments` 表及迁移：

```text
id           text primary key
workspaceId  text not null
userId       text not null default LOCAL_USER_ID
sessionId    text not null references agent_sessions(id) on delete cascade
storageKey   text not null unique
originalName text not null
mimeType     text not null
sizeBytes    integer not null
createdAt    integer not null
```

增加 `workspaceId + sessionId` 和 `sessionId + createdAt` 查询所需索引。所有新行都包含 `workspaceId` 与 `userId`，单机写固定本地用户，SaaS 使用认证身份。

新增 `agent_attachment_quota_reservations` 表，以 `sessionId` 为主键并级联随会话删除，保留 `workspaceId`、`userId` 和 `reservedBytes`。迁移按既有附件字节总数回填。上传通过单条带容量条件的 Drizzle upsert 原子预留字节，计数同时包含上传中与已提交附件；只有 `reservedBytes + incoming > maxSessionBytes` 才拒绝，恰好等于上限允许。对象或元数据写入失败会补偿删除对象并释放预留；单附件元数据删除后释放计数，会话删除由级联清理计数。该持久化原子决策不依赖进程内互斥锁，可跨服务实例执行。

存储 key 由服务端生成：

```text
agent-attachments/{workspaceId}/{sessionId}/{attachmentId}
```

原始文件名仅用于展示和 Content-Disposition，绝不参与文件路径。附件不复用 `assets`，不进入现有项目资产回收器。

不设置 `messageId`：消息编辑、截断和重试会改变消息分支，附件归属于会话，消息只保存附件引用。上传响应完成即表示对象和元数据均已就绪，首版不需要 uploading/ready 状态字段。

## 服务端 API

所有路由都要求现有 tenant 上下文，并验证 session 同时属于当前 `workspaceId + userId`：

```text
POST   /api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments
GET    /api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments
GET    /api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments/:attachmentId/content
DELETE /api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments/:attachmentId
```

### 上传

`POST` 每个请求接收一个 multipart `file`，成功返回 201：

```json
{
  "attachment": {
    "id": "attachment_...",
    "originalName": "example.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": 12345,
    "createdAt": 0,
    "downloadUrl": "https://host/api/workspaces/.../content"
  }
}
```

`downloadUrl` 由 API 根地址和当前请求 origin 形成；服务端解析引用时只使用其中的预期路由路径和 ID，不请求该 URL。

### 列表与下载

`GET attachments` 先按完整 `workspaceId + userId + sessionId` 验证会话存在，再返回当前会话附件；缺失或越权会话与其他操作一样返回标准 `SESSION_NOT_FOUND` 404。`GET content` 对本地和 S3 都由 service 读取内容并经应用路由代理，最终响应统一携带安全头。跨工作区、跨用户、跨会话访问统一返回 404，不泄露附件是否存在。

### 删除

`DELETE` 用于移除尚未发送的附件。Service 读取会话消息并解析文件引用；已被历史消息引用时返回 `409 ATTACHMENT_IN_USE`，避免破坏历史消息。删除未引用附件时先删元数据，再尽力删除对象。

## 配置与限制

新增配置：

```text
AGENT_ATTACHMENT_MAX_BYTES             默认 20 MiB
AGENT_ATTACHMENT_MAX_PER_MESSAGE       默认 10
AGENT_ATTACHMENT_MAX_SESSION_BYTES     默认 200 MiB
AGENT_ATTACHMENT_TEXT_INLINE_MAX_BYTES 默认 64 KiB
```

上传路由的 multipart 限制使用 `AGENT_ATTACHMENT_MAX_BYTES`，不能被全局较低默认值意外截断。上传时检查单文件大小和会话累计字节；chat 请求检查当前用户消息的附件数量。

错误沿用 `{ error: { code, message } }`：

- 文件过大：413 `FILE_TOO_LARGE`
- 会话容量不足：413 `ATTACHMENT_QUOTA_EXCEEDED`
- 单条消息附件过多：400 `ATTACHMENT_LIMIT_EXCEEDED`
- 附件不存在或不可见：404 `ATTACHMENT_NOT_FOUND`
- 元数据存在但对象缺失：404 `ATTACHMENT_CONTENT_MISSING`
- 已引用附件删除：409 `ATTACHMENT_IN_USE`
- 模型不支持所需原生格式：400 `ATTACHMENT_UNSUPPORTED`

## 前端上传与消息展示

在 `ChatPanel` 中实现：

1. 回形针触发多选文件输入。
2. 选择后先执行现有 `ensureSession()`，再上传文件；可用有限并发，但每个文件独立显示状态。
3. 输入框上方显示附件卡片，包含文件名、大小、上传中/失败状态和移除按钮。
4. 上传中禁止发送；失败附件必须重试或移除，不能静默按无附件发送。
5. 会话重新加载时，通过列表接口和消息引用恢复尚未发送的附件卡片。
6. 发送时组合文本与所有已完成附件；允许只有附件、没有文本。
7. 停止生成只停止模型流，不自动删除附件。

`MessageList` 增加文件卡片，显示文件名、格式和下载入口。编辑用户消息时保留非文本 parts，只替换文本，不再用单个 text part 覆盖全部内容。仅附件消息没有可用于标题的文本时，`deriveTitle` 回退到首个附件文件名。

## 消息引用与模型转换

前端使用 AI SDK `file` part 保存轻量引用：

```ts
{
  type: 'file',
  filename: attachment.originalName,
  mediaType: attachment.mimeType,
  url: attachment.downloadUrl
}
```

`agent_messages.partsJson` 只保存该引用，不保存文件 Base64。重试、编辑和历史重放都通过同一引用重新读取附件。

在 `convertToModelMessages()` 前增加服务端解析阶段：

1. 只接受匹配当前工作区、会话附件路由的 file URL；忽略 origin，不发起任何网络请求。
2. 通过 service 校验附件归属，以数据库中的 MIME 和文件名为准。
3. 将引用转换为文本、模型原生文件或附件描述，再执行现有 AI SDK 转换。
4. 外部 URL、其他会话 URL 或伪造 ID 返回 400/404，不能形成服务端请求伪造或跨会话读取。

### 文本与代码

UTF-8 文本、Markdown、JSON、CSV 和源代码在不超过 `AGENT_ATTACHMENT_TEXT_INLINE_MAX_BYTES` 时转为带文件名边界的文本内容。更大的文本只在消息中注入附件清单，通过工具分段读取：

```text
list_session_attachments()
read_attachment(attachmentId, offset, length)
```

`read_attachment` 的 `offset` 是解码后文本的零基字符偏移，`length` 有服务端上限；返回文本片段、总字符数和是否还有更多。仅注册为文本解析的格式可读，包含 NUL 或无法按 UTF-8 解码的内容按未知二进制处理。附件工具只读，不写数据库或对象存储。

### 图片与 PDF

扩展 `AgentLlmCapabilities`，声明模型原生支持的文件媒体类型。当前模型声明支持图片或 PDF 时，service 检查文件签名并读取对象，将 file part 替换为 Data URL 后交给 AI SDK；不把本地相对 URL 或需认证的应用 URL直接交给 provider。

模型声明不支持所需格式时返回 `ATTACHMENT_UNSUPPORTED`，不静默丢弃。首版 DeepSeek/MiniMax 不凭空声明视觉或 PDF 能力，Anthropic 按实际模型配置声明。

### 其他二进制

ZIP、Office、音频、视频、可执行文件和未知格式仍可上传、列表和下载。消息中只注入文件名、MIME、大小和附件 ID；没有已注册解析器时不返回伪造文本，也不将原始二进制发给模型。以后在 service 内增加格式解析器即可扩展，不改变上传、存储和消息协议。

## 一致性、生命周期与安全

- 上传先原子预留容量，再 `storage.put`、插入元数据；任一步失败时补偿删除对象并释放预留，补偿失败记录日志。
- 对象写入失败时不插入元数据，上传响应失败。
- 删除附件先删元数据，再释放容量并尽力删对象；对象删除失败只产生不可通过 API 访问的孤儿对象，不留下可下载但无内容的引用，API 仍按元数据已删除返回成功。
- 删除会话由 service 协调：先读取附件 key，再删除会话并让数据库级联删除消息、附件元数据和容量计数，最后尽力删除对象。现有会话删除路由改为经过该生命周期入口。
- 所有模型转换错误在 SSE hijack 前返回标准错误；流开始后的既有错误处理不变。
- 原生图片/PDF 输入校验文件签名，不只信任浏览器 MIME。文本解码失败按二进制处理。
- 最终下载响应统一使用 `Content-Disposition: attachment`、安全 ASCII fallback 和转义 apostrophe 的 RFC5987 `filename*`，并携带 `X-Content-Type-Options: nosniff`；SVG、HTML 等永不在应用源内联展示。若提供图片预览，只允许明确的安全位图 MIME 白名单。
- 不执行附件，不自动解压或运行其中内容。存储 key 不采用用户文件名，避免路径穿越。
- 首版对象清理失败记录 operation、storageKey、scope 和错误，不记录文件内容；定时孤儿对象回收和病毒扫描属于后续运维增强，不阻塞本功能。

## 测试与验收

### Service 与存储

- 本地后端完成上传、读取、列表、下载和删除，文件落在预期目录。
- 模拟可预签名 S3 后端验证附件仍代理由应用返回内容，最终响应携带 nosniff 与安全 Content-Disposition，无需真实云网络。
- 覆盖并发上传容量预留、恰好达到容量上限、失败释放、元数据写入失败补偿、对象缺失、对象删除失败和会话级清理。

### 路由与权限

- multipart 上传、列表、下载、删除及标准错误结构。
- 单文件、单消息和会话容量限制。
- 跨工作区、跨用户、跨会话读取和删除均为 404。
- 已引用附件返回 409，未引用附件可删除。

### Agent 转换与工具

- 小文本内联、大文本分段读取、非法 UTF-8 按二进制处理。
- 支持的图片/PDF 转 Data URL，不支持的模型返回明确错误。
- 任意二进制只注入元数据。
- 外部 URL 和伪造引用不会触发网络请求或越权读取。
- 会话数据库只保存轻量引用；重试和编辑后附件仍可解析。
- 附件只读工具执行 offset/length 边界和格式限制。

### Web 与端到端

- 多文件上传状态、失败重试/移除、上传中禁止发送、仅附件发送。
- 文件消息展示和下载、编辑保留附件、仅附件会话标题回退。
- 刷新恢复历史附件和未发送附件。
- 在真实本地存储下完成“上传 → 发送 → 刷新恢复会话 → 下载附件”。
- 运行相关 Vitest、server/web 类型检查和生产构建；S3 使用 mock 验证适配逻辑，不冒充真实对象存储验收。

## 非目标

首版不实现浏览器直传 S3、分片/断点续传、项目资产复用、跨会话共享、Office/音视频内容解析、病毒扫描或定时孤儿对象回收。
