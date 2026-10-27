# Agent Session Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现仅属于 Agent 会话的任意格式附件上传、下载、持久化、模型读取和前端交互，单机写本地目录，SaaS 写 S3 兼容对象存储。

**Architecture:** 浏览器统一 multipart 上传到 Fastify；`AgentAttachmentService` 是唯一业务入口，元数据走 Drizzle，字节走现有 `ObjectStorage`。聊天消息只保存 file URL 引用，服务端在模型转换前解析为文本、Data URL 或元数据描述；本地与 S3 附件下载都代理由应用返回内容，以确保最终响应安全头。

> 最终评审修订：附件容量由 `agent_attachment_quota_reservations` 的条件 upsert 原子预留（允许恰好达到上限），附件不再使用 S3 预签名重定向。下文相关历史步骤和代码示例以已确认设计文档及最终实现为准。

**Tech Stack:** TypeScript、Fastify 5、`@fastify/multipart`、Drizzle ORM/SQLite、AI SDK 7、AWS SDK S3、React 19、Vitest、Playwright；不新增运行时依赖。

## Global Constraints

- 设计依据：`docs/superpowers/specs/2026-10-27-agent-attachments-design.md`；附件仅属于会话，不复用项目 `assets`。
- 统一经服务端上传；首版单文件默认 20 MiB、单条消息 10 个、单会话 200 MiB，小文本内联阈值 64 KiB，均可 env 配置。
- 所有新表包含 `workspaceId` 和 `userId`；DB 只用 Drizzle 可移植子集并全量 `await`，禁止新增裸 SQL、`.run()`、`.get()`、`.all()`。
- Route、chat、tool 不直接 import local/S3，不拼接存储路径；所有附件字节和元数据操作经过 `AgentAttachmentService`。
- 任意文件可上传和下载，但未知二进制不伪装成模型可理解文本；不执行附件，不请求消息中的外部 URL。
- UI 沿用现有组件与 Tailwind v4，不为附件功能引入新组件库或文件解析依赖。
- 每个任务完成指定测试后单独提交；不得把工作区已有 unrelated 修改纳入提交。

---

### Task 1: 附件表、迁移与安全预签名下载

**Files:**
- Modify: `apps/server/src/db/schema.ts:176-206`
- Create: `apps/server/drizzle/0024_agent_attachments.sql`
- Create: `apps/server/drizzle/meta/0024_snapshot.json`
- Modify: `apps/server/drizzle/meta/_journal.json`
- Modify: `apps/server/src/storage/types.ts:8-20`
- Modify: `apps/server/src/storage/s3.ts:50-54`
- Test: `apps/server/test/agent-attachments-schema.test.ts`
- Test: `apps/server/test/storage-s3.test.ts`

**Interfaces:**
- Consumes: 现有 `agentSessions`、`createDb`、`ObjectStorage`、`GetObjectCommand`。
- Produces: `agentAttachments` Drizzle 表；`presignedGetUrl(key, expiresInSeconds, options?: { contentType?: string; contentDisposition?: string })`。

- [ ] **Step 1: 写迁移和 S3 响应头的失败测试**

新建 `agent-attachments-schema.test.ts`：

```ts
import { eq } from 'drizzle-orm'
import { expect, test } from 'vitest'
import { createDb } from '../src/db/index.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { agentAttachments } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname

test('agent attachment defaults user and cascades with its session', async () => {
  const db = createDb(':memory:', migrationsFolder)
  const sessions = new AgentSessionsStore(db)
  const session = await sessions.create('w1', LOCAL_USER_ID)
  await db.insert(agentAttachments).values({
    id: 'attachment_1', workspaceId: 'w1', sessionId: session.id,
    storageKey: 'agent-attachments/w1/s1/attachment_1', originalName: 'a.txt',
    mimeType: 'text/plain', sizeBytes: 1, createdAt: 1,
  })
  const inserted = await db.select().from(agentAttachments)
  expect(inserted[0]).toMatchObject({ userId: LOCAL_USER_ID, sizeBytes: 1 })
  await sessions.remove('w1', LOCAL_USER_ID, session.id)
  expect(await db.select().from(agentAttachments).where(eq(agentAttachments.id, 'attachment_1'))).toEqual([])
})
```

在 `storage-s3.test.ts` 增加：

```ts
test('presignedGetUrl includes safe download response overrides', async () => {
  const storage = createS3ObjectStorage({ bucket: 'b', client: new S3Client(CLIENT_CONFIG) })
  const url = await storage.presignedGetUrl('private/key', 60, {
    contentType: 'text/plain',
    contentDisposition: "attachment; filename*=UTF-8''a.txt",
  })
  const parsed = new URL(url!)
  expect(parsed.searchParams.get('response-content-type')).toBe('text/plain')
  expect(parsed.searchParams.get('response-content-disposition')).toContain('attachment')
})
```

- [ ] **Step 2: 运行测试并确认因缺少表和参数而失败**

Run: `npx vitest run apps/server/test/agent-attachments-schema.test.ts apps/server/test/storage-s3.test.ts`
Expected: FAIL，无法导入 `agentAttachments`，且 S3 新用例的响应覆盖参数尚未生成。

- [ ] **Step 3: 实现 schema、生成迁移并扩展预签名参数**

在 `agentMessages` 后定义：

```ts
export const agentAttachments = sqliteTable(
  'agent_attachments',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspaceId').notNull(),
    userId: text('userId').notNull().default(LOCAL_USER_ID),
    sessionId: text('sessionId').notNull().references(() => agentSessions.id, { onDelete: 'cascade' }),
    storageKey: text('storageKey').notNull().unique(),
    originalName: text('originalName').notNull(),
    mimeType: text('mimeType').notNull(),
    sizeBytes: integer('sizeBytes').notNull(),
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [
    index('agent_attachments_ws_session_idx').on(t.workspaceId, t.sessionId),
    index('agent_attachments_session_created_idx').on(t.sessionId, t.createdAt),
  ],
)
```

Run: `pnpm --filter @dreamloom/server db:generate --name=agent_attachments`
Expected: 生成 `0024_agent_attachments.sql` 和 `0024_snapshot.json`，journal 追加 idx 24。

在 storage types 中增加：

```ts
export type PresignedDownloadOptions = {
  contentType?: string
  contentDisposition?: string
}
```

将接口签名改为 `presignedGetUrl(key, expiresInSeconds, options?: PresignedDownloadOptions)`，S3 创建命令时传入：

```ts
new GetObjectCommand({
  Bucket: bucket,
  Key: keyOf(key),
  ...(options?.contentType ? { ResponseContentType: options.contentType } : {}),
  ...(options?.contentDisposition ? { ResponseContentDisposition: options.contentDisposition } : {}),
})
```

local 实现继续返回 null，资产旧调用不变。

- [ ] **Step 4: 运行迁移与存储测试**

