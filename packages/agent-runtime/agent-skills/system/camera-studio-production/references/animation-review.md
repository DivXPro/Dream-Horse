# 动画与画面验收

## 协议 4 的姿势和变换关键帧

在 `list_camera_studio_resources` 中指定 `kind: "timelineKeys"`、模型 `objectId` 和 `property`。姿势轨填 `pose`，变换轨填 `position.x`、`rotation.y`、`scale.z` 等分量。按 `nextOffset` 翻页，核对各页的 `track.revision` 一致，读取 `entries[].keyframe.timeSeconds`。变换旋转值为弧度。

将 `track.revision` 用作 `edit_camera_studio_stage` 的 `expectedRevision`。操作 `editTimelineKeys` 使用相同的 `objectId`、`property` 和 1 至 512 个已有键的 `timesSeconds`。跨轨道操作用 `additionalTracks` 列出其余轨道，每项包含 `objectId`、`property` 和 `timesSeconds`，同一对象的同一属性只列一次。最多 64 条轨道、合计 512 个键，一次提交共用同一个 `edit`。移动和复制分别使用 `edit.kind` 为 `move` 和 `duplicate`，偏移量 `deltaSeconds` 以秒计。删除用 `delete`。调整插值用 `curve`，同时传 `interpolation`（`bezier` 或 `hold`）和包含四个分量的 `handles`。过期、越界或与未选中键重叠时整批失败，重新读取轨道再决定后续操作。

## 骨骼动作片段

先用 `list_camera_studio_resources` 查询 `kind: "animationTracks"` 和人物 `objectId`，读取现有轨道和片段。用 `edit_camera_studio_stage` 的 `createAnimationTrack` 新建轨道，使用回执中的 `trackId`。用 `insertAnimationClip` 指定 `objectId`、`trackId`、兼容骨架的 `assetId`、`startMs`、`sourceInMs`、`sourceOutMs` 和正整数 `repeat`。所有片段时间均为毫秒；场景结束时间为 `startMs + (sourceOutMs - sourceInMs) * repeat`。

用 `packTransform` 把对象的原生变换关键帧打包为片段。property 可选 position、rotation 或 scale，axis 可选 x、y 或 z，指定轴时需同时指定属性。通过 animationTracks 的 trackKind 区分 object 与 bone。用 `unpackTransform` 和 clipId 还原，只有明确允许采样烘焙时才传 allowBake=true。

用 `updateAnimationClip` 单独调整 startMs、sourceInMs、sourceOutMs、repeat 或 playbackCurve。插入和更新均可传四个 0 到 1 的坐标 [x1,y1,x2,y2] 设置播放曲线，传 [0,0,1,1] 恢复线性。用 `moveAnimationClip` 移到另一条骨骼动作轨，可同时传 startMs 设置新起点，用 `removeAnimationClip` 删除片段，用 `removeAnimationTrack` 删除轨道及其全部片段。每次使用最新的 `expectedRevision`。修改后重新查询轨道，并预览片段内部和交界处。

同一轨道中的片段可首尾相接，不能重叠。跨轨叠加骨骼动作时，明确设置混合方式、权重和遮罩，检查静音与独奏状态。见 [多对象与动画编辑流程](workbench-24.md)。片段终点不得超过场景时长，确需更长画面时先用 `extendTimeline` 延长。

编辑片段内的动作关键帧时，先调用 `get_camera_studio_action`，传入人物 `objectId` 和轨道查询返回的 `clipId`。结果包含可编辑通道、已有关键帧、动作时长、引用数和 `canApplyToAll`。指定 `channel` 和素材内 `timeMs` 可读取该时刻的插值 `sample`；时间以动作素材起点为零，与片段在场景中的 `startMs` 分开计算。通道为 `position`、`scale`、`quaternion` 或带精确 `boneName` 的 `bone`。骨骼值包含局部 `position`、`quaternion` 和 `scale`。

素材时间的范围为 0 至 `durationMs`。在片段第一次播放期间，素材时间等于 `sourceInMs + 场景时间 - startMs`；例如片段从场景 2000 毫秒开始、素材入点为 100 毫秒时，场景 2250 毫秒对应素材 350 毫秒。重复播放复用相同关键帧，画面只播放素材入点与出点之间的内容。按场景时刻编辑前先换算到对应的素材时间。

用 `edit_camera_studio_stage` 的 `setActionKeyframe` 传入 `objectId`、`clipId`、`timeMs` 和包含 `channel`、`value` 的 `assignment`。用 `moveActionKeyframe` 提供原时间、`toTimeMs` 和通道移动关键帧；用 `deleteActionKeyframe` 删除指定时间和通道的关键帧。`scope: "strip"` 修改当前片段；`scope: "all"` 修改同一人物上共享该动作的片段，仅在 `canApplyToAll` 为真且用户要求共同修改时使用。每次写入使用最新版本，完成后重新读取通道并预览过渡。

