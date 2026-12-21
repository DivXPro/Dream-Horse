# Laper 功能与数据结构参考

> 调研日期：2026-08-06  
> 入口：已登录项目的 `…/project/{projectId}/{episodeKey}/script` 页面。  
> 目的：为 DreamHorse 复刻类似 SaaS 时提供产品边界、领域模型和实现优先级参考。

## 结论

Laper 是一个以 **剧本为单一事实来源** 的 AI 影视创作与轻制片系统。它把文本创作、结构化拆解、创作资产管理、AI 协作和生成式制片放进同一项目中：剧本解析/编辑会产出场次、角色、地点等结构化资产；场次又是分镜、胶片、图片和视频的上游输入。

建议复刻时不要从“AI 聊天”或“视频生成”切入，而是先建立项目、剧集、剧本文档、场次和资产之间可靠的关系与版本机制。AI 应写入可审阅的草稿或任务结果，用户确认后才修改主数据。

## 已验证的功能地图

| 区域 | 已观察到的能力 | 对应核心实体 |
| --- | --- | --- |
| 项目与剧集 | 项目名称/描述、添加剧集、单集项目、协作成员、分享、项目统计 | `project`、`episode`、`membership` |
| 编剧 | 剧本、大纲、节拍、分镜、场次五个视图；大纲为富文本/Markdown 编辑器，可导出 | `script_document`、`outline_document`、`beat`、`storyboard`、`scene` |
| 剧本格式 | 好莱坞/亚洲排版、场号开关、编号模式、起始场号、跳过 I/O、左右场号、OMITTED 文案、极简呈现 | `script_format_config` |
| 角色 | 角色总览、关系图谱、选角；新建、编辑、上传形象、AI 生成形象；显示出场次和台词数 | `character`、`character_relation`、`character_image`、`casting` |
| 地点 | 场景地点、关系图谱、堪景表；地点分组、创建、编辑、AI 生成地点图；显示关联场次与角色数 | `location`、`location_group`、`location_image` |
| 道具 | 道具总览、道具清单、手动创建 | `prop`、`scene_prop` |
| 世界观 | 自定义设定字段、排序、官方模板（短剧/故事片） | `worldbuilding_setting`、`world_template`、`world_template_field` |
| 知识 | 全部文件/聊天附件、直接上传、文件列表 | `knowledge_file`、`chat_attachment`、`knowledge_chunk` |
| AI 顾问 | 按剧集/电影分类的官方顾问模板，可“聘请”；覆盖剧本医生、短剧、救猫咪、英雄之旅、商业电影、非线性叙事 | `advisor_template`、`project_advisor`、`advisor_session` |
| 游乐场 | 模板化任务：电影海报、选角海报、概念预告片、剧本片段演绎、大导演圆桌、剧本围读；生成与任务队列 | `creative_task`、`generation_job`、`generated_asset` |
| 制片 | 场次与胶片视图；场次可打开/编辑/查看剧本片段/自动分配胶片；场景图、分镜图、成片可下载 | `production_config`、`film_roll`、`shot`、`asset` |
| 制片设置与计费 | 画幅（16:9/9:16）、类型（剧情/广告）、摄影风格（学院派/手持）、美术风格库、制作水平、清晰度、积分估算；按月 AI 对话次数限额 | `visual_style`、`production_config`、`credit_quote`、`usage_ledger`、`subscription` |

## 主工作流

```mermaid
flowchart LR
  P[项目] --> E[剧集]
  E --> W[剧本与大纲]
  W --> S[场次解析/编辑]
  S --> C[角色]
  S --> L[地点]
  S --> R[道具]
  W --> B[节拍]
  S --> SB[分镜]
  S --> F[胶片与镜头]
  C --> A[角色形象资产]
  L --> A2[场景资产]
  SB --> A3[分镜资产]
  F --> V[成片视频]
  K[世界观/知识库/顾问] -. 作为上下文 .-> W
  K -. 作为上下文 .-> S
  K -. 作为上下文 .-> F
```

典型使用顺序是：创建项目与剧集 → 撰写大纲/剧本 → 编辑或确认自动拆出的场次、角色、地点 → 补充世界观与知识 → 生成角色/场景/分镜资产 → 配置制片风格与质量 → 场次分配胶片、生成镜头与成片。

## 推荐领域模型

以下字段是根据可见 UI 推断出的 **实现建议**，不是对 Laper 私有接口或数据库的声明。

### 内容与结构

```text
Project 1---* Episode 1---* ScriptDocument
Episode 1---* Scene 1---* DialogueLine
Episode 1---* Beat
Episode 1---* Storyboard 1---* Shot
Scene *---* Character       (scene_character)
Scene *---1 Location
Scene *---* Prop            (scene_prop)
Project 1---* WorldbuildingSetting
Project 1---* KnowledgeFile 1---* KnowledgeChunk
Character *---* Character    (character_relation)
```

建议字段：

