# 动画与画面验收

## 骨骼动作片段

先用 `list_camera_studio_resources` 查询 `kind: "animationTracks"` 和人物 `objectId`，读取现有轨道和片段。用 `edit_camera_studio_stage` 的 `createAnimationTrack` 新建轨道，使用回执中的 `trackId`。用 `insertAnimationClip` 指定 `objectId`、`trackId`、兼容骨架的 `assetId`、`startMs`、`sourceInMs`、`sourceOutMs` 和正整数 `repeat`。所有片段时间均为毫秒；场景结束时间为 `startMs + (sourceOutMs - sourceInMs) * repeat`。

用 `updateAnimationClip` 修改片段时间，用 `moveAnimationClip` 移到另一条骨骼动作轨，用 `removeAnimationClip` 删除片段，用 `removeAnimationTrack` 删除轨道及其全部片段。每次使用最新的 `expectedRevision`。修改后重新查询轨道，并预览片段内部和交界处。

读取动作素材的骨骼数据时，用 `list_camera_studio_resources` 查询 `kind: "animationFrames"`，传入 `animationAssetId` 和递增的 `timesSeconds`，每次最多 8 个时间点。结果按骨骼和动画通道目标分页，`parentId` 标识父骨骼，每项 `samples` 给出该目标在各时间点的局部位置、四元数和缩放。按 `nextOffset` 读取其余目标，长时间段按时间分批查询。时间基于素材本身，片段入点、重复、模型骨架适配和其他场景叠加需另行计算或检查。

## 走位与姿势

- 设置默认姿势或指定时间的场景姿势时，按[用 Agent 设置人物姿势](editor-workflows.md#用-agent-设置人物姿势)操作。
- 用 `list_camera_studio_resources` 查询路径预设和动作。人物沿路径行走时，可搜索 `walk` 或 `in place`，应用兼容骨架的原地走路动作，再创建或复用路径。绕一圈可使用 `circle` 预设。通过 `bindPath` 将角色绑定到路径，`orient: true` 使角色沿路径朝向前方。
- 用 `setPathKeyframe` 给同一角色的路径进度设置起点 `0` 和终点 `100`，按路径长度和角色步速安排两帧之间的时间。时间范围从场景查询结果获取，必要时先用 `extendTimeline` 延长。已有路径或动画时，结合用户要求确认哪些轨道需要复用或更新。完成后用 `seekTimeline` 将 Agent 播放头移到动作起点。
- 分别标出每个角色的起点、开始时间、路径和终点。需要两人依次移动时，在时间轴上错开起步，并检查等待、移动与到位三个阶段。上下楼的脚步按实际踏面高度安排，检查支撑脚落稳后再抬另一只脚，重心随动作前移。
- 优先使用和当前骨架相容的内置动作，再按场景修正根节点位移与脚步接触。把角色、手中和身上道具放在同一时间轴上检查，特别留意换姿势时道具是否脱手或脱离挂点。
- 烘焙或手写骨骼关键帧时，保留每根受控骨骼的局部旋转和局部位置。对未发生位置变化的骨骼，显式沿用绑定姿势的局部偏移。某些姿势插值会把缺省位置当作零向量，关键帧看起来正常，过渡时头和四肢却会缩向父骨骼。遇到这类问题，先对比相邻关键帧及其间的插值结果，再决定如何修正。

## 从实际画面抽检

1. 当本轮提供 `preview_camera_studio_frames` 时，可传入 `view.position` 和 `view.target` 设定 Agent 的临时机位，或用 `cameraId` 查看正式机位。省略 `timesMs` 查看 Agent 播放头。检查动画时，每次在 `timesMs` 中传入一个毫秒时间点，先记录该帧的时间戳和观察，再取下一帧。模型上下文只保留最近一帧。检查动作起点、终点和至少一个中间帧。跨轮复查时重新取帧。
2. 用户指出变形时，在问题时刻前后逐帧查看，放大人物和相邻踏面。用户没有给时间时，优先检查动作中段的换重心、上台阶和转身，再根据看到的问题缩小区间。对照头部、躯干、四肢比例、足部接触和道具跟随。结合时间戳区分位移与姿势错位、脚底穿插、遮挡问题和帧间骨架塌缩。
3. 修正后对照同一时间戳，并抽查两侧过渡帧。报告实际检查过的时间点和观察，区分离散帧样本和连续播放效果。如果模型没有视觉预览工具，说明可以检查哪些时间轴数据，以及哪些疑点仍需通过画面确认。

## 选择能产生所需画面的路径

- 桌面 Agent Chat 的 `export_camera_studio_still` 接受场景时间 `timeMs`，单位是毫秒。时间从已确认的时间轴或片段范围获取，可指定同一 `cameraId`。视频工具的 `range.startMs`、`range.endMs` 和 `fps` 用于控制导出片段。截取已剪出的成片时使用成片时间，和摄影棚时间对照时计入导出范围的起始偏移。
- 保存到本地文件时省略 `rollId`，由用户在桌面保存对话框选择位置。
- 预览漫画效果时，由用户在摄影棚视口开启「漫画模式」。Agent 导出使用独立的渲染流程。需要交付漫画成品时，按要求确认宿主能否捕获漫画静帧、录制漫画视频或回存成片，并核对实际产物。