写入已有时间会替换该处关键帧；移动时选择未被同一通道占用的目标时间，删除时保留该通道至少一个关键帧。四元数传非零 `{x,y,z,w}`，骨骼通道从 `sample` 取得完整局部变换后再调整。编辑保留动作库素材；同一人物的多个片段共享动作时，默认编辑当前片段会为该片段生成独立动作。同一素材的不同片段也可能使用各自的动作，按回读结果确认引用关系。

读取动作素材的骨骼数据时，用 `list_camera_studio_resources` 查询 `kind: "animationFrames"`，传入 `animationAssetId` 和递增的 `timesSeconds`，每次最多 8 个时间点。结果按骨骼和动画通道目标分页，`parentId` 标识父骨骼，每项 `samples` 给出该目标在各时间点的局部位置、四元数和缩放。按 `nextOffset` 读取其余目标，长时间段按时间分批查询。时间基于素材本身，片段入点、重复、模型骨架适配和其他场景叠加需另行计算或检查。

按分镜帧号安排时间时，先确认来源帧率和帧号从 0 还是 1 开始。将帧号换成从 0 开始的索引 `N` 后，用 `N / fps` 得到秒数，或用 `N * 1000 / fps` 得到毫秒数。每个边界分别从绝对帧号计算，避免逐段累加舍入误差。当前场景查询返回时长和 Agent 播放头位置，帧率需要从用户提供的信息或编辑器确认。按需求检查首帧、转折帧和结束前的最后一帧。

## 走位与姿势

