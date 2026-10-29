# Seedance 2.5 升级 + 视频主体/音色资源管理设计

**日期**：2026-10-30
**状态**：已确认，待实施
**范围**：`apps/server/src/videogen`、`apps/server/src/routes`、`apps/server/src/db`、
`apps/web/src/videogen`、`apps/web/src/components/EntityEditDrawer.tsx`、`packages/script-core`

## 1. 背景

- 现有 `seedance` adapter 已使用 `doubao-seedance-2-5-260628`，但只实现了「文本 + 首尾帧」，
  时长上限仍写 15s、分辨率仍写 4k，未利用 2.5 的全模态参考、30s、编辑/延长、参考音频。
- Kling 4.0 的 Omni 主体/音色在上一轮只支持「传已有 ID」，没有创建工作区资源的入口。

本轮目标：

1. Seedance 2.5 全量能力：30s、480p/720p/1080p、`adaptive`、参考图/视频/音频、编辑/延长。
2. Kling 主体/音色：provider 中立资源端口、工作区资源表与路由、角色抽屉 UI、
   生成视频时自动带上角色已绑定的主体/音色。
3. 保持 provider 可插拔：Seedance 只声明能力与映射，不改 service 的 provider 分支。

## 2. 非目标

- 不实现 Seedance 样片模式（`draft`）、联网搜索工具、`output_format=mov` 的 UI 开关。
- 不实现 Seedance 视频延长的时间轴 UI；`videoOperation='extend'` 仅供 API/agent。
- 不实现主体/音色的「跨 provider 迁移」；资源按 `provider` 隔离。
- 不实现 Kling 视频定制主体（3–8s 视频）的 UI；API 支持传入 `videoAssetId`。
- 不校验参考视频/音频的真实时长、分辨率；由 provider 返回错误。

## 3. Track A：Seedance 2.5

### 3.1 能力声明

```ts
{
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
  durationRange: [4, 30],
  resolutions: ['480p', '720p', '1080p'],   // 2.5 无 4k
  maxFrames: 2,
  frameInput: 'url',
  supports: { seed: true, negativePrompt: false, watermark: true, audio: true,
              cameraFixed: true, lastFrame: true, keyframes: true,
              videoEdit: true, videoExtend: true, mixedReferences: false },
  execution: 'async',
  maxKeyframes: 2,            // 首/尾帧，不支持中段关键帧
  maxReferenceImages: 30,
  maxReferenceVideos: 10,
  maxReferenceAudios: 10,
  maxTotalImages: 30,
  maxTotalReferences: 50,
}
```

`supports.mixedReferences=false`：首尾帧与全模态参考互斥（官方限制）。

### 3.2 请求映射

- endpoint 不变：`POST {base}/api/v3/contents/generations/tasks`。
- `content`：
  - `{ type:'text', text }` 始终第一项。
  - 无参考素材时：`image_url` + `role: first_frame / last_frame`（最多 2 张）。
  - 有参考素材时：`image_url` + `role: reference_image`、`video_url` + `role: reference_video`、
    `audio_url` + `role: reference_audio`；不发送 first/last frame。
- 顶层参数：
  - `model`：请求覆盖或默认 `doubao-seedance-2-5-260628`。
  - `ratio`：编辑/延长/首尾帧任务固定 `adaptive`；其他任务用请求比例（允许 `adaptive`）。
  - `duration`：编辑任务 `-1`；其他 clamp `[4,30]`。
  - `resolution`：`4k` 映射为 `1080p`；其余原样。
  - `generate_audio`：`options.audio ?? false`。
  - `watermark`、`camera_fixed`、`seed`：按请求。
  - `omni_reference_task_type`：`edit` / `extend` / `reference`；无参考时不传。
- 传输：图片/音频支持公网 URL 或 `data:<mime>;base64,...` 内联（无公网时自动内联）；
  参考视频仍只接受 URL / 素材 ID。
- prompt 图例（Seedance 语法）：
  `参考素材：@image1=...；@video1=...；@audio1=...。`
- 查询/下载沿用现有逻辑（`status`、`content.video_url`、`usage.duration`）。

## 4. Track B：视频主体/音色资源

### 4.1 中立端口

```ts
export type VideoGenResourceKind = 'subject' | 'voice'
export type VideoGenResourceStatus = 'processing' | 'succeeded' | 'failed'

export interface VideoGenSubjectInput {
  name: string
  description: string
  imageUrls?: { frontal: string; refer: string[] }
  videoUrl?: string
  voiceId?: string
}

export interface VideoGenVoiceInput { name: string; audioUrl: string }

export interface VideoGenResourceProvider {
  createSubject(input: VideoGenSubjectInput): Promise<{ providerTaskId: string }>
  checkSubject(providerTaskId: string): Promise<{
    status: VideoGenResourceStatus
    externalId?: string
    message?: string
  }>
  createVoice(input: VideoGenVoiceInput): Promise<{ providerTaskId: string }>
  checkVoice(providerTaskId: string): Promise<{
    status: VideoGenResourceStatus
    externalId?: string
    message?: string
  }>
  deleteResource?(kind: VideoGenResourceKind, externalId: string): Promise<void>
}
```

`VideoGenProvider` 增加可选 `resources?: VideoGenResourceProvider`。

### 4.2 Kling 实现

- 创建主体：`POST /v1/general/advanced-custom-elements`
  - `reference_type: 'image_refer'` + `element_image_list`（第 1 张为 frontal，1–3 张 refer），
    或 `reference_type: 'video_refer'` + `element_video_list`。
  - 可选 `element_voice_id`。
  - 响应 `data.task_id`。
- 查询主体：`GET /v1/general/advanced-custom-elements/{taskId}`
  - `data.task_status`（submitted/processing/succeed/failed）；
  - 成功时 `data.task_result.elements[0].element_id`。
- 创建音色：`POST /v1/general/custom-voices` `{ voice_name, voice_url }` → `data.task_id`。
- 查询音色：`GET /v1/general/custom-voices/{taskId}` → `task_result.voices[0].voice_id`。
- 删除：best-effort `POST /v1/general/delete-advanced-elements` /
  `POST /v1/general/delete-voices`；失败不阻塞本地删除。
- 资源 URL 来自 `VIDEO_GEN_PUBLIC_BASE_URL`；缺失时返回 `PROVIDER_ERROR`。

### 4.3 数据表 `video_provider_resources`

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | text PK | `vres_…` |
| `workspaceId` | text not null | 隔离 |
| `provider` | text not null | 如 `kling-video` |
| `kind` | enum `subject`,`voice` | 资源类型 |
| `name` | text not null | 显示名 |
| `description` | text | 主体描述 |
| `status` | enum `processing`,`succeeded`,`failed` | 本地状态 |
| `providerTaskId` | text | 创建任务 ID |
| `externalId` | text | `element_id` / `voice_id` |
| `characterId` | text | 可选绑定角色 |
| `sourceAssetIdsJson` | json | 素材审计 |
| `errorCode` / `errorMessage` | text | 失败信息 |
| `createdAt` / `updatedAt` | integer | |

索引：`(workspaceId, kind, createdAt)`、`(workspaceId, characterId)`。

### 4.4 路由

- `POST /api/workspaces/:wid/video-gen/resources/subjects`
  body：`{ provider?, name, description, characterId?, imageAssetIds?: string[], videoAssetId?, voiceId? }`
  - `imageAssetIds` 2–4 张，第一张 frontal；与 `videoAssetId` 二选一。
- `POST /api/workspaces/:wid/video-gen/resources/voices`
  body：`{ provider?, name, characterId?, audioAssetId }`
- `GET /api/workspaces/:wid/video-gen/resources?kind=&characterId=`
- `GET /api/workspaces/:wid/video-gen/resources/:id`
- `DELETE /api/workspaces/:wid/video-gen/resources/:id`

列表/详情在读取时对 `processing` 资源懒轮询一次；更新加 `WHERE status='processing'` 守卫。
`GET /video-gen/providers` 增加 `resources: boolean`，让 UI 知道哪些 provider 支持资源。

### 4.5 生成视频时自动绑定

