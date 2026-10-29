# Seedance 2.5 + 视频资源实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `seedance` 升级到 2.5 全量能力（30s、全模态参考、编辑/延长），并新增 Kling 主体/音色资源的管理、路由与角色抽屉 UI。

**Architecture:** 继续使用「capabilities 能力协商 + 中立请求 + adapter 翻译」；资源侧新增 `VideoGenResourceProvider` 端口、`video_provider_resources` 表与通用路由，Kling 先实现，Seedance 不实现资源。

**Tech Stack:** TypeScript、Fastify、drizzle、vitest、React。

## Global Constraints

- 所有新表/列带 `workspaceId`；资源表与 asset 查询必须带 workspace 条件。
- 不新增裸 SQL；不使用 `.run()`；写操作在路由/service 层。
- `reference_audio` 加入 `ASSET_TYPES` 与 `AssetStore.upload` 类型。
- Seedance 2.5 无 4K；`4k` 映射到 `1080p`。
- 首尾帧与全模态参考互斥，service 提前拒绝。

---

### Task 1: 契约、asset 类型、资源表与 brief characterId

**Files:**
- Modify: `apps/server/src/videogen/types.ts`
- Modify: `apps/server/src/storage/assets.ts`
- Modify: `apps/server/src/db/schema.ts`
- Modify: `packages/script-core/src/storage/http-entity-store.ts`
- Modify: `apps/server/src/videogen/service.ts`（`parseVideoBrief` 解析 `characterId`）
- Modify: `apps/web/src/videogen/brief.ts`（`briefCharacter` 填 `characterId`；类型）
- Generate: `apps/server/drizzle/0026_*.sql`
- Test: `apps/server/test/videogen-registry.test.ts`（asset type 可加在 routes 测试）

**Interfaces:**
- `VideoGenCapabilities.maxReferenceAudios?`、`supports.videoEdit?/videoExtend?/mixedReferences?`
- `VideoGenRequest.referenceAudios?: { url, label? }[]`、`videoOperation?: 'generate'|'edit'|'extend'`
- `VideoGenResourceProvider` / `VideoGenSubjectInput` / `VideoGenVoiceInput`
- `VideoGenProvider.resources?: VideoGenResourceProvider`
- `videoProviderResources` 表
- `AssetType` 含 `reference_audio`

- [ ] 写失败测试：`isAssetType('reference_audio') === true`；`parseVideoBrief` 保留 `characterId`。
- [ ] 跑测试确认失败。
- [ ] 实现类型/表/枚举；`pnpm --filter @dreamloom/server db:generate` 生成迁移。
- [ ] 跑测试通过并提交。

---

### Task 2: Seedance 2.5 adapter

**Files:**
- Modify: `apps/server/src/videogen/providers/seedance.ts`
- Test: `apps/server/test/videogen-seedance.test.ts`（重写）

**Interfaces:**
- Consumes Task 1 的 `referenceAudios`、`videoOperation`、capabilities
- Produces `createSeedanceVideoProvider`（endpoint/字段映射）

- [ ] 写失败测试：
  - 文生：30s、`ratio:'16:9'`、`resolution:'4k' → '1080p'`。
  - 首尾帧：`image_url` role first/last、`ratio:'adaptive'`。
  - 全模态：图/视频/音频 role + `omni_reference_task_type:'reference'`；prompt 含 `@image1`/`@video1`/`@audio1`。
  - 编辑：`omni_reference_task_type:'edit'`、`ratio:'adaptive'`、`duration:-1`。
  - 延长：`omni_reference_task_type:'extend'`。
  - 混合首尾帧 + 参考 → 抛 `PROVIDER_ERROR`（adapter 兜底）。
  - 轮询/下载沿用现有。
- [ ] 跑测试确认失败。
- [ ] 实现 adapter。
- [ ] 跑测试通过并提交。

---

### Task 3: Service 支持音频/编辑/延长/互斥 + Kling caps

**Files:**
- Modify: `apps/server/src/videogen/service.ts`
- Modify: `apps/server/src/videogen/providers/kling.ts`（capabilities：`videoEdit:true`、`videoExtend:false`、`mixedReferences:true`、`maxReferenceAudios:0`）
- Test: `apps/server/test/videogen-omni.test.ts` / 新增 `videogen-operations.test.ts`

- [ ] 写失败测试：
  - `referenceAudioAssetIds` → `request.referenceAudios`，mime 非 audio 报错。
  - `videoOperation:'edit'` 无视频 → 400；provider 无 `videoEdit` → 400。
  - `baseVideoAssetId` 未指定 operation → 推断 `edit` 并落库。
  - 首尾帧 + 参考图 + `mixedReferences:false` → 400。
  - 超出 `maxReferenceAudios` → 400。
- [ ] 实现解析/校验/组装/持久化；`aspectRatio` 允许 `adaptive`。
- [ ] 跑测试通过并提交。

---

### Task 4: Kling 资源实现 + 资源 service/routes

**Files:**
- Create: `apps/server/src/videogen/providers/klingResources.ts`
- Create: `apps/server/src/videogen/resources.ts`
- Create: `apps/server/src/routes/videoGenResources.ts`
- Modify: `apps/server/src/videogen/providers/kling.ts`（`resources: createKlingResources(...)`）
- Modify: `apps/server/src/server.ts`（注册路由）
- Modify: `apps/server/src/routes/videogen.ts`（providers 增加 `resources: boolean`）
- Test: `apps/server/test/videogen-resources.test.ts`、`kling-resources.test.ts`

- [ ] 写失败测试：创建主体/音色、懒轮询成功/失败、列表过滤、删除、跨 workspace、provider 不支持。
- [ ] 实现 Kling 资源方法 + service + routes。
- [ ] 跑测试通过并提交。

---

### Task 5: 生成时自动绑定角色资源 + agent 工具

**Files:**
- Modify: `apps/server/src/videogen/service.ts`（查询 succeeded resources，填充 `subjects/voices`；有 subject 的角色跳过自动参考图）
- Modify: `apps/server/src/agent/tools/generation.ts`（`referenceAudioAssetIds`、`videoOperation`）
- Test: `apps/server/test/videogen-omni.test.ts`、`agent-tools-gen.test.ts`

- [ ] 写失败测试：
  - brief 带 `characterId` + succeeded subject/voice → `request.subjects/voices` 自动填充。
  - 显式 `subjectIds` 与自动结果去重。
  - 有 subject 的角色不再自动加 avatar/styling 参考图。
- [ ] 实现并跑通。
- [ ] 提交。

---

### Task 6: Web 资源 API + 角色抽屉 UI

**Files:**
- Create: `apps/web/src/videogen/resources.ts`
- Create: `apps/web/src/components/CharacterVideoResources.tsx`
- Modify: `apps/web/src/components/EntityEditDrawer.tsx`
- Modify: `packages/script-core/src/storage/http-entity-store.ts`（已 Task 1）
- Test: `apps/web/src/components/CharacterVideoResources.test.tsx`（新增）

- [ ] 写失败测试：加载列表、创建主体（禁用条件）、上传音色、processing 轮询、删除。
- [ ] 实现 API client + 组件 + 抽屉集成。
- [ ] 跑 web 测试与 tsc。
- [ ] 提交。

---

### Task 7: 全量验证

- [ ] `cd apps/server && npx vitest run`
- [ ] `cd apps/web && npx vitest run`
- [ ] `cd apps/server && npx tsc --noEmit`
- [ ] `cd apps/web && npx tsc --noEmit`
- [ ] `git status` 确认仅本功能文件
