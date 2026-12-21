# Kling 4.0 Omni 请求规则

## 端点

- 有任意 Omni 素材:`POST /omni-video/{model}`
- 只有关键帧:`POST /image-to-video/{model}`
- 纯文本:`POST /text-to-video/{model}`
- 查询:`GET /tasks?task_ids=...`

## contents

`contents[].url` 可为公网 URL 或原始 Base64；服务端对 Kling 的参考图、首尾帧和参考视频始终优先内联 Base64。

```json
[
  { "type": "prompt", "text": "……@element_1……@1……" },
  { "type": "first_frame", "url": "https://…", "id": "kf_1" },
  { "type": "refer_image", "url": "https://…", "id": "image_1" },
  { "type": "feature_video", "url": "https://…", "id": "video_1" },
  { "type": "base_video", "url": "https://…", "id": "base_1" },
  { "type": "element", "element_id": "el_…", "id": "element_1" },
  { "type": "voice", "voice_id": "vc_…", "id": "1" }
]
```

## 顺序与角色

- 关键帧数组顺序即时间顺序:首帧、若干中间帧、尾帧。
- 参考图编号只统计 `refer_image`,与关键帧互不占用编号。
- 视频编号只统计 `feature_video`;`base_video` 固定 `base_1`。
- 音色编号使用数字字符串,与提示词 `@1`–`@3` 一一对应。

## settings

- `resolution`、`duration` 由梦马规范化;`aspect_ratio` 在显式画幅或纯文本时使用具体比例,关键帧 + 自适应时用 `adaptive`。
- `watermark_info.enabled` 默认 false。
