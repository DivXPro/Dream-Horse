# Kling 主体与音色

## 主体注册

- 创建:`POST /v1/general/advanced-custom-elements`,返回 `task_id`。
- 查询:`GET /v1/general/advanced-custom-elements/{taskId}`,成功后取 `task_result.elements[0].element_id`。
- 图片主体:`element_image_list.frontal_image` + `refer_images[]`,总计 2–4 张。
- 视频主体:`reference_type = video_refer` + `element_video_list.refer_videos[]`。

## 音色

- 创建:`POST /v1/general/custom-voices`,返回 `task_id`。
- 查询:`GET /v1/general/custom-voices/{taskId}`,成功后取 `task_result.voices[0].voice_id`。
- 只有已成功的默认音色可自动绑定;本期不自动创建音色。

## DreamLoom 侧约束

- 保存角色/造型/图片不注册主体;首次开拍才按内容指纹注册。
- 指纹只包含身份图与造型图及其顺序,不含姓名、简介、职业、音色。
- Provider Key、区域或端点变化会使历史主体失效;新指纹自动注册新主体。
- 注册失败进入冷却;手动重试或下一次生成在冷却结束后再次尝试。
