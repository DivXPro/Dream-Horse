---
name: video-generation
description: Use when planning, normalizing, or submitting a DreamHorse video generation task. Covers creative prompt normalization, structured materials, shot timelines, reference purposes/scopes, and the one-submit task contract shared by all video providers.
metadata:
  version: "1.0.0"
---

# 视频生成(通用层)

本 Skill 只描述与 Provider 无关的创作与提交规则。具体模型字段、引用语法和素材限制见各 Provider Skill(如 `kling-video`)。

## 工作流

1. 读取本次整卷提示词、镜头时间轴、角色/布景/道具资料。需要时先调用 `list_characters` / `list_sets` / `list_props`。
2. 识别创作意图:动作、情绪、运镜、景别、节奏、画幅。不要新增剧本中不存在的事件或角色。
3. 把用户输入整理成**规范化创作提示词**:保留角色姓名、外观与造型要点;把含混指代改为明确实体;保留时间轴顺序与每镜时长。
4. 为每个引用素材写明**用途**与**作用范围**,例如「角色定妆照:服装与发型,全片」「布景堪景图:空间与光线,本场」。
5. 只调用一次 `submit_video_job`。实体 id、造型意图与素材用途都通过该工具提交;不要自行拼接 Provider JSON。

## 提示词结构

- 主体:角色姓名 + 已登记造型;同一角色不要同时以主体和普通参考图重复绑定。
- 场景:布景名 + 光线/时间/天气中明确出现的部分。
- 美术风格:仅沿用已选定或用户明确指定的风格。未指定时省略，不从题材、分镜或参考图推断画风，也不擅自把参考素材标为风格参考。
- 镜头:景别、机位、运镜、焦距,按时间轴顺序排列。
- 素材:每条参考素材都说明用途与作用范围;没有用途的素材不要提交。
- 约束:不写模型参数(分辨率、时长、seed),这些由梦马从原请求注入。

## 降级约定

- 角色主体未就绪、注册失败或素材不足时,允许降级为普通参考图;必须在任务说明中写明原因,不能假装已使用主体。
- Agent 不可用或超时时,由模板 Composer 生成安全草稿;不得因为超时再次提交第二个任务。
- 只自动绑定已成功的角色默认音色,不自动创建音色。

## 参考

- [完整工作流与素材规则](references/workflow.md)
- 具体模型规则见各 Provider Skill：`kling-video`、`seedance-video`。
