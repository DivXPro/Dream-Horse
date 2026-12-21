# Kling 4.0 Omni request rules

## Endpoints

- Any Omni material: `POST /omni-video/{model}`
- Keyframes only: `POST /image-to-video/{model}`
- Text only: `POST /text-to-video/{model}`
- Poll: `GET /tasks?task_ids=...`

## contents

```json
[
  { "type": "prompt", "text": "…@element_1…@1…" },
  { "type": "first_frame", "url": "https://…", "id": "kf_1" },
  { "type": "refer_image", "url": "https://…", "id": "image_1" },
  { "type": "feature_video", "url": "https://…", "id": "video_1" },
  { "type": "base_video", "url": "https://…", "id": "base_1" },
  { "type": "element", "element_id": "el_…", "id": "element_1" },
  { "type": "voice", "voice_id": "vc_…", "id": "1" }
]
```

## Order and roles

- Keyframe array order is temporal: first, middle(s), last.
- Reference image numbering counts only `refer_image`; keyframes do not consume those slots.
- Video numbering counts only `feature_video`; `base_video` is always `base_1`.
- Voice ids are numeric strings matching prompt `@1`–`@3`.

## settings

- `resolution` and `duration` are normalized by DreamHorse. Use a concrete `aspect_ratio` for text or explicit ratios, and `adaptive` for keyframes with adaptive framing.
- `watermark_info.enabled` defaults to false.