Run: `npx vitest run apps/server/test/agent-attachments-schema.test.ts apps/server/test/storage-s3.test.ts apps/server/test/storage-local.test.ts apps/server/test/storage-factory.test.ts`
Expected: 全部 PASS。

- [ ] **Step 5: 提交存储基础**

```bash
git add apps/server/src/db/schema.ts apps/server/drizzle/0024_agent_attachments.sql apps/server/drizzle/meta/0024_snapshot.json apps/server/drizzle/meta/_journal.json apps/server/src/storage/types.ts apps/server/src/storage/s3.ts apps/server/test/agent-attachments-schema.test.ts apps/server/test/storage-s3.test.ts
git commit -m "feat(server): add agent attachment storage foundation"
```

---

### Task 2: `AgentAttachmentService` 与元数据 Repository

**Files:**
- Create: `apps/server/src/agent/attachments/types.ts`
- Create: `apps/server/src/agent/attachments/references.ts`
- Create: `apps/server/src/agent/attachments/repository.ts`
- Create: `apps/server/src/agent/attachments/config.ts`
- Create: `apps/server/src/agent/attachments/service.ts`
- Modify: `apps/server/src/agent/sessions.ts:33-38`
- Test: `apps/server/test/agent-attachments-service.test.ts`
- Test: `apps/server/test/agent-sessions.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `agentAttachments` 和 `ObjectStorage`。
- Produces:

```ts
type AttachmentScope = { workspaceId: string; userId: string; sessionId: string }
type AgentAttachmentLimits = { maxBytes: number; maxPerMessage: number; maxSessionBytes: number; textInlineMaxBytes: number }
class AgentAttachmentService {
  readonly limits: AgentAttachmentLimits
  upload(scope, input: { originalName: string; mimeType: string; data: Buffer }): Promise<AgentAttachment>
  list(scope): Promise<AgentAttachment[]>
  getMetadata(scope, id: string): Promise<AgentAttachment>
  read(scope, id: string): Promise<{ attachment: AgentAttachment; data: Buffer }>
  download(scope, id: string): Promise<AttachmentDownload>
  delete(scope, id: string): Promise<void>
  deleteForSession(scope): Promise<void>
}
agentAttachmentLimitsFromEnv(env): AgentAttachmentLimits
```

- [ ] **Step 1: 写 service 上传、隔离、引用删除和标题失败测试**

`agent-attachments-service.test.ts` 使用真实 local storage 和内存 DB：

```ts
const limits = { maxBytes: 1024, maxPerMessage: 2, maxSessionBytes: 2048, textInlineMaxBytes: 64 }

test('upload persists bytes and metadata without exposing a caller-selected path', async () => {
  const { db, storage, session } = await fixture()
  const service = new AgentAttachmentService({ db, storage, presignTtlSeconds: 60, limits })
  const scope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  const row = await service.upload(scope, { originalName: '../note.txt', mimeType: 'text/plain', data: Buffer.from('hello') })
  expect(row.storageKey).toBe(`agent-attachments/w1/${session.id}/${row.id}`)
  expect(await storage.get(row.storageKey)).toEqual(Buffer.from('hello'))
  expect((await service.read(scope, row.id)).data.toString()).toBe('hello')
  await expect(service.getMetadata({ ...scope, sessionId: 'other' }, row.id)).rejects.toMatchObject({ code: 'ATTACHMENT_NOT_FOUND' })
})

test('delete refuses a persisted message reference and deletes an unreferenced upload', async () => {
  const { db, storage, session, sessions } = await fixture()
  const service = new AgentAttachmentService({ db, storage, presignTtlSeconds: 60, limits })
  const scope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  const row = await service.upload(scope, { originalName: 'note.txt', mimeType: 'text/plain', data: Buffer.from('hello') })
  const url = `https://evil.invalid/api/workspaces/w1/agent/sessions/${session.id}/attachments/${row.id}/content`
  await sessions.putMessages('w1', LOCAL_USER_ID, session.id, [{ id: 'm1', role: 'user', parts: [{ type: 'file', url, mediaType: 'text/plain', filename: 'note.txt' }] }])
  await expect(service.delete(scope, row.id)).rejects.toMatchObject({ code: 'ATTACHMENT_IN_USE' })
  await sessions.putMessages('w1', LOCAL_USER_ID, session.id, [])
  await service.delete(scope, row.id)
  expect(await storage.get(row.storageKey)).toBeNull()
})

test('quota, insert compensation and session cleanup preserve lifecycle invariants', async () => {
  const { db, storage, session, sessions } = await fixture()
  const service = new AgentAttachmentService({ db, storage, presignTtlSeconds: 60, limits })
  const scope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  await expect(service.upload(scope, { originalName: 'big.txt', mimeType: 'text/plain', data: Buffer.alloc(1025) })).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' })
  await service.upload(scope, { originalName: 'a.txt', mimeType: 'text/plain', data: Buffer.alloc(1024) })
  await expect(service.upload(scope, { originalName: 'b.txt', mimeType: 'text/plain', data: Buffer.alloc(1025 - 1) })).rejects.toMatchObject({ code: 'ATTACHMENT_QUOTA_EXCEEDED' })

  const lifecycle = await fixture()
  const lifecycleService = new AgentAttachmentService({ db: lifecycle.db, storage: lifecycle.storage, presignTtlSeconds: 60, limits })
  const lifecycleScope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: lifecycle.session.id }
  const put = vi.spyOn(lifecycle.storage, 'put')
  vi.spyOn(lifecycleService['repo'], 'insert').mockRejectedValueOnce(new Error('db failed'))
  await expect(lifecycleService.upload(lifecycleScope, { originalName: 'c.txt', mimeType: 'text/plain', data: Buffer.from('x') })).rejects.toThrow('db failed')
  expect(await lifecycle.storage.get(put.mock.calls.at(-1)![0])).toBeNull()

  const row = await lifecycleService.upload(lifecycleScope, { originalName: 'd.txt', mimeType: 'text/plain', data: Buffer.from('x') })
  await lifecycleService.deleteForSession(lifecycleScope)
  expect(await lifecycle.storage.get(row.storageKey)).toBeNull()
  expect(await lifecycle.sessions.getMessages('w1', LOCAL_USER_ID, lifecycle.session.id)).toBeNull()
})
```

在 `agent-sessions.test.ts` 增加仅文件消息的标题断言：

```ts
test('file-only first message titles the session from its filename', async () => {
  const { store } = makeStore()
  const s = await store.create(WS, USER)
  await store.putMessages(WS, USER, s.id, [{ id: 'm1', role: 'user', parts: [{ type: 'file', url: 'https://x/file', mediaType: 'text/plain', filename: '大纲.txt' }] }])
  expect((await store.list(WS, USER))[0]?.title).toBe('大纲.txt')
})
```

- [ ] **Step 2: 运行失败测试**

Run: `npx vitest run apps/server/test/agent-attachments-service.test.ts apps/server/test/agent-sessions.test.ts`
Expected: FAIL，service 模块不存在，文件标题为空。

- [ ] **Step 3: 实现类型、引用解析、配置和 service**

`types.ts` 定义上述 scope、limits、DTO 和错误：

```ts
export class AgentAttachmentError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message) }
}
export type AgentAttachment = typeof agentAttachments.$inferSelect
export type AttachmentDownload =
  | { kind: 'content'; data: Buffer; mimeType: string; filename: string }
  | { kind: 'redirect'; url: string; filename: string }
