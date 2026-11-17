---
name: kling-video
description: Use when creating Kling 4.0 video prompts or binding Kling subjects, images, videos and voices. Covers Omni reference syntax (@element_n, @image_n, @video_n, numeric voice slots), material limits, model differences, audio rules and the official Kling 4.0 API contract.
metadata:
  version: "1.0.0"
---

# Kling 4.0 视频

依据 Kling AI Skill `2.0.3` 与官方 API 文档整理;只保留 DreamLoom 生成链路需要的规则。官方升级时单独更新本 Skill。

## 引用语法

- 人物主体:`@element_1`、`@element_2`……按提交顺序稳定编号。
- 参考图:`@image_1`……只对应 Omni 的 `refer_image`;关键帧不算参考图。
- 参考视频:`@video_1`……待编辑视频固定为 `@base_1`。
- 音色:使用 `contents[].id = "1"`/`"2"`/`"3"` 与提示词 `@1`/`@2`/`@3`。**不要**生成 `voice_1` 或 `@voice_1`。

编号由编译器统一下发;同一任务内不得重复编号。已有合法引用原样保留,未知引用必须报错而不是猜测。

## 素材要求

- 主体图片:1 张 `frontal_image` + 1–3 张 `refer_images`,合计 2–4 张。
- 三视图整张拼图只算一个素材,不能拆成三个角度。
- 每个素材在提示词中说明用途与作用范围(身份/服装/场景/运镜/对白)。
- 名称替换采用最长名称优先;无法唯一识别的名称与任意代词交给 Agent 判断,编译器不做语义推断。

## Omni 限制(4.0)

- 主体 ≤ 7,音色 ≤ 3,参考图 ≤ 10,参考视频 ≤ 5,总素材 ≤ 15。
- 关键帧可与其他参考混用;数组顺序决定帧角色(首帧/中间帧/尾帧)。
- 音频只通过音色槽位绑定;不支持任意参考音频时不要伪造 `reference_audio`。

## 模型差异

- `kling-4.0-flash` 为 Standard,`kling-4.0` 为 Pro;两者能力字段一致,按请求所选模型提交。
- 结果 URL 有效期有限,由服务端立即下载并落对象存储。

## 参考

- [Omni 4.0 请求规则](references/omni-4.md)
- [主体与音色管理](references/subjects.md)

官方来源:

- Kling AI Skill 2.0.3: https://clawhub.ai/klingai-dev/skills/klingai
- 主体管理: https://klingai.com/document-api/api/video/4-0/elements.md
- 音色管理: https://klingai.com/document-api/api/video/4-0/voice-customization.md
- 全能参考生视频: https://klingai.com/document-api/api/video/4-0/video-omni.md