- `VideoBriefCharacter` 增加可选 `characterId`；web 的 `briefCharacter` 填充。
- service 在解析 `brief.characters` 后，查询当前 provider 下 `status='succeeded'` 且
  `characterId` 命中的资源：
  - subject → `subjects[]`，label `主体「角色名」`；
  - voice → `voices[]`，label `音色「角色名」`。
- 显式 `subjectIds` / `voiceIds` 优先并与自动结果去重；总数仍受 capabilities 限制。
- 已绑定 subject 的角色，不再把其 avatar/styling 自动加入参考图（避免身份信号冲突）。
- 只有 `maxSubjects/maxVoices > 0` 的 provider 才查库；Seedance 不受影响。

### 4.6 UI（角色编辑抽屉）

- 角色编辑抽屉新增「视频资源」Card（仅非新建角色）：
  - 主体：显示「形象图 + 定妆图」数量；≥2 张时启用「创建主体」；展示状态、外部 ID、删除。
  - 音色：文件选择 `audio/*` → 上传为 `reference_audio` → 创建音色；展示状态、删除。
  - 资源列表按 `characterId` 拉取；存在 `processing` 时每 3s 轮询一次，终态停止。
  - provider 取 `providers` 中 `resources=true` 的第一个；无则显示「当前 provider 不支持」。
- 新增 web API 模块 `apps/web/src/videogen/resources.ts`。
- `AssetStore.upload` 类型增加 `reference_audio`。

## 5. 契约变更汇总

- `VideoGenCapabilities`：`maxReferenceAudios?`、`supports.videoEdit?`、`supports.videoExtend?`、
  `supports.mixedReferences?`。
- `VideoGenRequest`：`referenceAudios?: { url, label? }[]`、`videoOperation?: 'generate'|'edit'|'extend'`。
- body：`referenceAudioAssetIds?`、`videoOperation?`。
- `assets.type` / `ASSET_TYPES`：新增 `reference_audio`。
- `VideoBriefCharacter`：新增 `characterId?`。

## 6. Service 校验

- `referenceAudioAssetIds` 必须是 workspace 内的 `audio/*` asset；数量 ≤ `maxReferenceAudios`。
- `videoOperation` 枚举校验；`baseVideoAssetId` 存在且未显式指定时推断为 `edit`。
- `edit` 需要至少 1 个 base/feature 视频，且 provider `supports.videoEdit`；`extend` 同理
  （`supports.videoExtend`）。
- 关键帧/首尾帧与参考素材同时存在时，要求 `supports.mixedReferences === true`；否则
  `INVALID_REQUEST`。
- 参考素材总数：`maxTotalReferences`；图片总数：`maxTotalImages`；音视频数量分别限制。
- 所有 asset 仍校验 workspace + mime。

## 7. 测试

- **Seedance adapter**：文生、首尾帧、全模态参考（图/视频/音频）、30s、4k→1080p、
  `adaptive`、编辑 `duration=-1`、延长、互斥报错、prompt 图例、轮询/下载。
- **Service**：音频 asset 校验、`videoOperation` 推断与能力校验、混合限制、参考标签、
  自动主体/音色绑定、已绑定角色跳过自动参考图、数量上限、workspace 隔离。
- **资源路由/service**：创建主体/音色、懒轮询成功/失败、列表过滤、删除、跨 workspace。
- **Kling resources**：请求体/查询响应映射、`succeed` 状态、`element_id/voice_id`。
- **Web**：角色抽屉资源区块（创建主体/音色、状态轮询、删除）、API 类型、ProductionView 编译。
- 全量：server / web vitest + tsc。

## 8. 风险

- **成本**：自动绑定主体/音色后，Kling 4 任务会使用更贵的 Omni 参考；保留显式
  `autoReferences: false` / 不绑定资源即可关闭。
- **素材约束**：Kling 主体要求正面图 + 1–3 张差异参考图；只有头像时创建会失败，UI 需提示。
- **音色样本**：5–30s、单人干净人声；前端无法可靠校验时长，失败信息透传 provider。
- **Seedance 2.5**：参考图/视频/音频与首尾帧互斥；service 会在提交前拒绝混合请求。
- **资源删除**：provider 侧删除为 best-effort；本地删除后不再被自动绑定。