```

`references.ts` 只比较 URL pathname，忽略 origin：

```ts
export function attachmentPath(scope: Pick<AttachmentScope, 'workspaceId' | 'sessionId'>, id: string) {
  return `/api/workspaces/${encodeURIComponent(scope.workspaceId)}/agent/sessions/${encodeURIComponent(scope.sessionId)}/attachments/${encodeURIComponent(id)}/content`
}
export function attachmentIdFromUrl(url: string, scope: AttachmentScope) {
  const pathname = new URL(url, 'http://attachment.invalid').pathname
  const prefix = `/api/workspaces/${encodeURIComponent(scope.workspaceId)}/agent/sessions/${encodeURIComponent(scope.sessionId)}/attachments/`
  if (!pathname.startsWith(prefix) || !pathname.endsWith('/content')) return null
  const encodedId = pathname.slice(prefix.length, -'/content'.length)
  if (!encodedId || encodedId.includes('/')) return null
  return decodeURIComponent(encodedId)
}
```

另导出 `messageReferencesAttachment(messages, id, scope)`，只检查 `part.type === 'file'` 且解析 ID 相等；URL 解析或 decodeURIComponent 失败由调用方映射为 400 `INVALID_ATTACHMENT_URL`。

`config.ts` 使用有限正整数解析器，非法或缺失值回退默认：

```ts
export const DEFAULT_AGENT_ATTACHMENT_LIMITS = {
  maxBytes: 20 * 1024 * 1024,
  maxPerMessage: 10,
  maxSessionBytes: 200 * 1024 * 1024,
  textInlineMaxBytes: 64 * 1024,
}
```

`repository.ts` 实现 scoped session 查询、附件 CRUD、按 session 汇总 `sizeBytes` 和读取消息引用；禁止 JSON SQL，引用检查在 JS 中完成。

`service.ts` 核心顺序：

```ts
async upload(scope, input) {
  await this.repo.assertSession(scope)
  if (input.data.byteLength > this.limits.maxBytes) throw new AgentAttachmentError(413, 'FILE_TOO_LARGE', 'attachment exceeds the file size limit')
  await this.repo.assertSessionCapacity(scope, input.data.byteLength, this.limits.maxSessionBytes)
  const id = createId('attachment')
  const storageKey = `agent-attachments/${scope.workspaceId}/${scope.sessionId}/${id}`
  await this.storage.put(storageKey, input.data, input.mimeType)
  try {
    return await this.repo.insert({ id, ...scope, storageKey, originalName: safeFilename(input.originalName), mimeType: input.mimeType, sizeBytes: input.data.byteLength, createdAt: Date.now() })
  } catch (error) {
    await this.storage.delete(storageKey).catch(() => undefined)
    throw error
  }
}
```

`safeFilename` 去除控制字符、路径分隔符，空名回退 `attachment`，最长 255 字符。`download` 使用 `attachment; filename="attachment"; filename*=UTF-8''${encodeURIComponent(name)}` 和 `nosniff` 所需的原始 MIME；S3 传 Task 1 的覆盖参数，本地返回 Buffer。`read` 对对象缺失抛 404 `ATTACHMENT_CONTENT_MISSING`。`deleteForSession` 先列 key，删除 scoped session 触发 cascade，再逐个 best-effort 删除对象；无 session 时保持幂等。

`deriveTitle` 在无文本时取首个 user message 的首个 file part filename：

```ts
const file = firstUser?.parts.find((p) => p.type === 'file')
return file && file.type === 'file' ? (file.filename ?? '附件').slice(0, TITLE_MAX) : ''
```

- [ ] **Step 4: 运行 service、会话和存储回归**

Run: `npx vitest run apps/server/test/agent-attachments-service.test.ts apps/server/test/agent-sessions.test.ts apps/server/test/agent-attachments-schema.test.ts`
Expected: 全部 PASS，包含 quota、DB 插入失败补偿和 session cascade 对象清理。

- [ ] **Step 5: 提交附件领域服务**

```bash
git add apps/server/src/agent/attachments apps/server/src/agent/sessions.ts apps/server/test/agent-attachments-service.test.ts apps/server/test/agent-sessions.test.ts
git commit -m "feat(server): add agent attachment service"
```

---

### Task 3: 附件 HTTP 路由与服务装配

**Files:**
- Create: `apps/server/src/routes/agentAttachments.ts`
- Modify: `apps/server/src/routes/agent.ts:45-50`
- Modify: `apps/server/src/server.ts:27-99`
- Modify: `apps/server/src/index.ts:22-29`
- Test: `apps/server/test/agent-attachment-routes.test.ts`

**Interfaces:**
- Consumes: Task 2 service、`agentAttachmentLimitsFromEnv`、`attachmentPath`。
- Produces: `app.agentAttachments: AgentAttachmentService` 和四个 session attachment HTTP endpoints。

- [ ] **Step 1: 写真实 multipart 路由失败测试**

复用 `asset-routes.test.ts` 的 multipart helper，建立 app 和 session 后测试：

```ts
test('uploads, lists, downloads and deletes a session attachment', async () => {
  const uploaded = await app.inject({ method: 'POST', url: attachmentBase(session.id), headers: { 'content-type': contentType }, payload: multipartBody('note.txt', 'text/plain', Buffer.from('hello')) })
  expect(uploaded.statusCode).toBe(201)
  const { attachment } = uploaded.json()
  expect(attachment).toMatchObject({ originalName: 'note.txt', mimeType: 'text/plain', sizeBytes: 5 })
  expect(new URL(attachment.downloadUrl).pathname).toBe(`${attachmentBase(session.id)}/${attachment.id}/content`)

  const list = await app.inject({ method: 'GET', url: attachmentBase(session.id) })
  expect(list.json().attachments).toHaveLength(1)
  const downloaded = await app.inject({ method: 'GET', url: new URL(attachment.downloadUrl).pathname })
  expect(downloaded.statusCode).toBe(200)
  expect(downloaded.headers['x-content-type-options']).toBe('nosniff')
  expect(downloaded.headers['content-disposition']).toContain('attachment')
  expect(downloaded.rawPayload.toString()).toBe('hello')
  expect((await app.inject({ method: 'DELETE', url: `${attachmentBase(session.id)}/${attachment.id}` })).statusCode).toBe(204)
})

