---
name: video-generation
description: Use when planning, normalizing, or submitting a DreamHorse video generation task. Covers creative prompt normalization, structured materials, shot timelines, reference purposes/scopes, and the one-submit task contract shared by all video providers.
metadata:
  version: "1.5.0"
---

# 视频生成(通用层)

本 Skill 只描述跨 Provider 共用的提交规则。具体模型字段、引用语法和素材限制见各 Provider Skill(如 `kling-video`)。

## 工作流

1. 读取本次整卷提示词、镜头时间轴、角色/布景/道具资料。需要时先调用 `list_characters` / `list_sets` / `list_props`。制片镜头描述随 `timeline[].text` 传递。启用自动配时时，这些文字仍保留明确的对白与反应时间。
2. 用 `load_agent_skill` 加载 `video-prompt-writing` 整理创作内容。继承叙事任务、新信息、对白和反应的时间、段末可见状态，把它们写进创作提示词的对应镜头。
3. 为每个引用素材写明**用途**与**作用范围**,例如「角色定妆照(三视图):服装与发型,全片」「布景堪景图:空间与光线,本场」。
4. 只调用一次 `submit_video_job`。实体 id、造型意图与素材用途都通过该工具提交;不要自行拼接 Provider JSON。

画幅、分辨率、时长和 seed 等模型参数由原请求注入。按任务指定的造型和素材绑定提交，同一角色不要重复绑定为主体和普通参考图。

## 一镜到底的多帧参考

- 剧本分镜从 `get_shots_by_scene` 读取成图。制片镜头从 `get_production_rolls_by_scene` 读取当前起幅 `openingImageAssetId`，保留用户在 3D 截图与成图之间的选择。多张分镜图约束同一个连续镜头时，按 `orderedFrameAssetIds` 的「起幅 → 中间状态 → 落幅」顺序使用，保留回到起幅构图的落幅。避免重复绑定为普通外观参考。
- 每张参考必须是干净的满画幅单帧。发现宫格、分屏、拼贴、多时刻叠画或带运镜箭头的草图时，先取得对应的干净单帧。提示词给每张图一个时间节点和画面职责，并明确同一镜头、全程无切镜。
- 用户要求直接生成单条视频时，先用 `list_video_providers` 检查模型支持的帧角色与数量。用 `create_video_job` 的 `keyframeAssetIds` 按顺序传入支持的多关键帧。超出上限时优先保留起幅、落幅及关键变化最大的中间帧。
- 只支持首尾帧时，用 `referenceAssetIds` 按起幅、落幅传入。只支持首帧时只传起幅。各级降级均将未绑定节点写成提示词里的动作与时间锚点，并告知用户实际使用了哪些帧。如果模型无法使用任何帧，或用户要求所有图片参与约束而当前模型无法满足，先说明限制，再由用户决定是否接受降级。
- 整卷任务的 `submit_video_job` 仍使用原请求传入的帧和时间轴，在提示词中解释这些帧的作用。

## 降级约定

- 角色主体未就绪、注册失败或素材不足时,允许降级为普通参考图;必须在任务说明中写明原因,不能假装已使用主体。
- Agent 不可用或超时时,由模板 Composer 生成安全草稿;不得因为超时再次提交第二个任务。
- 只自动绑定已成功的角色默认音色,不自动创建音色。

## 参考

- [完整工作流与素材规则](references/workflow.md)
- 具体模型规则见各 Provider Skill：`kling-video`、`seedance-video`。
