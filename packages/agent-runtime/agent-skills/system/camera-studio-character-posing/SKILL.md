---
name: camera-studio-character-posing
description: 当用户要求在梦马 3D 编辑台摆放或修改人体姿势时使用，包括套用姿势预设、调整指定帧的重心与四肢、抬手或转头、坐下或跪姿、让手脚接触道具或地面、按参考图摆姿势。走位、连续动作和机位编排另用 camera-studio-production。
metadata:
  version: '1.5.2'
  localizations:
    en:
      name: 3D Character Posing
      description: Pose a rigged character in DreamLoom Camera Studio using compatible presets, local or full-body IK, or a reference image. Requires Camera Studio pose tools.
    zh-CN:
      name: 3D 人物摆姿势
      description: 在梦马 3D 摄影棚中用兼容预设、局部或全身 IK、单张参考图调整人物姿势。需要摄影棚姿势工具。
---

# 3D 人物摆姿势

场景开启双人协作时，只允许有编辑权限的用户提交静态物体绝对位置。不要接管编辑器、关闭协作、改用旧保存接口或绕到后台执行。工具提示编辑器不可用时先核实场景状态，保留用户草稿，等待用户结束协作后重新读取场景版本。

按本轮实际提供的摄影棚工具和参数操作。编辑器缺少 IK 时，可检查兼容预设或已知骨骼变换是否能满足请求，并说明受限的调整。

1. 先用 `inspect_camera_studio` 读取目标场景的 `sceneId`、`revision`、人物 `objectId` 和 `timeline`。按用户指定的人物、当前选择或场景中唯一符合条件的人物定位。仍有多个候选时确认目标。用户指定其他场景时，先用 `list_camera_studio_scenes` 和 `open_camera_studio_scene` 打开它，再查看。
2. 把要求拆成可检查的条件，例如人物的左右、朝向、视线、重心、支撑脚、手脚接触位置，以及需要保留的姿态。区分明确要求与可自由调整的细节。用户说「只抬右手」时，躯干和支撑腿也属于验收范围。明确指定时间就用该秒数，「首帧」用 `0`。`timeline.positionSeconds` 是 Agent 播放头，通常从 0 秒开始。用户指界面上的「当前帧」时，从对话或上下文获取具体秒数，仍无法定位时再确认。未指定时间的局部改姿可用 Agent 播放头，并在回执中说明帧位。确认时间在 `timeline.durationSeconds` 内。默认姿势与时间轴关键帧分别处理。
3. 选择能满足要求的操作。
   - **照照片、插画或截图摆姿势。** 写入前读[从单张参考图摆姿势](references/reference-image.md)，取得原图，先确认源图人物、可见关节和支撑关系，再据此选用下面的编辑方式。
   - **指定库姿势或相近底姿。** 用 `list_camera_studio_resources` 传 `sceneId`、`kind: "pose"`、人物 `objectId` 和可选 `query`，按回执确认兼容性与资产 ID。有 `nextOffset` 且还需查找时用它继续。用 `edit_camera_studio_stage` 的 `applyPose`，将资源 `id` 填入 `assetId`。明确设置默认姿势，或在空白场景中只需设置一个全局底姿时，省略 `timeSeconds`；指定帧时填写秒数。微调已有姿势时直接从该帧起步。
   - **局部调整或全身调整。** 读[用 IK 控制人物](references/ik-controls.md)。先在目标时刻读 `poseControls`，再用 `adjustPose` 写该帧。肢体独立微调优先用 `local`，需要重心、躯干与四肢配合时用 `fullbody`。
   - **已知精确骨骼数据或要编辑自定义默认姿势。** 读[骨骼局部变换](references/bone-transforms.md)，确认有兼容的基础姿势和所需骨骼数据，再用 `applyCustomPose`。
   - 要处理**坐姿、单膝跪姿、与道具接触或取景视线**时，读[常见姿势与验收](references/pose-recipes.md)。
   - **检查人物与座面的接触。** 暂停时间轴，用 `measure_camera_studio_seat_contact` 传入人物 `characterId`、座面模型 `seatId` 和目标 `timeSeconds`。根据 `status`、`signedDistance`、采样点和 `tolerance` 调整坐姿，再在相同时间复测并查看画面。
4. 每次用 `edit_camera_studio_stage` 提交一项操作，第一次用查看结果的 `revision` 作为 `expectedRevision`，以后用上一次写入回执的 `revision`。先完成会改变基准的预设或人物移位，再读控制点。遇到版本冲突、写入结果不明、预览失败，或回查结果仍有偏差时，读[失败恢复与停止条件](references/recovery.md)。
5. 修改默认姿势后用 `inspect_camera_studio` 核对 `defaultPose`。修改关键帧后，在同一时刻重读相关控制点或取图。用 `preview_camera_studio_frames` 的 `timesMs: [timeSeconds * 1000]` 查看最终机位，可用独立的 `view` 补一张能看清接触和重心的临时视角。一次检查一帧，换视角前记录观察。已有动作、姿势帧或手势时，按需检查相邻帧是否覆盖、穿插或变形，并保留请求范围以外的轨道和关键帧。
6. 以实际回执、控制点回读和画面为准汇报人物、帧位、完成的调整和仍有偏差的条件。预览不可用时可核对可读的控制点，并说明哪些外观或接触仍待画面验证。用户要求导出时再使用摄影棚导出流程。
