---
name: seedance-video
description: Use when writing or tuning Seedance 2.5 / Draft / 2.5 flash video prompts, mapping multiple character images and voice audios, or planning Seedance edit, extend, first/last-frame, keyframe, storyboard and white-model tasks. Covers reference numbering, one-character-one-voice binding, material responsibility, prompt structure and the 2.5 API contract.
metadata:
  version: "1.0.0"
---

# Seedance 2.5 视频

依据火山方舟 Seedance 2.5 提示词指南与创建视频任务 API 整理（2026-11）。

## 适用边界

- 用于 Seedance 2.5 / Draft / 2.5 flash 的提示词编写、素材映射、编辑、延长、首尾帧、关键帧、宫格分镜和白模参考。
- 不要用于 Seedance 2.0：2.0 是 15 秒上限、9 张图、3 段音频，规则不同。
- 本 Skill 只决定提示词与素材职责；实际编号、素材顺序和 API 字段由服务端编译器统一下发。

## 引用语法

- 参考图：`@图片1`、`@图片2`……
- 参考视频：`@视频1`、`@视频2`……
- 参考音频：`@音频1`、`@音频2`……
- 编号只统计对应媒体类型，图片、视频、音频各自从 1 开始。
- 编号由提交顺序决定。Agent 不得新增、改写或猜测编号；只能用系统给出的编号。

## 角色与音色

- 产品规则是一个角色一个默认音色：`characters.voiceResourceId`。
- 同一角色的多张图片保持连续编号，例如 `@图片1-2 = 角色「林萧」`。
- 同一音色被多个角色共享时，音频只提交一次，但提示词要写明多个归属。
- 不要为一个角色同时绑定主体和普通参考图；Seedance 没有 Kling `element_id`，直接使用参考图。

## 参考素材映射

服务端会在叙事正文后追加不可变的映射块，例如：

```text
【参考素材映射】
角色「林萧」：@图片1-2 为外观；@音频1 为音色。
角色「顾里」：@图片3 为外观；@音频2 为音色。
布景「旧货码头」：@图片4 为布景空间。
要求：每个角色只使用其对应的图片与音色，不得互换外观、服装或音色。
```

规则：

- 不同角色必须逐条绑定，不能用「角色A和角色B参考@图片1、@图片2」这种范围句。
- 只使用与当前故事相关的素材；未使用的素材写进 `【未采用素材】`。
- 参考视频只继承明确要求的动作、运镜、节奏或声音，不默认继承角色身份和服装。
- 文字台词与参考音频冲突时，以文字决定台词，音频只提供音色、口音、语速和情绪。

## 提示词结构

```text
【生成目标】主体 + 场景 + 事件
【事件脚本】按镜头或时间戳描述画面、动作、表情、景别、机位、运镜
【台词与声音】说话人、台词、音色、环境音、音效、BGM 策略
【保持一致】角色身份、服装、道具归属、空间方向、声音关系
```

- 简单任务可以合并段落，不必强行填满模板。
- 仅在已选择或用户明确指定美术风格时，将该风格加进生成目标。其余情况省略，不从题材或参考素材推断画风。
- 中文建议不超过 500 字；信息过多时优先保留主体、事件顺序和素材职责。
- 不写画幅、分辨率、时长、seed 等参数，这些由接口注入。
- 默认明确「不要字幕」；需要字幕时单独说明。
- 负向控制可写「不要 BGM，只保留人声和环境音」「不要任何声音」等。

## 任务类型

- 普通生成：`omni_reference_task_type=reference`，画幅和时长可自定义。
- 样片 Draft：请求体传 `draft=true`，分辨率固定为 `480p`。
- 编辑：必须以一条视频为唯一母版，`ratio=adaptive`、`duration=-1`，建议 `output_format=mov`。
- 延长：明确向前或向后延长，`ratio=adaptive`，建议 `output_format=mov`。
- 首帧/首尾帧：`role=first_frame` / `last_frame`，与全模态参考互斥，`ratio=adaptive`。

## 素材上限

| 项目 | Seedance 2.5 | 2.5 flash |
| --- | --- | --- |
| 图片 | 30 | 10 |
| 视频 | 10 | 5 |
| 音频 | 10 | 5 |
| 合计 | 50 | 20 |

- 单张图片 < 30 MB，单段音频 ≤ 15 MB，请求体 ≤ 64 MB。
- 音频格式仅 wav / mp3；单段 2–30 秒，全部音频总时长 ≤ 30 秒。
- 大文件优先公网 URL，不要用 Base64。

## 提交前自检

- 每个角色是否恰好绑定一组图片和一段音色。
- 是否存在不存在的 `@图片N` / `@视频N` / `@音频N`。
- 是否有两个角色共用同一张图片、或同一角色被拆成两个主体。
- 首尾帧是否与参考素材混用。
- 编辑/延长是否设置了正确的 task type、adaptive 画幅和 mov 输出。
- 是否误写了画幅、分辨率、时长、seed 等参数。

## 分辨率

- Seedance 2.5：`480p` / `720p` / `1080p` / `4k`。
- Seedance 2.5 Draft：仅 `480p`。
- Seedance 2.5 Flash：`480p` / `720p`。

## 参考

- [完整提示词契约](references/prompt-contract.md)
- [编辑与延长](references/edit-extend.md)

官方来源：

- 提示词指南：https://docs.volcengine.com/docs/ark/seedance-2-5-prompt-guide?lang=zh
- 创建视频任务：https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh
