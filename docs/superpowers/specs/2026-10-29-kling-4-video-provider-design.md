# Kling 4.0 视频 Provider（多关键帧 + Omni）设计

**日期**：2026-10-29
**状态**：已确认，待实施
**范围**：`apps/server/src/videogen`、`apps/web/src/videogen`、生产视图提示、env 文档

## 1. 背景与目标

现有 `kling-video` 走阿里云百炼（DashScope）的 `kling/kling-v3-video-generation`，只覆盖
文生视频/图生视频首尾帧，且能力声明（3–15s、720p/1080p/4k、std/pro 模式）与官方 Kling 4.0
不一致。官方 Kling 4.0 已提供新 API：

- `POST /text-to-video/kling-4.0`
- `POST /image-to-video/kling-4.0`（最多 10 张首/中/尾关键帧）
- `POST /omni-video/kling-4.0`（参考图、feature/base 视频、主体、音色）
- `GET /tasks?task_ids=...`
- 鉴权：`Authorization: Bearer <API_KEY>`（官方 API Key，不是百炼 key）

目标：

1. `kling-video` 原地升级为官方 Kling 4.0（provider id 不变）。
2. 支持多关键帧：按制片时间轴顺序映射 first/middle/last，最多 10 张。
3. 支持 Omni：参考图（自动 + 显式）、feature/base 视频、主体、音色。
4. 把这些能力做成 **provider 中立** 的契约，后续 Seedance 新版本只需新增 adapter 并声明能力，
   service / UI 不改。

## 2. 非目标

- 不实现主体/音色的创建与管理 UI；`subjects`/`voices` 只接受 Kling 侧已有 ID。
- 不实现 4K：公开 4.0 文本/图生视频 API 仅接受 `720p`/`1080p`。
- 不支持 `seed`、`cameraFixed`、独立 negative prompt 字段（负向词合并进 prompt）。
- 不做 Omni 之外的视频编辑工作流 UI（视频编辑通过显式 `baseVideoAssetId` 触发）。
- `DASHSCOPE_API_KEY` 不再驱动视频生成；图片生成的 `kling` provider 也已迁移到官方 `KLING_API_KEY` / `/v1/images/omni-image`。

## 3. 架构：能力协商 + 中立请求 + adapter 翻译

```
HTTP body (asset ids / provider ids)
        │
        ▼
VideoGenService ── 校验/解析/组装 ──► VideoGenRequest (中立)
        │                                   │
        │ capabilities ◄── VideoGenProvider │
        ▼                                   ▼
   VideoGenJob                      providers/kling.ts
   (requestJson)                    (Kling 4.0 语法)
```

- **capabilities 是唯一差异声明**。provider 不支持的能力，对应上限缺省为 0。
- **service 不出现任何 provider id 分支**，也不生成厂商专有语法（如 Kling 的 `@image_1`）。
- **adapter** 负责 endpoint 选择、字段映射、prompt 图例、轮询与下载。
- **UI** 只读 capabilities 决定选项；新增 provider 不需要改 UI。

## 4. 契约变更

### 4.1 `VideoGenCapabilities`（`apps/server/src/videogen/types.ts`）

在现有字段后新增可选上限，缺省视为 0：

```ts
maxKeyframes?: number          // 有序关键帧总数（含 first/last）
maxReferenceImages?: number    // refer_image 数量
maxReferenceVideos?: number    // feature_video + base_video 数量
maxSubjects?: number           // provider 管理的主体（Kling element）
maxVoices?: number             // provider 管理的音色（Kling voice）
maxTotalImages?: number        // 关键帧 + 参考图合计
maxTotalReferences?: number    // 图片 + 视频 + 主体 + 音色合计
```

Kling 4.0 声明：`maxKeyframes=10`、`maxReferenceImages=10`、`maxTotalImages=10`、
`maxReferenceVideos=5`、`maxSubjects=7`、`maxVoices=3`、`maxTotalReferences=15`；
`supports.keyframes=true`。

### 4.2 `VideoGenRequest`（中立请求）

```ts
aspectRatioExplicit?: boolean
keyframes?: VideoGenFrameRef[]
keyframeUrls?: string[]
referenceImages?: VideoGenFrameRef[]
referenceImageUrls?: string[]
referenceImageLabels?: string[]
referenceVideos?: { url: string; label?: string; role: 'feature' | 'edit' }[]
subjects?: { id: string; label?: string }[]
voices?: { id: string; label?: string }[]
```

`aspectRatioExplicit` 区分「用户显式选择」与「服务端默认 16:9」，供 adapter 决定固定比例还是
`adaptive`（Kling Omni）。