test('session deletion also removes attachment bytes', async () => {
  const { session, attachment } = await uploadFixture('delete.txt')
  expect((await app.inject({ method: 'DELETE', url: `/api/workspaces/${WS}/agent/sessions/${session.id}` })).statusCode).toBe(204)
  expect(await storage.get(`agent-attachments/${WS}/${session.id}/${attachment.id}`)).toBeNull()
})

test('isolates sessions and enforces file and session byte limits', async () => {
  const { session, attachment } = await uploadFixture('private.txt')
  const other = await createSession()
  const foreignUrl = `${attachmentBase(other.id)}/${attachment.id}/content`
  expect((await app.inject({ method: 'GET', url: foreignUrl })).statusCode).toBe(404)
  expect((await app.inject({ method: 'DELETE', url: `${attachmentBase(other.id)}/${attachment.id}` })).statusCode).toBe(404)

  const limitedDir = mkdtempSync(join(tmpdir(), 'agent-attachment-limits-'))
  const limited = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(limitedDir), agentAttachmentLimits: { maxBytes: 4, maxPerMessage: 2, maxSessionBytes: 6, textInlineMaxBytes: 4 } })
  await registerTestWorkspaces(limited, [WS])
  try {
    const limitedSession = await createSession(limited)
    const oversize = multipartBody('big.txt', 'text/plain', Buffer.alloc(5))
    expect((await limited.inject({ method: 'POST', url: attachmentBase(limitedSession.id), headers: { 'content-type': oversize.contentType }, payload: oversize.body })).statusCode).toBe(413)
    const small = multipartBody('small.txt', 'text/plain', Buffer.alloc(4))
    expect((await limited.inject({ method: 'POST', url: attachmentBase(limitedSession.id), headers: { 'content-type': small.contentType }, payload: small.body })).statusCode).toBe(201)
    const quota = await limited.inject({ method: 'POST', url: attachmentBase(limitedSession.id), headers: { 'content-type': small.contentType }, payload: small.body })
    expect(quota.statusCode).toBe(413)
    expect(quota.json().error.code).toBe('ATTACHMENT_QUOTA_EXCEEDED')
  } finally {
    await limited.close()
    rmSync(limitedDir, { recursive: true, force: true })
  }
})
```

- [ ] **Step 2: 运行路由测试并确认 404**

Run: `npx vitest run apps/server/test/agent-attachment-routes.test.ts`
Expected: FAIL，POST/GET attachment routes 均为 404，`app.agentAttachments` 不存在。

- [ ] **Step 3: 实现路由和 Fastify 装饰器**

路由只处理 HTTP：

```ts
export function agentAttachmentRoutes(app: FastifyInstance) {
  app.post('/api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as { sessionId: string }
    const file = await request.file({ limits: { fileSize: app.agentAttachments.limits.maxBytes } })
    if (!file) return reply.code(400).send({ error: { code: 'MISSING_FILE', message: 'multipart request must contain a file' } })
    try {
      const data = await file.toBuffer()
      const attachment = await app.agentAttachments.upload({ ...tenant, sessionId }, { originalName: file.filename, mimeType: file.mimetype, data })
      return reply.code(201).send({ attachment: toDto(attachment, request) })
    } catch (error) { return attachmentError(reply, error) }
  })
}
```

`toDto` 不暴露 `storageKey`，使用 `new URL(attachmentPath(scope, id), `${request.protocol}://${request.headers.host}`)` 生成绝对 URL。GET content 对 `content` 设置 MIME、attachment Content-Disposition、nosniff 后发送，对 `redirect` 使用 302。所有 service `AgentAttachmentError` 映射其 status/code，413 multipart 映射 `FILE_TOO_LARGE`，未知错误继续抛出。

在 server 中：

```ts
app.decorate('agentAttachments', new AgentAttachmentService({
  db,
  storage: opts.assetStorage,
  presignTtlSeconds: opts.presignTtlSeconds ?? DEFAULT_PRESIGN_TTL_SECONDS,
  limits: opts.agentAttachmentLimits ?? DEFAULT_AGENT_ATTACHMENT_LIMITS,
}))
await app.register(agentAttachmentRoutes)
await app.register(agentRoutes)
```

`BuildServerOptions` 增加可选 limits，Fastify declaration 增加 service。生产入口从 `agentAttachmentLimitsFromEnv(process.env)` 传入。将 `agent.ts` 的 session DELETE 改为 `await app.agentAttachments.deleteForSession({ ...requireTenant(request), sessionId })`，保持 204。

- [ ] **Step 4: 运行附件路由和既有 Agent 路由回归**

Run: `npx vitest run apps/server/test/agent-attachment-routes.test.ts apps/server/test/agent-routes.test.ts apps/server/test/tenancy.test.ts`
Expected: 全部 PASS。

- [ ] **Step 5: 提交 HTTP 能力**

```bash
git add apps/server/src/routes/agentAttachments.ts apps/server/src/routes/agent.ts apps/server/src/server.ts apps/server/src/index.ts apps/server/test/agent-attachment-routes.test.ts
git commit -m "feat(server): expose agent attachment routes"
```

---

### Task 4: 消息引用解析与模型能力转换

**Files:**
- Create: `apps/server/src/agent/attachments/content.ts`
- Create: `apps/server/src/agent/attachments/message-conversion.ts`
- Modify: `apps/server/src/agent/llm/types.ts:3-7`
- Modify: `apps/server/src/agent/llm/anthropic.ts:17-22`
- Modify: `apps/server/src/routes/agent.ts:82-121`
- Test: `apps/server/test/agent-attachment-messages.test.ts`
- Test: `apps/server/test/agent-routes.test.ts`

**Interfaces:**
- Consumes: Task 2 service、Task 3 scope、AI SDK `UIMessage`。
- Produces:

```ts
resolveAgentAttachmentMessages(messages, {
  service, scope, maxPerMessage, nativeFileMediaTypes
}): Promise<UIMessage[]>
AgentLlmCapabilities.nativeFileMediaTypes?: string[]
```

- [ ] **Step 1: 写文本、原生文件、二进制和伪造 URL 失败测试**

直接构造 service 和上传附件，验证转换结果：

```ts
test('resolves small text without putting bytes into the persisted reference', async () => {
  const { service, scope, row, messages } = await uploadedFixture('note.txt', 'text/plain', Buffer.from('你好'))
  const resolved = await resolveAgentAttachmentMessages(messages, { service, scope, maxPerMessage: 10, nativeFileMediaTypes: [] })
  expect(resolved[0]?.parts).toContainEqual({ type: 'text', text: expect.stringContaining('你好') })
  expect(messages[0]?.parts[0]).toMatchObject({ type: 'file', url: expect.not.stringContaining('base64') })
})

