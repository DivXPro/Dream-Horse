# Kling 4.0 视频 Provider 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `kling-video` 升级为官方 Kling 4.0 API，支持多关键帧与 Omni（参考图/视频/主体/音色），并保持 provider 中立契约，便于后续 Seedance 插拔。

**Architecture:** 扩展 `VideoGenCapabilities` / `VideoGenRequest` 为能力协商式中立契约；`VideoGenService` 只做解析、校验、素材 URL 解析与持久化，不出现 provider 分支；`providers/kling.ts` 负责 endpoint 选择、Kling `contents` 映射、prompt 图例与轮询。

**Tech Stack:** TypeScript、Fastify、drizzle、vitest、React（web）。

## Global Constraints

- 不改数据库 schema；新字段全部落在 `videoGenJobs.requestJson`。
- 所有写操作仍只经 service/路由；不新增裸 SQL、不使用 `.run()`。
- 新请求字段必须可选，旧 body 行为不变（除 Kling key 变更）。
- `DASHSCOPE_API_KEY` 仍用于图片生成，但不再启用视频生成。
- 测试命令：`npx vitest run <file>`；类型检查用仓库已有脚本。

---

### Task 1: 中立契约、能力上限与分辨率映射

**Files:**
- Modify: `apps/server/src/videogen/types.ts`
- Modify: `apps/server/src/videogen/map.ts`
- Modify: `apps/server/src/videogen/index.ts`（导出 `VIDEO_GEN_PROVIDER_IDS`）
- Test: `apps/server/test/videogen-map.test.ts`

**Interfaces:**
- Produces: `VideoGenCapabilities.maxKeyframes/maxReferenceImages/maxReferenceVideos/maxSubjects/maxVoices/maxTotalImages/maxTotalReferences?: number`
- Produces: `VideoGenRequest.keyframes/keyframeUrls/referenceImages/referenceImageUrls/referenceImageLabels/referenceVideos/subjects/voices/aspectRatioExplicit`
- Produces: `KLING_VIDEO_RESOLUTIONS`（720p/1080p）、`VIDEO_GEN_PROVIDER_IDS`

- [ ] **Step 1: 更新 map 测试**  
  断言 `mapResolution('480p', KLING_VIDEO_RESOLUTIONS) === '720p'`、`'4k' → '1080p'`、`'1080p' → '1080p'`。
- [ ] **Step 2: 运行测试确认失败**  
  `npx vitest run apps/server/test/videogen-map.test.ts`
- [ ] **Step 3: 实现类型与映射**  
  在 `types.ts` 增加可选上限与请求字段；`map.ts` 新表；`index.ts` 导出 id 常量。
- [ ] **Step 4: 运行测试通过**  
  同一命令。
- [ ] **Step 5: 提交**  
  `git add apps/server/src/videogen/types.ts apps/server/src/videogen/map.ts apps/server/src/videogen/index.ts apps/server/test/videogen-map.test.ts && git commit -m "feat(videogen): add capability-negotiated contract fields"`

---

### Task 2: 重写 Kling 4.0 adapter

**Files:**
- Modify: `apps/server/src/videogen/providers/kling.ts`
- Test: `apps/server/test/videogen-kling.test.ts`（整文件重写）

**Interfaces:**
- Consumes: Task 1 的请求字段与 `KLING_VIDEO_RESOLUTIONS`
- Produces: `createKlingVideoProvider({ apiKey, baseUrl?, fetchFn? })`

- [ ] **Step 1: 写失败测试**  
  覆盖：
  - t2v：URL 为 `/text-to-video/kling-4.0`；body `{ prompt, settings: { resolution:'1080p', aspect_ratio:'16:9', duration:5 }, options:{ watermark_info:{enabled:false} } }`；带 `authorization: Bearer k`。
  - i2v：`/image-to-video/kling-4.0`；`contents` 为 prompt + first_frame + last_frame；无 `settings.aspect_ratio`。
  - 多关键帧：3 帧 → `first_frame(kf_1)`、`middle_frame(kf_2)`、`last_frame(kf_3)`。
  - omni：带 `referenceImageUrls`、`referenceVideos`（feature/edit）、`subjects`、`voices` → `/omni-video/kling-4.0`，contents 顺序与 id 正确；prompt 含 `@image_1` 图例与 `Avoid:`。
  - 轮询：`GET /tasks?task_ids=task_1`；`data[0].status='succeeded'` + `outputs:[{type:'video',url,duration:'5'}]` → 下载，`durationMs=5000`；`code:1100` → `PROVIDER_ERROR`。
- [ ] **Step 2: 运行确认失败**  
  `npx vitest run apps/server/test/videogen-kling.test.ts`
- [ ] **Step 3: 实现 adapter**  
  endpoint 选择、contents、settings 映射、prompt 增强、提交/轮询/下载、错误信息带 `code/message/request_id`。
- [ ] **Step 4: 运行通过**  
  同一命令。
- [ ] **Step 5: 提交**  
  `git commit -am "feat(videogen): rewrite kling provider for official 4.0 API"`

---

### Task 3: Service 支持关键帧、自动参考与 Omni 素材

**Files:**
- Modify: `apps/server/src/videogen/service.ts`
- Test: `apps/server/test/videogen-routes.test.ts`（新增用例）或新增 `apps/server/test/videogen-refs.test.ts`