### 4.3 新增 HTTP body 字段（`POST /video-gen/jobs`）

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `keyframeAssetIds` | `string[]` | ≤ `maxKeyframes` | 有序关键帧；缺省从 `timeline[].keyframeAssetId` 推导 |
| `autoReferences` | `boolean` | 默认 `true` | provider 支持参考图时自动拼接 brief 素材 |
| `referenceImageAssetIds` | `string[]` | ≤ `maxReferenceImages` | 显式参考图，出现时关闭 auto |
| `referenceVideoAssetIds` | `string[]` | ≤ `maxReferenceVideos` | `feature_video` |
| `baseVideoAssetId` | `string` | 1 个 | `base_video`（视频编辑） |
| `subjectIds` | `string[]` | ≤ `maxSubjects` | Kling element ID |
| `voiceIds` | `string[]` | ≤ `maxVoices` | Kling voice ID |

所有 asset id 必须属于当前 workspace，且 mime 类型匹配（图片 `image/*`，视频 `video/*`）。

### 4.4 持久化（`requestJson`）

新增：`keyframeAssetIds`、`referenceImageAssetIds`（含自动拼接结果）、`referenceVideoAssetIds`、
`baseVideoAssetId`、`subjectIds`、`voiceIds`、`autoReferences`、`keyframesTruncated`。
帧/视频的字节与临时 URL 不落库。

## 5. Service 行为

### 5.1 关键帧

优先级：

1. 显式 `keyframeAssetIds`（超过上限 → `INVALID_REQUEST`）。
2. `timeline[].keyframeAssetId`，按时间轴顺序（仅当 provider `supports.keyframes`）。
3. `firstFrameAssetId` / `lastFrameAssetId`（过滤空值）。

规则：

- provider 不支持关键帧且显式传了 `keyframeAssetIds` → `INVALID_REQUEST`。
- timeline 推导超过 `maxKeyframes`：保留前 `max-1` 张 + 最后一张，落库 `keyframesTruncated=true`。
- provider 不支持关键帧时保持现有降级：首个关键帧作首帧，落库 `keyframeDegraded=true`。
- 关键帧与首/尾帧同时存在时，关键帧优先；首/尾帧仍持久化供审计。

### 5.2 自动参考图

条件：`autoReferences !== false` 且 `maxReferenceImages > 0` 且未显式传
`referenceImageAssetIds`。

来源（按优先级，去重，排除关键帧/首尾帧）：

1. `brief.location.imageAssetId` → 标签「场地「<name>」堪景图」
2. `brief.characters[].avatarAssetId` → 标签「角色「<name>」形象图」
3. `brief.characters[].stylingAssetId` → 标签「角色「<name>」定妆照」

截断到 `maxReferenceImages`。无 brief 或素材为空时不产生参考图。

### 5.3 显式参考视频 / 主体 / 音色

- `referenceVideoAssetIds` → `role: 'feature'`；`baseVideoAssetId` → `role: 'edit'`。
- 视频 asset 必须 mime `video/*`；数量与合计按 capabilities 校验。
- `subjectIds` / `voiceIds` 原样透传，标签为「主体 N」「音色 N」。

### 5.4 校验顺序

1. body 字段类型/长度。
2. provider 解析与 mode 支持。
3. 关键帧优先级与上限。
4. 首/尾帧数量（`maxFrames`）与 `lastFrame` 支持。
5. 参考图/视频/主体/音色数量、合计上限。
6. asset 存在性、workspace 归属、mime 类型。
7. 组装中立请求并持久化。

## 6. Kling 4.0 Adapter 映射

### 6.1 Endpoint 选择

| 条件 | Endpoint |
|---|---|
| 有参考图/参考视频/主体/音色 | `/omni-video/kling-4.0` |
| 有关键帧或首/尾帧 | `/image-to-video/kling-4.0` |
| 其他 | `/text-to-video/kling-4.0` |

### 6.2 `contents` 顺序与 id

```
prompt
keyframes: first_frame(kf_1) → middle_frame(kf_2..n-1) → last_frame(kf_n)
refer_image(image_1..n)
feature_video(video_1..n) / base_video(base_1)
element(element_1..n, element_id)
voice(voice_1..n, voice_id)
```

单帧 → `first_frame`；两帧 → `first_frame` + `last_frame`；多帧 → 中间为 `middle_frame`。
所有条目都带唯一 `id`（Kling 要求多张 middle/refer 时必须）。

### 6.3 Prompt 增强（仅 Kling adapter）

- 负向词：`\n\nAvoid: <negativePrompt>`。
- 参考素材图例：`\n\n参考素材：@image_1=角色「林萧」形象图；@video_1=参考视频 1；…`。
- 关键帧不额外加图例（first/middle/last 已表达顺序）。

### 6.4 settings

