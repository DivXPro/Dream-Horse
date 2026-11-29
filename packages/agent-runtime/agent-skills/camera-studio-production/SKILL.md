---
name: camera-studio-production
description: 当任务涉及梦马 3D 摄影棚的布景、内置模型和姿势、人物走位与动画、机位取景、漫画模式、中间帧截图，或摄影棚与制片胶片的挂接和素材回存时使用。
metadata:
  version: '1.3.0'
---

# 3D 摄影棚

先确认要操作的 **3D 场景**、素材来源、最终机位或交付形式。已有场景先查看，收到仅使用系统内置资源的要求时，从摄影棚资源库选模型、姿势和动作，缺项可用内置基础几何体搭建并说明替代。

## 按任务加载参考

- 搭建或修改场景、摆角色和道具、调整构图时，读[布景与机位](references/scene-layout.md)。
- 人物动画、漫画渲染、截图或导出验收时，读[动画与画面验收](references/animation-review.md)。动画验收要看实际画面中的**动作中间帧**，尤其是用户反馈异常的时间段。

## 当前工具能力

以本轮实际提供的工具和输入参数为准。连接到摄影棚的聊天可以查看当前场景、选中对象、模型、路径、机位和时间轴，搜索模型、动作和路径预设，在场景中放置和调整模型或基本几何体，编辑人物的路径与动作，以及调整机位。胶片挂接和静帧或视频导出由桌面 Agent Chat 提供。

1. 操作当前布景台时先调用 `inspect_camera_studio`。用户说「画面的人」时，优先根据当前选中的角色或明确的角色名称选择。如果场景中只有一个可识别的人物，可直接使用其模型 ID。多个候选均符合时，请用户指定。
2. 用 `list_camera_studio_resources` 确认资源 ID。对内置英文动作名可按 `walk`、`in place` 等词搜索。用 `edit_camera_studio_stage` 放置模型、变换对象或编辑人物，以查看结果的 `revision` 作为第一次修改的 `expectedRevision`。后续编辑按顺序逐条执行，每次用上一条回执的 `revision`。场景版本冲突时重新查看，检查已完成的修改，再处理待完成的步骤。

视觉验收用 `preview_camera_studio_frames` 从指定或当前机位获取实际画面。这个工具只在支持图片输入的桌面聊天中提供。按时间戳检查渲染帧，再用工具回执确认编辑和导出结果。用户明确要求导出时再保存成文件或回存胶片。

## 已有场景与制片胶片

1. 确认目标胶片。用户说「当前胶片」时使用聊天上下文中的 `rollId`。按场次查找胶片时调用 `get_production_rolls_by_scene`，这里的 `sceneId` 是剧本场次 ID。多个候选都符合时，向用户确认。
2. 调用 `list_camera_studio_scenes`，从当前剧目的名单确认已有摄影棚。用返回的 **3D 场景 ID** 和目标 `rollId` 调用 `open_camera_studio_for_roll`。收到打开回执后再操作编辑器。用相同的场景和胶片重试时会复用现有挂接。
3. 调用 `inspect_camera_studio` 确认机位 ID 和 `revision`。用 `add_camera_studio_camera` 新建机位，或用 `update_camera_studio_camera` 调整已有机位并传入 `expectedRevision`。位置是世界坐标，旋转是 XYZ 欧拉角，单位为弧度。版本冲突后重新查看再调整。用户要求切换视图时调用 `activate_camera_studio_camera`。仅调整当前场景机位时可从这一步开始。
4. 用户要求把成果回存制片时，调用 `export_camera_studio_still` 或 `export_camera_studio_video`，显式传入打开回执中的 `sceneId` 和 `rollId`，可同时指定 `cameraId`。如果用户要求保存到本地文件，则省略 `rollId`，由用户在桌面对话框选择位置。
5. 看到 `status: saved` 和 `production.rollId`、`production.nodeId` 后才能报告已添加到胶片。看到 `PRODUCTION_DESTINATION_UNAVAILABLE` 时重新确认场景和胶片的关系。检查用的静帧单独处理，用户要求加入胶片时再回存。