**Interfaces:**
- Consumes: Task 1 的 capabilities 上限与请求字段
- Produces: body 字段 `keyframeAssetIds/autoReferences/referenceImageAssetIds/referenceVideoAssetIds/baseVideoAssetId/subjectIds/voiceIds`
- Produces: 持久化字段 `keyframeAssetIds/referenceImageAssetIds/referenceVideoAssetIds/baseVideoAssetId/subjectIds/voiceIds/autoReferences/keyframesTruncated`

- [ ] **Step 1: 写失败测试**  
  用一个 recording provider（capabilities 声明 `maxKeyframes:10/maxReferenceImages:10/maxTotalImages:10/maxSubjects:7/maxVoices:3/maxTotalReferences:15`）断言：
  - `timeline` 的 keyframeAssetId 按顺序进入 `request.keyframeUrls`。
  - 13 个 timeline 关键帧 → 保留 10 个（前 9+最后），`job.request.keyframesTruncated === true`。
  - `brief` 带 location.imageAssetId 与 character.avatarAssetId → 自动进入
    `request.referenceImageUrls`，标签正确，且排除关键帧重复项。
  - 显式 `referenceImageAssetIds` 覆盖 auto。
  - `referenceVideoAssetIds` / `baseVideoAssetId` → `request.referenceVideos` 的 role 为
    `feature` / `edit`。
  - `subjectIds` / `voiceIds` 透传为 `request.subjects` / `request.voices`。
  - 超出上限 / 跨 workspace asset / 视频 asset 当图片用 → `INVALID_BODY`。
- [ ] **Step 2: 运行确认失败**  
  `npx vitest run apps/server/test/videogen-routes.test.ts`
- [ ] **Step 3: 实现 service**  
  解析数组、关键帧优先级与截断、自动参考图、asset 行查询（带 workspaceId + mime 校验）、
  能力校验、请求组装与持久化；`providerFor` 使用 `VIDEO_GEN_PROVIDER_IDS`。
- [ ] **Step 4: 运行通过（含既有用例）**  
  `npx vitest run apps/server/test/videogen-routes.test.ts`
- [ ] **Step 5: 提交**  
  `git commit -am "feat(videogen): resolve keyframes and omni references in service"`

---

### Task 4: 注册、env 与文档

**Files:**
- Modify: `apps/server/src/videogen/index.ts`
- Modify: `apps/server/test/videogen-registry.test.ts`
- Modify: `apps/server/.env.example`

- [ ] **Step 1: 更新 registry 测试**  
  `KLING_API_KEY: 'k'` → 含 `kling-video`；仅 `DASHSCOPE_API_KEY` → 不含 `kling-video`。
- [ ] **Step 2: 运行确认失败**
- [ ] **Step 3: 实现注册**  
  `KLING_API_KEY` + `KLING_VIDEO_BASE_URL`（默认 `https://api-beijing.klingai.com`）。
- [ ] **Step 4: 更新 env 示例**  
  增加 `KLING_API_KEY` / `KLING_VIDEO_BASE_URL`，注明 `DASHSCOPE_API_KEY` 仅图片。
- [ ] **Step 5: 运行通过并提交**

---

### Task 5: Web 类型与截断提示

**Files:**
- Modify: `apps/web/src/videogen/api.ts`
- Modify: `apps/web/src/production/nodes.tsx`
- Test: `apps/web/src/views/ProductionView.test.tsx`（新增用例）；`apps/web/test/videogen-api.test.ts` 如需

- [ ] **Step 1: 写失败测试**  
  shoot 返回 `request.keyframesTruncated: true` → 节点显示 `flow-shoot-keyframes-truncated-<rollId>`，
  文案包含「关键帧」与「保留」。
- [ ] **Step 2: 运行确认失败**  
  `npx vitest run apps/web/src/views/ProductionView.test.tsx`
- [ ] **Step 3: 实现**  
  扩展 `VideoGenProviderDto.capabilities` 可选上限、`VideoGenJobRequest.keyframesTruncated`；
  nodes 增加截断提示状态与渲染；shoot body 增加 `autoReferences: true`。
- [ ] **Step 4: 运行通过并提交**

---

### Task 6: Agent 工具透传

**Files:**
- Modify: `apps/server/src/agent/tools/generation.ts`
- Test: `apps/server/test/agent-tools-gen.test.ts`（如存在）

- [ ] **Step 1: 写失败测试**  
  `create_video_job` 传入 `keyframeAssetIds` / `subjectIds` / `voiceIds` → service 收到同名字段。
- [ ] **Step 2: 实现**  
  inputSchema 增加可选字段（`keyframeAssetIds` max 10、`referenceImageAssetIds` max 10、
  `referenceVideoAssetIds` max 5、`baseVideoAssetId`、`subjectIds` max 7、`voiceIds` max 3），
  execute 透传到 `createJob`。
- [ ] **Step 3: 运行通过并提交**

---

### Task 7: 全量验证

- [ ] `npx vitest run apps/server/test/videogen-*.test.ts apps/server/test/agent-tools-gen.test.ts`
- [ ] `npx vitest run apps/web/src/views/ProductionView.test.tsx apps/web/test/videogen-api.test.ts`
- [ ] 仓库 typecheck（`pnpm -r typecheck` 或 `npx tsc -b`，以 package.json 脚本为准）
- [ ] `git status` 确认只包含本功能的改动