test('uses a data URL only for declared native types and rejects external URLs', async () => {
  const native = await uploadedFixture('pixel.png', 'image/png', TINY_PNG)
  const resolved = await resolveAgentAttachmentMessages(native.messages, { service: native.service, scope: native.scope, maxPerMessage: 10, nativeFileMediaTypes: ['image/png'] })
  expect(resolved[0]?.parts[0]).toMatchObject({ type: 'file', url: expect.stringMatching(/^data:image\/png;base64,/) })
  const external = [{ id: 'm', role: 'user' as const, parts: [{ type: 'file' as const, url: 'https://example.com/a.png', mediaType: 'image/png' }] }]
  await expect(resolveAgentAttachmentMessages(external, { service: native.service, scope: native.scope, maxPerMessage: 10, nativeFileMediaTypes: ['image/png'] })).rejects.toMatchObject({ code: 'INVALID_ATTACHMENT_URL' })
})

test('describes large text and unknown binary without inlining their bytes', async () => {
  const large = await uploadedFixture('large.txt', 'text/plain', Buffer.alloc(65, 97))
  const largeResult = await resolveAgentAttachmentMessages(large.messages, { service: large.service, scope: large.scope, maxPerMessage: 10, nativeFileMediaTypes: [] })
  expect(largeResult[0]?.parts[0]).toMatchObject({ type: 'text', text: expect.stringContaining(large.row.id) })
  expect(largeResult[0]?.parts[0]).not.toMatchObject({ type: 'file' })
  const zip = await uploadedFixture('archive.zip', 'application/zip', Buffer.from([0x50, 0x4b, 3, 4]))
  const zipResult = await resolveAgentAttachmentMessages(zip.messages, { service: zip.service, scope: zip.scope, maxPerMessage: 10, nativeFileMediaTypes: [] })
  expect(zipResult[0]?.parts[0]).toMatchObject({ type: 'text', text: expect.stringContaining('application/zip') })
})

test('rejects unsupported native media, invalid signatures and excess file parts', async () => {
  const valid = await uploadedFixture('pixel.png', 'image/png', TINY_PNG)
  await expect(resolveAgentAttachmentMessages(valid.messages, { service: valid.service, scope: valid.scope, maxPerMessage: 10, nativeFileMediaTypes: [] })).rejects.toMatchObject({ code: 'ATTACHMENT_UNSUPPORTED' })
  const invalid = await uploadedFixture('fake.png', 'image/png', Buffer.from('not png'))
  await expect(resolveAgentAttachmentMessages(invalid.messages, { service: invalid.service, scope: invalid.scope, maxPerMessage: 10, nativeFileMediaTypes: ['image/png'] })).rejects.toMatchObject({ code: 'ATTACHMENT_INVALID_CONTENT' })
  const file = valid.messages[0]!.parts[0]!
  await expect(resolveAgentAttachmentMessages([{ ...valid.messages[0]!, parts: [file, file] }], { service: valid.service, scope: valid.scope, maxPerMessage: 1, nativeFileMediaTypes: ['image/png'] })).rejects.toMatchObject({ code: 'ATTACHMENT_LIMIT_EXCEEDED' })
})
```

- [ ] **Step 2: 运行转换测试并确认模块缺失**

Run: `npx vitest run apps/server/test/agent-attachment-messages.test.ts`
Expected: FAIL，`message-conversion.ts` 不存在。

- [ ] **Step 3: 实现格式识别、转换和 chat 接入**

`content.ts`：

```ts
export function decodeUtf8Attachment(attachment: AgentAttachment, data: Buffer): string | null {
  const textMime = attachment.mimeType.startsWith('text/') || /json|xml|javascript|csv|yaml|x-yaml/.test(attachment.mimeType)
  const textExtension = /\.(txt|md|json|csv|ya?ml|xml|tsx?|jsx?|css|html|py|java|go|rs|sql)$/i.test(attachment.originalName)
  if ((!textMime && !textExtension) || data.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return null
  }
}
export function supportsNativeFile(mimeType: string, supported: string[]) {
  return supported.includes(mimeType)
}
```

TextDecoder 抛错时返回 null。图片用现有 `image-size` 验证可解码，PDF 要求字节以 `%PDF-` 开头。`message-conversion.ts` 深拷贝 user messages，逐 file part 通过 `attachmentIdFromUrl` 和 service 解析：

- 小文本替换为 `{ type: 'text', text: `\n[附件: ${name}]\n${text}\n[/附件]\n` }`。
- 大文本和未知二进制替换为包含 id/name/MIME/size 的 text part。
- 已声明原生图片/PDF 读取 Buffer 后替换 URL 为 `data:${mime};base64,${data.toString('base64')}`。
- 图片/PDF 未声明能力则抛 400 `ATTACHMENT_UNSUPPORTED`。

在 capabilities 增加可选 `nativeFileMediaTypes?: string[]`；Anthropic 声明 `['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']`，其他 provider 不声明。

chat 中先验证 session 属于 tenant，再执行：

```ts
const resolved = await resolveAgentAttachmentMessages(body.messages, {
  service: app.agentAttachments,
  scope: { workspaceId: tenant.workspaceId, userId: tenant.userId, sessionId: body.sessionId },
  maxPerMessage: app.agentAttachments.limits.maxPerMessage,
  nativeFileMediaTypes: provider.capabilities.nativeFileMediaTypes ?? [],
})
messages = await convertToModelMessages(resolved)
```

session 不可见返回 404 `SESSION_NOT_FOUND`；转换错误在 `reply.hijack()` 前映射标准错误。

- [ ] **Step 4: 运行转换和 Agent 回归**

Run: `npx vitest run apps/server/test/agent-attachment-messages.test.ts apps/server/test/agent-routes.test.ts apps/server/test/agent-attachment-routes.test.ts`
Expected: 全部 PASS，既有纯文本 chat SSE 不变。

- [ ] **Step 5: 提交模型读取链路**

```bash
git add apps/server/src/agent/attachments/content.ts apps/server/src/agent/attachments/message-conversion.ts apps/server/src/agent/llm apps/server/src/routes/agent.ts apps/server/test/agent-attachment-messages.test.ts apps/server/test/agent-routes.test.ts
git commit -m "feat(agent): resolve session attachments for models"
```

---

### Task 5: 会话附件只读工具

**Files:**
- Create: `apps/server/src/agent/tools/attachments.ts`
- Modify: `apps/server/src/agent/tools/registry.ts:15-42`
- Modify: `apps/server/src/routes/agent.ts:107-115`
- Test: `apps/server/test/agent-tools-attachments.test.ts`

**Interfaces:**
- Consumes: Task 2 service、Task 4 `decodeUtf8Attachment`。
- Produces: `attachmentTools({ service, scope })`，工具 `list_session_attachments` 和 `read_attachment`；`AgentToolContext.attachmentContext?`。

- [ ] **Step 1: 写工具失败测试**

```ts
const toolOptions = { toolCallId: 't', messages: [], context: {} }

