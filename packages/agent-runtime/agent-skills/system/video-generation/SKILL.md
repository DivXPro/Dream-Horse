---
name: video-generation
description: Use when planning, normalizing, or submitting a DreamHorse video generation task. Covers creative prompt normalization, structured materials, shot timelines, reference purposes/scopes, and the one-submit task contract shared by all video providers.
metadata:
  version: "1.1.0"
---

# 视频生成(通用层)

本 Skill 只描述跨 Provider 共用的提交规则。具体模型字段、引用语法和素材限制见各 Provider Skill(如 `kling-video`)。

## 工作流

1. 读取本次整卷提示词、镜头时间轴、角色/布景/道具资料。需要时先调用 `list_characters` / `list_sets` / `list_props`。
2. 用 `load_agent_skill` 加载 `video-prompt-writing` 整理创作内容。
3. 为每个引用素材写明**用途**与**作用范围**,例如「角色定妆照:服装与发型,全片」「布景堪景图:空间与光线,本场」。
4. 只调用一次 `submit_video_job`。实体 id、造型意图与素材用途都通过该工具提交;不要自行拼接 Provider JSON。

画幅、分辨率、时长和 seed 等模型参数由原请求注入。按任务指定的造型和素材绑定提交，同一角色不要重复绑定为主体和普通参考图。

## 降级约定

- 角色主体未就绪、注册失败或素材不足时,允许降级为普通参考图;必须在任务说明中写明原因,不能假装已使用主体。
- Agent 不可用或超时时,由模板 Composer 生成安全草稿;不得因为超时再次提交第二个任务。
- 只自动绑定已成功的角色默认音色,不自动创建音色。

## 参考

- [完整工作流与素材规则](references/workflow.md)
- 具体模型规则见各 Provider Skill：`kling-video`、`seedance-video`。