- 设置默认姿势或指定时间的场景姿势时，按[用 Agent 设置人物姿势](editor-workflows.md#用-agent-设置人物姿势)操作。
- 用 `list_camera_studio_resources` 查询路径预设和动作。人物沿路径行走时，可搜索 `walk` 或 `in place`，应用兼容骨架的原地走路动作，再创建或复用路径。绕一圈可使用 `circle` 预设。通过 `insertPathClip` 安排角色走位，`orient: true` 使角色沿路径朝向前方。
- 预设路径不符合走位时，`createCustomPath` 按顺序接收路径局部坐标 `points` 和 `closed`，路径原点由编辑器自动选择。创建后用 `inspect_camera_studio` 读取路径位置并结合预览检查落位；当前工具没有指定自定义路径原点的参数。需要准确世界坐标时，可用 `createPath` 的 `center` 指定预设路径中心，或在编辑器中调整自定义路径并重新检查。`bindPath` 可设置路径影响权重 `influence`（0 至 1）和是否跟随路径坡度的 `tilt`；省略可选参数时保留已有设置。
- 同一人物依次经过多条路径时，用 `insertPathClip` 指定人物、路径、`startMs` 和 `durationMs`，依次安排各片段。`orient` 为 `true` 或 `false` 时覆盖人物朝向设置，为 `null` 时继承设置。用 `list_camera_studio_resources` 查询 `kind: "pathClips"` 和人物 `objectId`，按 `nextOffset` 查看全部片段；用 `updatePathClip` 调整路径、时间或朝向，用 `removePathClip` 删除片段。每次写入沿用上一条回执的 `revision`，并检查片段交界处的画面。
- 路径动画块控制角色的路径进度。写入走位前先查询已有 `pathClips`；连续走位选择首尾相接的路径，片段之间留空时检查人物停留在上一段终点的画面。片段必须位于场景时长内且互不重叠。若回读的 `pathId` 为 `null`，从当前场景确认替代路径，再用 `updatePathClip` 显式传入新的 `pathId`，或删除该片段。仅修改 `startMs` 时片段时长保持不变。
- 用 `insertPathClip` 或 `updatePathClip` 的 `progressCurve` 控制进度。`time` 是片段内相对时间 0 到 1，`value` 为进度百分比。线性全程示例为 `[{"time":0,"value":0,"interpolation":"linear"},{"time":1,"value":100,"interpolation":"linear"}]`。编辑已有片段先查 `pathClips` 读取曲线和 clipId。角色已取消路径进度偏移，机位参数独立。完成后用 `seekTimeline` 和预览核查起点、中点、终点。
- 查询 `animationTracks` 获取骨骼片段的 `id` 和 `rootMotionMode`。用 `setRootMotion` 传入角色 `objectId`、骨骼片段 `clipId`、`mode` 和可选的 `synchronization`。优先 `auto`，走位与动作水平位移叠加时用 `inPlace`。需要提取位移用 `apply`，保留原动作用 `original`。同步可选 `manual`、`speed`、`distance`。
- 分别标出每个角色的起点、开始时间、路径和终点。需要两人依次移动时，在时间轴上错开起步，并检查等待、移动与到位三个阶段。上下楼的脚步按实际踏面高度安排，检查支撑脚落稳后再抬另一只脚，重心随动作前移。
- 优先使用和当前骨架相容的内置动作，再按场景修正根节点位移与脚步接触。把角色、手中和身上道具放在同一时间轴上检查，特别留意换姿势时道具是否脱手或脱离挂点。
- 烘焙或手写骨骼关键帧时，保留每根受控骨骼的局部旋转和局部位置。对未发生位置变化的骨骼，显式沿用绑定姿势的局部偏移。某些姿势插值会把缺省位置当作零向量，关键帧看起来正常，过渡时头和四肢却会缩向父骨骼。遇到这类问题，先对比相邻关键帧及其间的插值结果，再决定如何修正。
- 检查坐姿接触时，先确认人物和座面各自的模型 `objectId`，暂停时间轴后调用 `measure_camera_studio_seat_contact`。传入 `timeSeconds` 可测量指定场景时刻；工具测量后恢复编辑器原播放位置。`signedDistance` 是世界 Y 方向的带符号距离，单位为场景单位：负值表示采样点穿入，正值表示间隙，`tolerance` 给出接触判定容差；`no_surface` 表示未找到可用表面。测量按椅子上覆盖范围较大的向上表面估计座面，并采样受臀部骨骼影响的蒙皮顶点。宽底座或特殊形状可能使工具选中其他表面；结合 `characterPoint`、`seatPoint`、样本数和画面检查。调整姿势、物体或时间后，在目标时刻重新测量。

## 机位路径

用 `get_camera_studio_camera_path` 查询机位当前绑定和版本。用 `edit_camera_studio_stage` 的 `bindCameraPath` 传入机位 `objectId` 和路径 `pathId`；`progressMode: "shared"` 跟随路径自身进度，`"independent"` 使用机位独立进度。机位 `progress` 和 `influence` 的范围为 0–1，`offset` 为 -1–1，`roll` 的单位为度；`orient` 控制沿路径朝向，`tilt` 控制跟随路径倾斜。机位的进度单位与人物路径进度的 0–100 不同。

独立进度模式下，用 `setCameraPathKeyframe` 传入场景 `timeSeconds` 和 0–1 的 `progress` 设置机位路径关键帧。需要解除绑定时用 `unbindCameraPath`，回执返回新版本。每次操作后查询机位路径状态，并在起点、中间和终点预览机位画面。

机位位置由路径进度与 `offset` 共同决定：以独立进度命中某个路径位置时，计算目标进度要扣除偏移。开放路径的结果限制在路径范围内，闭合路径在端点循环。已有瞄准目标优先于沿路径切线朝向。影响权重为 0 时沿用手动机位位置。当前 Agent 工具可为独立进度打关键帧；共享路径进度的关键帧与路径控制点编辑需在编辑器中完成。`get_camera_studio_camera_path` 返回的 `progress` 是机位独立进度，共享模式应结合画面检查实际位置。

## 从实际画面抽检

1. 当本轮提供 `preview_camera_studio_frames` 时，可传入 `view.position` 和 `view.target` 设定 Agent 的临时机位，或用 `cameraId` 查看正式机位。省略 `timesMs` 查看 Agent 播放头。检查动画时，每次在 `timesMs` 中传入一个毫秒时间点，先记录该帧的时间戳和观察，再取下一帧。模型上下文只保留最近一帧。检查动作起点、终点和至少一个中间帧。跨轮复查时重新取帧。
2. 用户指出变形时，在问题时刻前后逐帧查看，放大人物和相邻踏面。用户没有给时间时，优先检查动作中段的换重心、上台阶和转身，再根据看到的问题缩小区间。对照头部、躯干、四肢比例、足部接触和道具跟随。结合时间戳区分位移与姿势错位、脚底穿插、遮挡问题和帧间骨架塌缩。
3. 修正后对照同一时间戳，并抽查两侧过渡帧。报告实际检查过的时间点和观察，区分离散帧样本和连续播放效果。如果模型没有视觉预览工具，说明可以检查哪些时间轴数据，以及哪些疑点仍需通过画面确认。

## 选择能产生所需画面的路径

- 桌面 Agent Chat 的 `export_camera_studio_still` 接受场景时间 `timeMs`，单位是毫秒。时间从已确认的时间轴或片段范围获取，可指定同一 `cameraId`。视频工具的 `range.startMs`、`range.endMs` 和 `fps` 用于控制导出片段。截取已剪出的成片时使用成片时间，和摄影棚时间对照时计入导出范围的起始偏移。
- 保存到本地文件时省略 `rollId`，由用户在桌面保存对话框选择位置。
- 预览漫画效果时，由用户在摄影棚视口开启「漫画模式」。Agent 导出使用独立的渲染流程。需要交付漫画成品时，按要求确认宿主能否捕获漫画静帧、录制漫画视频或回存成片，并核对实际产物。