- `duration`：clamp `[3, 30]`。
- `resolution`：`480p→720p`、`720p→720p`、`1080p→1080p`、`4k→1080p`。
- `aspect_ratio`：
  - text-to-video：最近比例（21:9 / 16:9 / 9:16 / 1:1）。
  - image-to-video：不传（由关键帧推导）。
  - omni：`aspectRatioExplicit` 为 true 或没有关键帧 → 最近比例；否则 `adaptive`。
- `options.watermark_info.enabled = options.watermark ?? false`。
- 音频为原生能力，`options.audio` 忽略。

### 6.5 提交 / 轮询 / 下载

- 提交：`Authorization: Bearer <API_KEY>`；响应 `{ code, message, request_id, data: { id } }`。
- `code !== 0` 或缺少 `data.id` → `PROVIDER_ERROR`。
- 轮询：`GET /tasks?task_ids=<id>`；`code !== 0` → `PROVIDER_ERROR`。
- 状态：`submitted`/`processing` → pending；`succeeded`/`succeed` → 下载 `outputs[]` 中
  `type === 'video'` 的 `url`；`failed` → `PROVIDER_ERROR`（带 message）。
- `outputs[].duration` 是字符串秒数，转 `durationMs`。
- 结果 URL 30 天有效，但仍在轮询成功时立即下载。

## 7. 配置与注册

- `KLING_API_KEY`：启用 `kling-video`。
- `KLING_VIDEO_BASE_URL`：默认 `https://api-beijing.klingai.com`；海外可设
  `https://api-singapore.klingai.com`。
- `createVideoGenProvidersFromEnv` 移除视频侧的 `DASHSCOPE_API_KEY` 分支；图片侧使用官方 Kling Image 3.0 Omni。
- `VIDEO_GEN_PROVIDER_IDS` 常量集中声明合法 id，替换 service 内的硬编码白名单。
- `ULTRA_MODELS['kling-video']` 保持 `undefined`。

## 8. UI

- `VideoGenProviderDto.capabilities` 增加可选上限（透传）。
- `VideoGenJobRequest` 增加新持久化字段类型。
- ProductionView 的开拍节点：除 `keyframeDegraded` 外，新增 `keyframesTruncated` 提示
  「关键帧超过上限，已保留前 N 张与最后一张」。
- `VideoGenDialog` 不需要新增复杂控件；参考图自动拼接由服务端完成。若后续需要手动关闭，
  通过 body `autoReferences: false`。

## 9. 错误处理

- 参数问题 → `VideoGenError('INVALID_REQUEST', ...)`，HTTP 400 `INVALID_BODY`。
- provider 返回错误 / 下载失败 → `PROVIDER_ERROR`，HTTP 502。
- 未配置 key → `PROVIDER_NOT_CONFIGURED`，HTTP 400。
- 所有错误消息必须带 provider id 与具体字段，避免「静默降级」。

## 10. 测试

- **map**：新分辨率表（含 4k→1080p、480p→720p）。
- **kling adapter**：三种 endpoint、关键帧 first/middle/last、Omni contents 顺序与 id、
  prompt 图例、负向词、resolution/ratio/duration、watermark、`code!=0`、轮询状态、下载、
  duration 字符串解析、缺 URL 报错。
- **service**：显式关键帧、timeline 推导、超上限截断、provider 不支持时降级、自动参考图
  （标签/去重/排除关键帧）、显式参考图覆盖 auto、参考视频/主体/音色上限、workspace 隔离、
  mime 校验、持久化字段。
- **registry**：`KLING_API_KEY` 启用 `kling-video` 和官方图片 `kling`；`DASHSCOPE_API_KEY` 不再启用视频/图片；
  `VIDEO_GEN_DEFAULT_PROVIDER` 行为不变。
- **web**：api 类型编译；ProductionView `keyframesTruncated` 提示。
- 全量：`npx vitest run`（server + web）+ `npx tsc -b`（或仓库既有 typecheck 脚本）。

## 11. 风险与限制

- **破坏性变更**：仅配 `DASHSCOPE_API_KEY` 的部署会失去视频生成，需要新增 `KLING_API_KEY`。
- **自动参考图默认开启**：Kling 4 的 roll 任务会从 brief 自动带角色/场景参考图并走 Omni
  endpoint；成本与结果可能变化，可用 `autoReferences: false` 关闭。
- **关键帧截断**：超过 10 张时保留前 9 + 最后一张，可能丢失中段节奏；UI 必须明示。
- **本地/NAT 部署**：参考图可退回 Kling 的 Base64 内联（无需公网）；参考视频/音色仍需公开 URL，需要 `VIDEO_GEN_PUBLIC_BASE_URL`。
- **主体/音色无管理**：只能使用 Kling 控制台/API 预先创建的 ID，错误由 provider 返回。
- **未来 Seedance**：新增 adapter 并声明 capabilities 即可；若其语义与
  `subjects/voices` 不同，映射在 adapter 内完成，不改 service。