test('lists metadata and reads Unicode text by code-point range', async () => {
  const { service, scope, row } = await uploadedFixture('note.txt', 'text/plain', Buffer.from('甲🙂乙'))
  const tools = attachmentTools({ service, scope })
  const listed = await tools.list_session_attachments.execute!({}, toolOptions)
  expect(listed.attachments[0]).toMatchObject({ originalName: 'note.txt', sizeBytes: 10 })
  const result = await tools.read_attachment.execute!({ attachmentId: row.id, offset: 1, length: 1 }, toolOptions)
  expect(result).toMatchObject({ content: '🙂', totalChars: 3, hasMore: true })
})

test('binary attachment returns an explicit unsupported result', async () => {
  const { service, scope, row } = await uploadedFixture('archive.zip', 'application/zip', Buffer.from([0x50, 0x4b, 0, 0]))
  const tools = attachmentTools({ service, scope })
  await expect(tools.read_attachment.execute!({ attachmentId: row.id, offset: 0, length: 20 }, toolOptions)).resolves.toMatchObject({ code: 'ATTACHMENT_TEXT_UNSUPPORTED' })
})
```

- [ ] **Step 2: 运行工具测试并确认失败**

Run: `npx vitest run apps/server/test/agent-tools-attachments.test.ts`
Expected: FAIL，`attachmentTools` 不存在。

- [ ] **Step 3: 实现工具并接入 registry**

```ts
export function attachmentTools(ctx: { service: AgentAttachmentService; scope: AttachmentScope }): Record<string, Tool> {
  return {
    list_session_attachments: tool({
      description: '列出当前 Agent 会话的附件元数据',
      inputSchema: z.object({}),
      execute: async () => ({ attachments: (await ctx.service.list(ctx.scope)).map(toToolDto) }),
    }),
    read_attachment: tool({
      description: '按解码后 Unicode 字符范围读取当前会话的文本附件；二进制附件不可读取',
      inputSchema: z.object({ attachmentId: z.string(), offset: z.number().int().min(0).default(0), length: z.number().int().min(1).max(32000).default(12000) }),
      execute: async ({ attachmentId, offset, length }) => {
        const { attachment, data } = await ctx.service.read(ctx.scope, attachmentId)
        const decoded = decodeUtf8Attachment(attachment, data)
        if (decoded === null) return { code: 'ATTACHMENT_TEXT_UNSUPPORTED', attachmentId }
        const chars = Array.from(decoded)
        return { attachmentId, content: chars.slice(offset, offset + length).join(''), totalChars: chars.length, hasMore: offset + length < chars.length }
      },
    }),
  }
}
```

`toToolDto` 返回 id、originalName、mimeType、sizeBytes、createdAt，不返回 storageKey。registry 增加可选 `attachmentContext` 并条件展开；生产 chat 必传当前 session 的 service/scope，既有工具测试无需构造附件。

- [ ] **Step 4: 运行工具与 Agent 回归**

Run: `npx vitest run apps/server/test/agent-tools-attachments.test.ts apps/server/test/agent-routes.test.ts apps/server/test/agent-tools-script.test.ts`
Expected: 全部 PASS。

- [ ] **Step 5: 提交只读工具**

```bash
git add apps/server/src/agent/tools/attachments.ts apps/server/src/agent/tools/registry.ts apps/server/src/routes/agent.ts apps/server/test/agent-tools-attachments.test.ts
git commit -m "feat(agent): add session attachment read tools"
```

---

### Task 6: Web 附件 API 与附件卡片组件

**Files:**
- Create: `apps/web/src/agent/attachment-api.ts`
- Create: `apps/web/src/agent/AttachmentChips.tsx`
- Test: `apps/web/src/agent/attachment-api.test.ts`
- Test: `apps/web/src/agent/AttachmentChips.test.tsx`

**Interfaces:**
- Consumes: Task 3 HTTP API、现有 `AgentClientConfig`。
- Produces:

```ts
type AgentAttachmentDto = { id: string; originalName: string; mimeType: string; sizeBytes: number; createdAt: number; downloadUrl: string }
listAgentAttachments(cfg, sessionId): Promise<{ attachments: AgentAttachmentDto[] }>
uploadAgentAttachment(cfg, sessionId, file): Promise<{ attachment: AgentAttachmentDto }>
deleteAgentAttachment(cfg, sessionId, id): Promise<void>
type DraftAttachment = { key: string; file?: File; attachment?: AgentAttachmentDto; status: 'uploading' | 'ready' | 'error'; error?: string }
```

- [ ] **Step 1: 写 API 和组件失败测试**

API 测试检查 FormData 真实内容：

```ts
test('upload sends multipart file without a manual content-type header', async () => {
  const fetchFn = vi.fn(async () => jsonResponse({ attachment: dto }))
  const file = new File(['hello'], 'note.txt', { type: 'text/plain' })
  await uploadAgentAttachment(config(fetchFn), 's1', file)
  const [url, init] = fetchFn.mock.calls[0]!
  expect(String(url)).toContain('/agent/sessions/s1/attachments')
  const headers = new Headers(init?.headers)
  expect(headers.has('content-type')).toBe(false)
  expect((init?.body as FormData).get('file')).toBe(file)
})
```

组件测试渲染 ready/error 两项，点击 `移除 note.txt` 和 `重试 bad.txt`，断言回调 key；uploading 项显示 `上传中` 且发送层可据此禁用。

- [ ] **Step 2: 运行 Web 测试并确认模块缺失**

Run: `npx vitest run apps/web/src/agent/attachment-api.test.ts apps/web/src/agent/AttachmentChips.test.tsx`
Expected: FAIL，两个实现模块不存在。

- [ ] **Step 3: 实现 API 与展示组件**

API 使用自由函数 `cfg.fetchFn(url, init)`，复用现有错误 envelope 解析；POST body 为 FormData，DELETE 处理 204，不手动设置 multipart Content-Type。

组件保持受控：

```tsx
export function AttachmentChips({ items, onRemove, onRetry }: {
  items: DraftAttachment[]
  onRemove: (item: DraftAttachment) => void
  onRetry: (item: DraftAttachment) => void
}) {
  return <div data-testid="pi-attachments" className="mb-2 flex flex-wrap gap-2">
    {items.map((item) => {
      const name = item.attachment?.originalName ?? item.file?.name ?? '附件'
      return <div key={item.key} className="flex items-center gap-2 rounded-lg border border-border px-2 py-1 text-xs">
        <Paperclip className="size-3.5" /><span>{name}</span>
        {item.status === 'uploading' && <span>上传中</span>}
        {item.status === 'error' && <button type="button" aria-label={`重试 ${name}`} onClick={() => onRetry(item)}>重试</button>}
        {item.status !== 'uploading' && <button type="button" aria-label={`移除 ${name}`} onClick={() => onRemove(item)}><X className="size-3" /></button>}
      </div>
    })}
  </div>
}
```

- [ ] **Step 4: 运行 Web primitive 测试**

Run: `npx vitest run apps/web/src/agent/attachment-api.test.ts apps/web/src/agent/AttachmentChips.test.tsx`
Expected: 全部 PASS。

- [ ] **Step 5: 提交前端基础组件**

```bash
git add apps/web/src/agent/attachment-api.ts apps/web/src/agent/AttachmentChips.tsx apps/web/src/agent/attachment-api.test.ts apps/web/src/agent/AttachmentChips.test.tsx
git commit -m "feat(web): add agent attachment primitives"
```

---

### Task 7: ChatPanel 上传、恢复草稿与发送

**Files:**
- Modify: `apps/web/src/agent/ChatPanel.tsx:32-72,90-185,199-264`
- Test: `apps/web/src/agent/ChatPanel.test.tsx`

**Interfaces:**
- Consumes: Task 6 API、DTO、`AttachmentChips`；现有 `ensureSession`、`getSessionId`、`chat.sendMessage`。
- Produces: 完整 composer 附件状态和 AI SDK file parts；不改变 ChatPanel 对外 props。

- [ ] **Step 1: 写上传并仅附件发送的失败测试**

```ts
test('选择文件后先建会话,上传完成可仅附件发送', async () => {
  let chatBody: Record<string, unknown> | null = null
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/attachments') && init?.method === 'POST') return jsonResponse({ attachment: { id: 'a1', originalName: 'note.txt', mimeType: 'text/plain', sizeBytes: 5, createdAt: 1, downloadUrl: 'http://localhost/api/workspaces/workspace_dreamloom/agent/sessions/s1/attachments/a1/content' } }, 201)
    if (url.includes('/agent/chat')) { chatBody = JSON.parse(String(init?.body)); return sseChatResponse() }
    if (url.includes('/messages')) return jsonResponse({ messages: [] })
    if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
    return jsonResponse({}, 404)
  }) as unknown as typeof fetch
  const panel = renderPanel(fetchFn, null)
  await screen.findByText(/我是 PI/)
  fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [new File(['hello'], 'note.txt', { type: 'text/plain' })] } })
  await screen.findByText('note.txt')
  await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  await screen.findByText('你好')
  expect(panel.ensureSession).toHaveBeenCalled()
  const messages = chatBody?.messages as UIMessage[]
  expect(messages.at(-1)?.parts).toEqual([expect.objectContaining({ type: 'file', filename: 'note.txt', mediaType: 'text/plain' })])
})