| 实体 | 最小字段 |
| --- | --- |
| `project` | `id`, `owner_id`, `name`, `description`, `status`, `created_at`, `updated_at` |
| `episode` | `id`, `project_id`, `sort_order`, `code`, `title`, `synopsis`, `status` |
| `script_document` | `id`, `episode_id`, `format`, `content_json`, `plain_text`, `version`, `updated_by` |
| `scene` | `id`, `episode_id`, `script_block_id?`, `scene_no`, `heading`, `int_ext`, `time_of_day`, `location_id?`, `summary`, `sort_order`, `status` |
| `dialogue_line` | `id`, `scene_id`, `character_id?`, `parenthetical`, `content`, `sort_order` |
| `character` | `id`, `project_id`, `name`, `bio`, `attributes_json`, `importance`, `avatar_asset_id?` |
| `location` | `id`, `project_id`, `group_id?`, `name`, `description`, `int_ext_default?`, `image_asset_id?` |
| `prop` | `id`, `project_id`, `name`, `description`, `category`, `image_asset_id?` |
| `beat` | `id`, `episode_id`, `title`, `content`, `sort_order`, `scene_id?` |
| `storyboard` / `shot` | `id`, `episode_id`/`storyboard_id`, `scene_id`, `shot_no`, `prompt`, `camera_json`, `duration_ms?`, `asset_id?` |

### AI、生成与资产

所有耗时生成都应异步化，统一为任务，避免把具体模型耦合进业务表。

```text
CreativeTask 1---* GenerationJob 1---* GeneratedAsset
Project 1---* AdvisorSession 1---* AdvisorMessage
Project 1---* UsageLedger
```

| 实体 | 最小字段 |
| --- | --- |
| `creative_task` | `id`, `project_id`, `episode_id?`, `type`, `input_refs_json`, `prompt`, `status`, `created_by` |
| `generation_job` | `id`, `task_id`, `provider`, `model`, `request_json`, `status`, `progress`, `error_code`, `started_at`, `finished_at` |
| `asset` | `id`, `project_id`, `type`, `storage_key`, `mime_type`, `width?`, `height?`, `duration_ms?`, `metadata_json`, `source_job_id?` |
| `advisor_template` | `id`, `category`, `name`, `description`, `system_prompt_version`, `is_official` |
| `project_advisor` | `id`, `project_id`, `advisor_template_id`, `status`, `hired_at` |
| `usage_ledger` | `id`, `project_id`, `user_id`, `kind`, `quantity`, `unit`, `reference_id`, `occurred_at` |

### 制片配置

`production_config` 应独立于剧本文档：`episode_id`, `aspect_ratio`, `production_type`, `cinematography_style`, `visual_style_id`, `quality_tier`, `resolution`, `locked_at`。一旦开始生成镜头/成片，锁定会影响全片的画幅、风格和提示词版本，以保证资产一致性和可追溯性。

## 产品实现要点

1. **实体引用而非文本猜测。** 剧本中角色、地点、道具的关联要保留稳定 ID；统计数来自关联表，不能每次只靠正则从文本重算。
2. **解析结果可回滚。** 用户既能手动维护，也能让 AI 重抽取。建议有 `extraction_run`、置信度和“采纳/忽略/覆盖”状态。
3. **文档要版本化。** 剧本与大纲应以结构化 JSON（如 ProseMirror/Tiptap）保存，同时保留纯文本索引；发布/导出与 AI 生成绑定指定版本。
4. **生成任务必须可恢复。** 状态建议为 `queued → running → succeeded | failed | cancelled`，有幂等键、成本预估、重试策略和资产归档。
5. **知识库采用 RAG 管线。** 上传后抽取文本、分块、嵌入、记录来源与权限；AI 顾问和生成任务使用显式检索上下文。
6. **权限分层。** 至少 `owner/editor/commenter/viewer`；评论应可挂到项目、文档区块、场次、资产、任务。
7. **计费账本独立。** 对话次数、积分、视频生成成本分项落账，不把套餐余额直接写死在项目里。

## MVP 切分建议

| 阶段 | 范围 | 验收重点 |
| --- | --- | --- |
| P0：创作内核 | 项目、剧集、大纲、剧本、场次、角色、地点、统计、导出 | 剧本修改后场次/角色/地点可正确维护 |
| P1：协作与上下文 | 世界观模板、文件知识库、评论、成员与分享、AI 顾问 | AI 回答能够引用项目上下文；权限隔离正确 |
| P2：可视化制片 | 分镜、角色/地点图片生成、生产配置、任务队列、资产库 | 任务可靠、风格一致、资产可追溯 |
| P3：视频生产 | 胶片、镜头编排、视频生成、下载、积分计费 | 任务可恢复，成本与输出可审计 |

## 本次调研的边界

- 已通过已登录界面进行只读观察，未修改项目内容、未创建任务、未触发 AI 生成、未购买或订阅。
- 页面明确展示了上述功能及部分字段；数据库列名、具体 API、模型提供商、解析规则与异步队列实现均未公开验证，因此文中标记为“推荐”的内容是复刻设计，不应视为原产品内部实现。
- 观察到当前订阅 UI 为按月 AI 对话次数计量，同时制片界面为积分成本估算；是否还有其他计费维度需后续以实际任务和账单页验证。