test('uploading and failed drafts block sending; removing a failure unblocks it', async () => {
  let resolveUpload!: (response: Response) => void
  const pending = new Promise<Response>((resolve) => { resolveUpload = resolve })
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/attachments') && init?.method === 'POST') return pending
    if (url.includes('/messages')) return jsonResponse({ messages: [] })
    if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
    return jsonResponse({}, 404)
  }) as unknown as typeof fetch
  renderPanel(fetchFn)
  await screen.findByText(/我是 PI/)
  fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [new File(['x'], 'bad.txt', { type: 'text/plain' })] } })
  await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeDisabled())
  resolveUpload(new Response('failed', { status: 500 }))
  await screen.findByRole('button', { name: '重试 bad.txt' })
  fireEvent.change(screen.getByPlaceholderText(/让 PI 帮你/), { target: { value: 'hello' } })
  expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '移除 bad.txt' }))
  expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
})

test('restores only unreferenced uploads as ready drafts', async () => {
  const referenced = { id: 'a1', originalName: 'sent.txt', mimeType: 'text/plain', sizeBytes: 1, createdAt: 1, downloadUrl: 'http://localhost/api/workspaces/workspace_dreamloom/agent/sessions/s1/attachments/a1/content' }
  const draft = { ...referenced, id: 'a2', originalName: 'draft.txt', downloadUrl: 'http://localhost/api/workspaces/workspace_dreamloom/agent/sessions/s1/attachments/a2/content' }
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/messages')) return jsonResponse({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'file', url: referenced.downloadUrl, mediaType: 'text/plain', filename: 'sent.txt' }] }] })
    if (url.endsWith('/attachments')) return jsonResponse({ attachments: [referenced, draft] })
    return jsonResponse({}, 404)
  }) as unknown as typeof fetch
  renderPanel(fetchFn)
  await screen.findByText('sent.txt')
  expect(screen.getByTestId('pi-attachments')).toHaveTextContent('draft.txt')
  expect(screen.getByTestId('pi-attachments')).not.toHaveTextContent('sent.txt')
})
```

- [ ] **Step 2: 运行 ChatPanel 测试并确认失败**

Run: `npx vitest run apps/web/src/agent/ChatPanel.test.tsx`
Expected: FAIL，没有 `选择附件` input，附件按钮仍只 toast。

- [ ] **Step 3: 实现上传状态、恢复和发送**

ChatPanel 初次加载并行请求 messages/list；无 session 时 attachments 为空。用 pathname 比较引用，不依赖 origin：

```ts
const referenced = new Set(initialMessages.flatMap((m) => m.parts.flatMap((p) => p.type === 'file' ? [new URL(p.url, 'http://x').pathname] : [])))
const drafts = initialAttachments.filter((a) => !referenced.has(new URL(a.downloadUrl, 'http://x').pathname))
```

`uploadFiles` 先 `getSessionId()`，为每项建立 uploading draft，成功后替换为 ready DTO，失败保留 File 和 error。移除 ready 项先调用 DELETE 再更新 state；重试复用 File。发送核心：

```ts
const text = input.trim()
const ready = drafts.filter((d) => d.status === 'ready' && d.attachment)
const blocked = busy || drafts.some((d) => d.status !== 'ready')
if (blocked || (!text && ready.length === 0)) return
const parts: UIMessage['parts'] = [
  ...(text ? [{ type: 'text' as const, text }] : []),
  ...ready.map((d) => ({ type: 'file' as const, filename: d.attachment!.originalName, mediaType: d.attachment!.mimeType, url: d.attachment!.downloadUrl })),
]
setInput('')
setDrafts([])
void chat.sendMessage({ parts })
```

隐藏 input 使用 `aria-label="选择附件"`、`multiple`、`onChange` 后清空 value；回形针调用 `fileInputRef.current?.click()`。编辑消息保留非文本 parts：

```ts
const preserved = target.parts.filter((p) => p.type !== 'text')
chat.setMessages([...chat.messages.slice(0, index), { ...target, parts: [{ type: 'text', text }, ...preserved] }])
```

- [ ] **Step 4: 运行 ChatPanel 全部回归**

Run: `npx vitest run apps/web/src/agent/ChatPanel.test.tsx apps/web/src/agent/AttachmentChips.test.tsx`
Expected: 全部 PASS；原“附件功能即将上线”测试改为断言文件选择交互。

- [ ] **Step 5: 提交 composer 集成**

```bash
git add apps/web/src/agent/ChatPanel.tsx apps/web/src/agent/ChatPanel.test.tsx
git commit -m "feat(web): upload and send agent attachments"
```

---

### Task 8: 历史文件卡片与仅附件消息编辑

**Files:**
- Modify: `apps/web/src/agent/MessageList.tsx:76-131,193-241`
- Test: `apps/web/src/agent/MessageList.test.tsx`

**Interfaces:**
- Consumes: AI SDK `FileUIPart`、Task 7 file parts。
- Produces: 可下载文件卡片；`UserMessageEditor` 的 `allowEmpty` 行为。

- [ ] **Step 1: 写文件卡片和空文本编辑失败测试**

```ts
test('renders file parts as download cards and allows file-only empty-text edit', () => {
  const onEdit = vi.fn()
  const message: UIMessage = { id: 'm1', role: 'user', parts: [{ type: 'file', url: 'http://localhost/api/a1/content', mediaType: 'text/plain', filename: 'note.txt' }] }
  render(<MessageList messages={[message]} status="ready" onEditMessage={onEdit} />)
  expect(screen.getByRole('link', { name: /note.txt/ })).toHaveAttribute('href', 'http://localhost/api/a1/content')
  fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
  expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
  expect(onEdit).toHaveBeenCalledWith('m1', '')
})
```

纯文本空白编辑仍必须 disabled，既有测试保持。

- [ ] **Step 2: 运行 MessageList 测试并确认失败**

Run: `npx vitest run apps/web/src/agent/MessageList.test.tsx`
Expected: FAIL，file part 当前返回 null，空文本编辑被禁用。

- [ ] **Step 3: 实现文件卡片和 allowEmpty**

在 parts 渲染中增加：

```tsx
if (part.type === 'file') {
  return <a key={i} href={part.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-lg border border-border/40 px-3 py-2 text-sm hover:bg-muted">
    <Paperclip className="size-4 shrink-0" />
    <span className="min-w-0 truncate">{part.filename ?? '附件'}</span>
    <span className="text-xs opacity-70">{part.mediaType}</span>
  </a>
}
```

给 `UserMessageEditor` 增加 `allowEmpty: boolean`，submit 条件改为 `if (trimmed || allowEmpty) onSubmit(trimmed)`，按钮 disabled 改为 `!text.trim() && !allowEmpty`。调用时传 `allowEmpty={m.parts.some((p) => p.type === 'file')}`；实际消息替换由 Task 7 保留 file parts。

- [ ] **Step 4: 运行消息与 ChatPanel 回归**

Run: `npx vitest run apps/web/src/agent/MessageList.test.tsx apps/web/src/agent/ChatPanel.test.tsx`
Expected: 全部 PASS。

- [ ] **Step 5: 提交历史消息交互**

```bash
git add apps/web/src/agent/MessageList.tsx apps/web/src/agent/MessageList.test.tsx
git commit -m "feat(web): render and edit attachment messages"
```

---

### Task 9: 浏览器端到端验收与全量验证

**Files:**
- Create: `apps/web/e2e/fixtures/agent-note.txt`
- Create: `apps/web/e2e/agent-attachments.spec.ts`

**Interfaces:**
- Consumes: 全部前后端能力、Playwright app config、真实本地 `DATA_DIR`。
- Produces: 可重复的“上传 → 发送 → 刷新恢复 → 下载”浏览器验收；外部 LLM 被确定性 SSE 替代，附件 HTTP 和本地存储不 mock。

- [ ] **Step 1: 写 fixture 和端到端测试**

`agent-note.txt` 内容为 `DreamLoom agent attachment end-to-end.`。测试只拦截 provider 列表和外部模型 SSE，其他请求走真实服务：

```ts
import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const WS = 'workspace_dreamloom'
const sse = [
  { type: 'start', messageId: 'a1' }, { type: 'text-start', id: 't1' },
  { type: 'text-delta', id: 't1', delta: '已收到附件' }, { type: 'text-end', id: 't1' },
  { type: 'finish', finishReason: 'stop' },
].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')

test('Agent 会话附件上传、发送、刷新恢复并下载', async ({ page }) => {
  await page.route(`**/api/workspaces/${WS}/agent/providers`, (route) => route.fulfill({ json: { providers: [{ id: 'mock', capabilities: { models: ['mock'], toolCalling: true } }], defaultProvider: 'mock' } }))
  await page.route(`**/api/workspaces/${WS}/agent/chat`, (route) => route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' }, body: sse }))
  await page.goto(`/#/scripts/${WS}`)
  await page.getByRole('button', { name: 'PI', exact: true }).click()
  await page.getByLabel('选择附件').setInputFiles('apps/web/e2e/fixtures/agent-note.txt')
  await expect(page.getByTestId('pi-attachments')).toContainText('agent-note.txt')
  await expect(page.getByRole('button', { name: '发送' })).toBeEnabled()
  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.getByText('已收到附件')).toBeVisible()
  await expect(page.getByRole('link', { name: /agent-note.txt/ })).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: 'PI', exact: true }).click()
  await page.getByRole('button', { name: '会话历史' }).click()
  await page.locator('[data-testid^="pi-session-"]').filter({ hasText: 'agent-note.txt' }).click()
  const link = page.getByRole('link', { name: /agent-note.txt/ })
  await expect(link).toBeVisible()
  const pending = page.waitForEvent('download')
  await link.click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('agent-note.txt')
  expect(await readFile((await download.path())!, 'utf8')).toBe('DreamLoom agent attachment end-to-end.')
})
```

- [ ] **Step 2: 运行浏览器验收**

Run: `pnpm test:e2e:app --grep "Agent 会话附件"`
Expected: PASS；真实 multipart、SQLite、local object storage、会话 PUT/GET 和下载全部经过 HTTP，只有 LLM provider/SSE 被替换。

- [ ] **Step 3: 运行服务端和 Web 全量测试**

Run: `pnpm --filter @dreamloom/server test`
Expected: PASS。
Run: `pnpm --filter @dreamloom/web test`
Expected: PASS。

- [ ] **Step 4: 运行标准构建与类型检查**

Run: `pnpm build`
Expected: PASS，包含 server `tsc --noEmit` 和 web production build。
Run: `pnpm lint`
Expected: PASS。

- [ ] **Step 5: 提交端到端验收**

```bash
git add apps/web/e2e/fixtures/agent-note.txt apps/web/e2e/agent-attachments.spec.ts
git commit -m "test(agent): cover attachment upload and download"
```
