import { CameraAgentError, cameraAgentInputs, stageCatalogChange, parseCameraAgentCommand, parseCameraAgentResult } from '@dreamloom/script-core'
import { headlessCameraTools } from '@dreamloom/script-core/camera-agent'
import type { CameraAgentCommand, CameraAgentExecutor, SaveCameraProductionExport, StageCatalogChange } from '@dreamloom/script-core'
import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import type { ZodType } from 'zod'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentToolMetadata } from './metadata.js'
import { apiValue, type AgentApi } from './api.js'
import type { ScriptToolExecutor } from './script.js'

const DESCRIPTIONS = {
  getAction: {
    'zh-CN': '读取人物动作片段的通道、关键帧、动作时长及共享引用。objectId 和 clipId 来自动画轨道查询；指定 channel 和素材内的 timeMs 可读取该通道在该时刻的插值。',
    en: 'Read an animation clip’s action channels, keys, duration and shared references. Use objectId and clipId from animation tracks. Pass a channel and source-local timeMs to sample it.',
  },
  getCameraPath: {
    'zh-CN': '读取机位的路径绑定、进度模式、进度、偏移、影响权重、朝向、倾斜、滚转和场景版本。',
    en: 'Read a camera path binding, progress mode, progress, offset, influence, orientation, tilt, roll and scene revision.',
  },
  inspectContext: {
    'zh-CN': '编辑前检查交互上下文、选区数量及 modeling.capabilities 返回的 modeling（后端、修改器、limits）和 topologyOperations。busy 时等待用户结束预览或拖动，或按 Esc 退出自由漫游（tool 为 "free-roam"），再重新检查。',
    en: 'Check viewport context, selection count, operators and modeling.capabilities (modeling backend, modifiers, limits and topologyOperations) before edits. If busy, wait for the user to finish previewing or dragging, or to exit free roam (tool "free-roam") with Esc, then inspect again.',
  },
  inspectModel: {
    'zh-CN': 'modeling.inspect 返回 revision、inputHash、修改器、placementId、sourceId、sources 和警告。布尔修改器的 linked 表示是否跟随工具，operand 返回当前绑定的工具 objectId。faces:true 读取语义面（最多 128），topology:true 读取稳定元素 ID、generation 和诊断（最多 256），offset 从 0 开始。incomplete 时不能判安全。',
    en: 'Use modeling.inspect for revision, inputHash, modifiers, placementId, sourceId, sources and warnings. Boolean modifiers expose linked and operand (the bound tool objectId). Page from offset 0 with faces:true for semantic faces (max 128) or topology:true for persistent IDs, generation and diagnostics (max 256). Incomplete diagnostics cannot establish safety.',
  },
  validatePipe: {
    'zh-CN': '支持 meshJoin、meshSeparate、meshKnife、meshEdit 和内嵌 Geometry Pipe。依赖选区或模式时，首句用 require_context。只读预检 DreamBird Scene Pipe 建模、材质、动作、路径和运镜脚本。返回 revision、steps 和 assetIds。确认后通过 edit_camera_studio_stage 的 executePipe 执行。',
    en: 'Supports meshJoin, meshSeparate, meshKnife, meshEdit and embedded Geometry Pipe. For state-dependent scripts put require_context first. Validate a DreamBird Scene Pipe script for modeling, materials, animation, paths and cameras without edits. Returns revision, steps and assetIds. Then use executePipe in edit_camera_studio_stage.',
  },
  measureSeatContact: {
    'zh-CN': '测量人物与座面对象的几何接触，返回状态、竖直方向的带符号距离、世界坐标采样点和误差容限。可指定场景 timeSeconds；省略时读取编辑器当前播放位置。测量时场景必须暂停。',
    en: 'Measure geometric contact between a character and a seat, returning status, vertical signed distance, world-space sample points and tolerance. Optionally provide scene timeSeconds; otherwise measure the editor playhead. The timeline must be paused.',
  },
  openProductionStage: {
    'zh-CN': '把本剧目已有的摄影棚场景挂接到指定制片胶片，默认后台加载或复用当前编辑器。仅在用户明确要求打开场景时传 showInUI:true。sceneId 从 list_camera_studio_scenes 获取，rollId 使用用户指定或制片查询确认的胶片 ID。',
    en: 'Attach an existing stage to the specified production roll in the background or reuse its visible editor. Set showInUI:true only if the user explicitly asks to open the scene. Use a sceneId from list_camera_studio_scenes and the rollId specified by the user or found in production.',
  },
  openStage: {
    'zh-CN': '选择本剧目的 3D 场景，默认后台加载，已打开时复用编辑器。仅在用户明确要求打开或展示场景时传 showInUI:true。编辑、预览和截图均省略此参数。',
    en: 'Select a scene in the current drama in the background, reusing its editor if visible. Set showInUI:true only when the user explicitly asks to open or show the scene. Omit it for edits, previews and captures.',
  },
  inspect: {
    'zh-CN': '查看当前摄影棚的场景 ID、版本、选中对象、已放置模型、路径、机位和时间轴。编辑器支持编组时，groups 返回各组的 ID、名称和成员对象 ID。省略 sceneId 时查看本剧目当前可操作的场景。',
    en: 'Inspect the active Camera Studio scene, including its ID, revision, selection, placed models, paths, cameras, and timeline. When the editor supports grouping, groups lists each group’s ID, name, and member object IDs. Omit sceneId to inspect the active scene for the current drama.',
  },
  listResources: {
    'zh-CN': 'sceneAssets 返回项目资产、健康状态、骨骼 ID 和映射版本。runtimeExtensions 返回扩展和实例。两者均使用 directory.revision。用 materialSlots 和 objectId 读取材质槽，将返回的 slot 传给 updateMaterial。animationTracks 返回的 trackKind 区分对象轨和骨骼轨。使用 pathPoints 和 pathId 读取控制点、手柄和进度。协议 4 下按 objectId 和 property 查询 timelineKeys，返回关键帧时间、曲线和轨道修订号。搜索摄影棚的模型（model）、姿势（pose）、动作（animation）或路径预设（path）。用 query 按名称或 ID 搜索，可用 rig 筛选骨架。查询姿势时可传人物 objectId 筛选兼容骨架，用 poseAssetId 读取骨骼名称和局部变换。查询 poseControls 时传入人物 objectId 和 timeSeconds，读取 IK 控制点的世界坐标和旋转，返回的 entries[].id 用作 adjustPose 的 pointId。查询 animationTracks 时传入人物 objectId，读取骨骼动作轨及片段 ID、素材和时间。查询 animationFrames 时传入 animationAssetId 和递增的 timesSeconds（每次最多 8 个），读取动作素材的骨骼及动画通道目标在源骨架局部空间的位置、四元数和缩放；parentId 标识父骨骼；durationSeconds 是素材时长。返回每个目标在各时刻的 samples，下一页使用 nextOffset。',
    en: 'Use sceneAssets for project assets, health, bone IDs and mapping versions, runtimeExtensions for manifests and instances. Use directory.revision. Use materialSlots with objectId and pass the returned slot to updateMaterial. In animationTracks, trackKind identifies object and bone tracks. Query pathPoints with pathId to read control points, handles and progress. On protocol 4 query timelineKeys by objectId and property for exact key times, curves and revision. Search Camera Studio models, poses, animations, or path presets by query and rig. For poses, pass objectId to match its rig or poseAssetId to read bone transforms. For poseControls, provide objectId and timeSeconds to inspect IK points in world coordinates; use entries[].id as pointId in adjustPose. For animationTracks, provide objectId to read skeletal tracks and their clip IDs, assets, and timing. For animationFrames, provide animationAssetId and up to 8 increasing timesSeconds to sample bones and animated targets in the source skeleton local space; parentId identifies the parent bone. Each entry has position, quaternion, and scale for each requested time; durationSeconds is the asset duration. Continue with nextOffset.',
  },
  editStage: {
    'zh-CN': '仅在用户明确要求删除指定未引用资产或清空当前场景及其历史时，核对 ID 后使用 deleteSceneAsset 或 clearScene。协议 4 下用 editOutline 隐藏、显示或按给定顺序置顶对象。用 packTransform 打包变换关键帧，用 unpackTransform 和 clipId 还原。只有获准烘焙后才设置 allowBake。协议 4 下先用 inspectModel 读取 geometryActions 与 inputHash，再用 editGeometry 转换网格、恢复来源、应用修改器或解除实例共享。使用 editPath 添加、插入、更新、定时、删除控制点或切换闭合状态。用 createAnchor 创建锚点，setAnchorParent 设置父级，setCameraAim 瞄准目标，传 null 解除。协议 4 下用 editTimelineKeys 批量移动、复制、删除或调整姿势和变换轨关键帧曲线，property 填 pose 或 position.x 等分量，timesSeconds 填已有键的精确秒数。跨轨道操作在 additionalTracks 中逐项指定 objectId、property、timesSeconds，最多 64 条不同轨道、合计 512 个键，共用一次 edit。用 duplicateObject 复制，setParent 设置父级（null 解除），transformModels 批量变换，updateProperty 修改 property:Key Light 等目标，importModel 按已上传的 blobId 导入模型。Pipe 支持 copy = duplicate(src, "Copy")、copy | parent(src)、copy | texture("mapBlobId", id字符串) 及灯光对象的 property("set", "intensity", 2)。editMeshes（modeling.applyMulti）原子编辑多个网格。editModifiers 和 editTopology 使用 modeling.apply。editModifiers 支持 boolean（union、difference、intersection，operand 为目标外的独立就绪实体）、setBooleanOperand、freeze 和 duplicateModifier。linked 为 true 时跟随后续工具变更，false 时固定当前快照；duplicateModifier 生成默认禁用的副本；冻结和删除工具前先确认用户意图，禁止静默烘焙。合并或逐层分离前用 selectModels 精确选择参与对象，每层复查 sources.issue。引用失效时重新检查并用 reselect 修正。用 setTrackBlend、setClipBlend 控制混合和骨骼遮罩，editActionKeys 批量编辑关键帧，setActionCurve 调整分量曲线。executePipe 支持 FK、自动插帧、接触、烘焙、动作匹配、轨迹和精修，读取 operation.motion。createMesh 创建空网格。editTopology 的 expectedInputHash 和 expectedGeneration 分别取自 inspectModel 的 inputHash 和 topology.generation。busy 时不要写入。bakeModel 将原生模型指定帧保存到模型库，传 objectId、name、从 0 开始的 frame。用回执的 assetId 调用 placeModel 复用。executePipe 使用预检的 script 原文和 expectedRevision，失败时已完成步骤可能保留。编辑当前摄影棚，每次执行一项操作。sceneId 和 expectedRevision 从查看结果或上次修改回执取得。每件可独立摆放的物体各调用一次 placeModel 或 placePrimitive，传入其位置和简短的 operation.name，省略场景和上级组合名。相同模型复用同一个 assetId，各自拥有 objectId 和变换。用户明确要求编组或一组物件会反复整体调整时，用 createGroup 建组，可用 updateGroup 修改组名或完整成员名单，deleteGroup 解散组并保留成员。transformGroup 对未绑定路径且变换无动画轨的静态模型和基础几何体执行整体移动、旋转或等比缩放。inspect_camera_studio 的 groups 提供组 ID 和成员。缺少编组操作时保留独立实例。用 renameObject（objectId、name）修改已摆放对象的显示名。用 inspect_camera_studio 返回的 objectId 定位模型、路径、锚点或机位。用户明确要求删除时可用 deleteObject。人物用 applyPose 选择姿势库预设，或用 applyCustomPose 提交骨骼局部变换。省略 timeSeconds 设置默认姿势，填 0 写入 0 秒姿势关键帧。使用 adjustPose 按 IK 控制点调整姿势并写入指定时间的关键帧：先查询 poseControls，再指定 mode 为 local（局部）或 fullbody（全身），targets 使用查询所得 pointId 及世界坐标 position 或世界四元数 quaternion。骨骼动作片段用 createAnimationTrack、insertAnimationClip、updateAnimationClip、moveAnimationClip、removeAnimationClip 和 removeAnimationTrack 编辑；先查询 animationTracks，片段时间字段以毫秒为单位，repeat 为正整数，删除轨道会删除其所有片段。还可修改模型变换、创建预设路径、绑定角色、设置路径进度关键帧、应用库动作、延长时间轴或定位播放头。角色路径进度为 0–100，时间单位为秒，旋转为 XYZ 欧拉角（弧度）。动作关键帧用 setActionKeyframe、moveActionKeyframe、deleteActionKeyframe，时间为素材内毫秒，scope 为 strip 或 all。机位路径用 bindCameraPath、unbindCameraPath 和 setCameraPathKeyframe；机位独立路径进度为 0–1，roll 为角度。',
    en: 'Only use deleteSceneAsset or clearScene after verifying IDs and explicit user intent to delete that unused asset or clear this scene and its history. On protocol 4, use editOutline to hide, show or move objects to the front in the given order. Use packTransform to pack transform keys and unpackTransform with clipId to restore them. Set allowBake only with approval to bake. On protocol 4, read geometryActions and inputHash with inspectModel before using editGeometry to convert or restore topology, apply modifiers or make an instance independent. Use editPath to add, insert, update, time or delete a point or close a path. Use createAnchor, setAnchorParent and setCameraAim for aiming and parenting, with null to detach. On protocol 4 use editTimelineKeys to move, duplicate, delete or adjust curves on pose or transform tracks. Set property to pose or a component such as position.x and timesSeconds to exact existing times. For one atomic edit across tracks, specify objectId, property and timesSeconds per additionalTracks entry (64 distinct tracks and 512 keys total). Use duplicateObject, setParent (null detaches), transformModels, updateProperty (e.g. property:Key Light), and importModel with an uploaded blobId. Pipe supports copy = duplicate(src, "Copy"), copy | parent(src), copy | texture("mapBlobId", "blobId"), and property("set", "intensity", 2) on lights. Use editMeshes (modeling.applyMulti) for atomic multi-mesh edits. editModifiers and editTopology use modeling.apply. editModifiers supports boolean (union, difference or intersection with an independent ready operand other than the target), setBooleanOperand, freeze and duplicateModifier. linked true follows later tool changes and false keeps a snapshot. duplicateModifier creates a disabled copy. Confirm user intent before freezing or deleting a tool, and never silently bake it. Use selectModels for exact participants before joining or separating one layer. Recheck sources.issue each time. Inspect broken references before reselect. Use setTrackBlend/setClipBlend for layers and masks, editActionKeys for batches and setActionCurve for component curves. Use executePipe for FK, Auto Key, contacts, baking, alignment, trajectories and refinement. Read operation.motion. Use createMesh for an empty mesh and editTopology with expectedInputHash and expectedGeneration from inspectModel. Never write while busy. Use bakeModel with objectId, name and zero-based frame to save a native solid to the library. Reuse the returned assetId with placeModel. For executePipe use the validated script and expectedRevision. Completed steps may persist after failure. Make one edit to the active Camera Studio stage. Use the sceneId and expectedRevision from inspection or the last edit. Call placeModel or placePrimitive once per independently placeable object with its position and short operation.name. Omit scene and parent names. Reuse the same assetId for identical models so each placement has its own objectId and transform. Use createGroup for an explicit grouping request or a stable set that will be adjusted together repeatedly. Use updateGroup to change the name or replace the full member list. Use deleteGroup to disband it and retain its objects. Use transformGroup to translate, rotate or uniformly scale static models and primitives with no animated transforms or path binding. Inspect groups for IDs and membership. If grouping is unavailable, keep the instances separate. Use renameObject (objectId, name) to change a placed object’s display name. Identify a model, path, anchor or camera by its exact objectId from inspect_camera_studio. Use deleteObject when the user explicitly requests deletion. Use applyPose for a library preset or applyCustomPose for authored local bone transforms. Omit timeSeconds for the default pose, or pass 0 for a pose keyframe at the start. Use adjustPose to set a pose keyframe with IK: first query poseControls, then choose mode local or fullbody and provide the returned pointId with a world-space position or quaternion. Manage skeletal animation clips with createAnimationTrack, insertAnimationClip, updateAnimationClip, moveAnimationClip, removeAnimationClip, and removeAnimationTrack. Query animationTracks first. Clip timing is in milliseconds, repeat is a positive integer, and removing a track deletes its clips. Also supports model transforms, preset paths, character path binding, path keyframes, library animations, timeline extension and seeking. Character progress is 0–100, time is in seconds, and rotation is XYZ Euler angles in radians. Edit action keys with setActionKeyframe, moveActionKeyframe and deleteActionKeyframe using source-local milliseconds and scope strip or all. Use bindCameraPath, unbindCameraPath and setCameraPathKeyframe for cameras; independent camera progress is 0–1 and roll is in degrees.',
  },
  createCamera: {
    'zh-CN': '在目标摄影棚场景中新增正式机位。sceneId 使用 inspect_camera_studio 返回的 3D 场景 ID。传入完整的位置和 XYZ 欧拉角（弧度），或省略以使用 Agent 临时视角。',
    en: 'Add a scene camera to the target Camera Studio scene. Use the 3D scene ID from inspect_camera_studio. Supply a complete position and XYZ Euler rotation in radians, or omit both to use the private Agent viewpoint.',
  },
  updateCamera: {
    'zh-CN': '更新摄影棚机位的位置或旋转（XYZ 欧拉角，弧度）。用 inspect_camera_studio 确认 sceneId、objectId 和当前 revision，传 expectedRevision 可在场景版本变更时拒绝更新。',
    en: 'Update a Camera Studio camera position or rotation (XYZ Euler angles in radians). Use inspect_camera_studio to identify the sceneId, objectId, and current revision. Pass expectedRevision to guard against intervening changes.',
  },
  activateCamera: {
    'zh-CN': '为本轮 Agent 的预览和导出选择正式机位。sceneId 和 objectId 使用 inspect_camera_studio 返回的 ID。',
    en: 'Choose a scene camera for Agent previews and exports this turn. Use the sceneId and objectId returned by inspect_camera_studio.',
  },
  previewFrames: {
    'zh-CN': '一次取一张多视图拼图用 observe（与 cameraId、view 互斥，最多一个时间点）：scene 自动布局、structure 建筑外观、floorplan 水平剖切、interior 室内、elevations 内立面、object model:ID 隔离四视图、focus model:ID 保留周围、angle 135 25 model:ID 自选方位和仰角。仅 observe 支持 quality，draft、standard（默认）、high 每格分别为 256、512、768 像素。传入 cameraId 查看正式机位，或用 view 的 position、target 和可选 fov（度）调整 Agent 临时摄像头。三项均省略时使用本轮所选机位或临时摄像头。timesMs 使用毫秒，省略时查看 Agent 播放头。视觉上下文只保留最近一帧，检查多个时间点时逐帧取图并记录观察。',
    en: 'Get one contact sheet with observe (exclusive of cameraId/view, one time): scene, structure, floorplan, interior, elevations, object model:ID (isolated quad), focus model:ID (with surroundings), angle 135 25 model:ID (azimuth/elevation degrees). Only observe accepts quality: draft, standard (default), high for 256, 512, 768 px tiles. Pass cameraId for a scene camera, or set position, target, and optional fov in degrees through view for the private Agent camera. With all three omitted, use the turn’s selected scene camera or private camera. Set timesMs in milliseconds or omit it to sample the Agent playhead. Only the latest image remains in the model context. Capture and review one frame at a time when checking several times.',
  },
  exportStill: {
    'zh-CN': '从目标摄影棚场景导出静帧。传入挂接胶片时确认的 rollId 可以直接回存到这卷胶片，省略 rollId 则打开桌面保存对话框。省略 cameraId 时使用当前机位。',
    en: 'Export a still from the target Camera Studio scene. Pass the rollId confirmed when attaching the scene to save directly to the production roll. Omit rollId to show the desktop save dialog. Omit cameraId to use the active camera.',
  },
  exportVideo: {
    'zh-CN': '从目标摄影棚场景导出视频。传入挂接胶片时确认的 rollId 可以直接回存到这卷胶片，省略 rollId 则打开桌面保存对话框。省略 cameraId 时使用当前机位。',
    en: 'Export a video from the target Camera Studio scene. Pass the rollId confirmed when attaching the scene to save directly to the production roll. Omit rollId to show the desktop save dialog. Omit cameraId to use the active camera.',
  },
} satisfies Record<CameraAgentCommand['type'], LocalizedText>

const ERRORS = {
  SCENE_NOT_OPEN: {
    'zh-CN': '请先从当前剧目的 3D 场景列表确认目标，再用 sceneId 查看场景。',
    en: 'Identify the target in the current drama’s scene list and inspect it by sceneId.',
  },
  SCENE_NOT_FOUND: {
    'zh-CN': '当前剧目找不到指定的 3D 场景。请重新查看场景列表。',
    en: 'The requested 3D scene was not found in the current drama. Check the scene list again.',
  },
  SCENE_MISMATCH: {
    'zh-CN': '场景 ID 不匹配。请核对目标 sceneId 并重新检查该场景。',
    en: 'Scene ID mismatch. Verify the target sceneId and inspect that scene again.',
  },
  CONTEXT_CHANGED: {
    'zh-CN': '编辑器正在预览、拖动或处于自由漫游，或者上下文条件不匹配。用 inspect_camera_studio_context 复查，等待交互结束或用户按 Esc 退出自由漫游，再检查场景版本与已完成的编辑。',
    en: 'A preview or drag is active, free roam is on, or the editor context no longer matches. Check inspect_camera_studio_context, wait for the interaction to finish or the user to exit free roam with Esc, then inspect the revision and completed edits.',
  },
  EDITOR_UNAVAILABLE: {
    'zh-CN': '摄影棚暂时无法响应。请等当前场景加载完成。',
    en: 'Camera Studio is unavailable. Wait for the current scene to load.',
  },
  COMMAND_FAILED: {
    'zh-CN': '摄影棚操作失败。',
    en: 'The Camera Studio operation failed.',
  },
  REVISION_CONFLICT: {
    'zh-CN': '摄影棚场景已更新。请重新查看场景和相关对象，再决定是否继续修改。',
    en: 'The Camera Studio scene has changed. Inspect the scene and its affected objects again before editing.',
  },
  ABORTED: {
    'zh-CN': '摄影棚操作已中断。',
    en: 'The Camera Studio operation was interrupted.',
  },
  PRODUCTION_DESTINATION_UNAVAILABLE: {
    'zh-CN': '目标胶片不存在，或它与当前摄影棚场景的挂接已变化。请重新确认场景和胶片。',
    en: 'The destination roll is missing or its link to the current stage has changed. Confirm the stage and roll again.',
  },
  STAGE_OBJECT_UNAVAILABLE: {
    'zh-CN': '目标对象尚未就绪、已移除，或当前状态不支持该操作。请重新查看场景及对象状态。',
    en: 'The object is loading, has been removed, or its current state does not support this edit. Inspect the scene and object again.',
  },
  INVALID_STAGE_EDIT: {
    'zh-CN': '摄影棚无法应用这项编辑。请检查资源 ID、动作与角色骨架的兼容性、已有轨道和时间范围。',
    en: 'Camera Studio could not apply this edit. Check the resource ID, animation rig compatibility, existing tracks, and time range.',
  },
  PREVIEW_UNAVAILABLE: {
    'zh-CN': '无法获取这组预览画面。请确认当前场景有可用机位、时间点在时间轴内，并等待正在进行的渲染完成。',
    en: 'Could not capture these previews. Check that the scene has a usable camera, the times are on the timeline, and any running render has finished.',
  },
} satisfies Record<CameraAgentError['code'], LocalizedText>

const STUDIO_DIRECTIVE = {
  'zh-CN': '布景、走位、机位或交付任务使用 camera-studio-production Skill。用户指定基础场景搭建剧情副本时，先查找该场景，创建副本并在后台查看。编辑前先查看目标场景和选中对象，使用返回的 sceneId、对象 ID 和版本。操作依赖前一步时逐项调用，使用上一条回执的 revision。只有用户要求导出时才导出，并根据回执说明保存结果和去向。',
  en: 'Load the camera-studio-production skill for set dressing, actor movement, camera work, or delivery. For a requested variant of a base scene, find the source, create the copy and inspect it in the background. Inspect the target scene and selection before editing, and use its sceneId, object IDs and revision. Make dependent edits sequentially and use the revision from the last receipt. Export only when requested and report the result and destination from the receipt.',
} satisfies LocalizedText

const STUDIO_MODELING = {
  'zh-CN': '原生建模先查 inspect_camera_studio_context，优先预检并执行简短的语义化 Scene Pipe。修改器栈的布尔、刀体替换、冻结和禁用副本均通过 editModifiers 提交，操作前核实两侧为不同的就绪实体。按需分页读取目标网格。冲突或来源失效时重新检查，避免盲目重试。',
  en: 'For native modeling check inspect_camera_studio_context, then prefer short, validated semantic Scene Pipe scripts. Submit Boolean operations, cutter replacement, freeze and disabled copies through editModifiers after verifying that both objects are distinct ready solids. Page only the mesh data you need. Reinspect conflicts or invalid sources before retrying.',
} satisfies LocalizedText

const STUDIO_POSING = {
  'zh-CN': '用户要求在 3D 编辑台摆放或修改人体姿势时，先用 load_agent_skill 读取 camera-studio-character-posing。按该技能选择预设、IK 或骨骼局部变换，并核对目标帧的实际姿势。',
  en: 'When asked to pose a character in Camera Studio, first use load_agent_skill to read camera-studio-character-posing. Follow it to choose a preset, IK, or local bone transforms and verify the resulting pose at the requested frame.',
} satisfies LocalizedText

const STUDIO_REPLY = {
  'zh-CN': '聊天回执用自然语言简述完成了什么，以及与请求有关的场景、摆放位置或保存去向。需要继续处理的异常也要说明。资产和对象 ID、精确坐标、修订号及 mounted 等工具字段仅在用户明确要求这些细节时提供。',
  en: 'Summarize the outcome in plain language, with the scene, placement, or save destination when relevant. Mention any issue that needs follow-up. Include asset or object IDs, exact coordinates, revisions, or raw fields such as mounted only when the user explicitly asks for those details.',
} satisfies LocalizedText

const STUDIO_PLACEMENT = {
  'zh-CN': '搭建布景时先清点单件实物，再为每种匹配可复用的单件资产，按行列或落位逐件摆放。整排、整套和房间布局用独立实例和必要的原生组表达。完成前用 inspect_camera_studio 核对独立对象数、objectId 和位置。数量对不上时补摆或重摆，并说明尚未完成的部分。',
  en: 'For set dressing, count individual physical objects, find a reusable single-item asset for each type, and place each item at its own position. Build rows, sets, and room layouts with individual placements and native groups as needed. Before reporting completion, use inspect_camera_studio to check the count of distinct objects, their objectIds, and their positions. Correct any mismatch or report what remains.',
} satisfies LocalizedText

export function cameraStudioErrorResult(error: unknown, locale: AgentLocale) {
  const code = error instanceof CameraAgentError ? error.code : 'COMMAND_FAILED'
  const pipe = error instanceof CameraAgentError && error.pipe
  return { error: { code, message: pick(ERRORS[code], locale), ...(pipe && { pipe }) } }
}

export function cameraStudioDirective(locale: AgentLocale, previewAvailable: boolean, editorOnly = false): string {
  const studio = editorOnly ? {
    'zh-CN': '本轮可以在后台编辑本剧目的 3D 场景。从基础场景搭建剧情画面时，读取 camera-studio-production Skill，按名称查找基础场景，复制并命名，在后台继续编辑副本。先查看目标场景，按顺序操作，每次使用最新回执的版本。胶片挂接和导出请使用桌面端。',
    en: 'This turn can edit 3D scenes in the current drama in the background. To build a variant, load the camera-studio-production skill, find the base scene by name, make a named copy, and edit the copy in the background. Inspect the target scene first and make dependent edits sequentially using the latest receipt revision. Use the desktop app for roll attachments and exports.',
  } : STUDIO_DIRECTIVE
  const visibility = pick({
    'zh-CN': '默认后台编辑、验收和预览。用目标 sceneId 直接调用 inspect_camera_studio，目标已打开时自动复用当前编辑器。只有用户明确要求在界面打开或展示场景时，才调用 open_camera_studio_scene 或胶片挂接工具并设置 showInUI:true。后台失败时保留当前界面，说明原因。',
    en: 'Edit, verify and preview in the background by default. Call inspect_camera_studio with the target sceneId to reuse its visible editor or load it offscreen. Only set showInUI:true on open_camera_studio_scene or the roll attachment tool when the user explicitly requests opening or showing the scene in the UI. If background work fails, preserve the current view and report the issue.',
  }, locale)
  const visualReview = previewAvailable ? {
    'zh-CN': '需要核对布景、构图或动画时，调用 preview_camera_studio_frames 获取渲染帧。建模后用 observe 的 object 或 focus 加对象 ID 多视角复查，修正后再核对。用 view 设置 Agent 临时摄像头的位置和朝向。本轮模型上下文只保留最近一帧，先记录当前观察，再换视角取帧。',
    en: 'Call preview_camera_studio_frames to review the set, composition, or animation. After modeling, use observe with object or focus and the object ID for multiple views. Correct and verify again. Set view to position and aim the private Agent camera. Only the latest frame remains in this turn’s model context. Record observations before capturing another view.',
  } : {
    'zh-CN': '当前模型没有可用的预览图片格式。需要直接看渲染画面时，说明需要使用支持图片预览的模型。',
    en: 'The current model has no supported preview image format. Explain that direct visual review requires a model that accepts preview images when relevant.',
  }
  return `${visibility}\n${pick(studio, locale)}\n${pick(STUDIO_MODELING, locale)}\n${pick(STUDIO_POSING, locale)}\n${pick(STUDIO_PLACEMENT, locale)}\n${pick(visualReview, locale)}\n${pick(STUDIO_REPLY, locale)}`
}

export function cameraStudioTools(
  execute: CameraAgentExecutor, locale: AgentLocale,
  options: { production?: { agentApi: AgentApi; executeScript: ScriptToolExecutor }; editorOnly?: boolean; requireCameraRevision?: boolean } = {},
): Record<string, Tool> {
  const agentApi = options.production?.agentApi
  const production = options.editorOnly ? undefined : options.production
  const toolError = (error: unknown) => cameraStudioErrorResult(error, locale)
  const saveProductionExport: SaveCameraProductionExport | undefined = production && (async (target, output, signal) => {
    if (signal.aborted) throw new CameraAgentError('ABORTED')
    const result = await production.agentApi.saveProductionExport(target, output, signal)
    if (!result.ok && result.code === 'PRODUCTION_DESTINATION_UNAVAILABLE') throw new CameraAgentError(result.code)
    return apiValue(result, locale)
  })

  function cameraTool<Input extends object>(type: CameraAgentCommand['type'], inputSchema: ZodType<Input>) {
    const metadata: AgentToolMetadata = { impact: ['inspectContext', 'inspectModel', 'validatePipe', 'inspect', 'listResources', 'getAction', 'getCameraPath', 'measureSeatContact'].includes(type) ? 'read' : 'write', resource: 'camera-studio' }
    return tool({
      description: pick(DESCRIPTIONS[type], locale),
      inputSchema,
      metadata,
      async execute(input, { abortSignal }) {
        const command = parseCameraAgentCommand({ ...input, type })
        try {
          if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
          const exportToRoll = (command.type === 'exportStill' || command.type === 'exportVideo') && command.rollId
          const result = parseCameraAgentResult(await (exportToRoll
            ? execute(command, abortSignal, saveProductionExport)
            : execute(command, abortSignal)), command)
          if (result.type !== command.type || (command.sceneId !== undefined && result.sceneId !== command.sceneId)) {
            throw new CameraAgentError('COMMAND_FAILED')
          }
          if (command.type === 'getAction' && (result.type !== 'getAction' || result.objectId !== command.objectId || result.clipId !== command.clipId)) throw new CameraAgentError('COMMAND_FAILED')
          if (command.type === 'getCameraPath' && (result.type !== 'getCameraPath' || result.objectId !== command.objectId)) throw new CameraAgentError('COMMAND_FAILED')
          if (command.type === 'measureSeatContact' && (result.type !== 'measureSeatContact' || result.characterId !== command.characterId || result.seatId !== command.seatId)) throw new CameraAgentError('COMMAND_FAILED')
          if (exportToRoll && 'status' in result && result.status === 'saved' && result.production?.rollId !== exportToRoll) {
            throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
          }
          return result
        } catch (error) {
          return toolError(error)
        }
      },
    })
  }

  async function changeScene(sceneId: string, change: StageCatalogChange, signal: AbortSignal | undefined) {
    try {
      if (!agentApi || signal?.aborted) throw new CameraAgentError('ABORTED')
      const result = await agentApi.changeStageScene(sceneId, change, signal)
      if (!result.ok && result.status === 404) throw new CameraAgentError('SCENE_NOT_FOUND')
      if (!result.ok && result.code === 'REVISION_CONFLICT') throw new CameraAgentError('REVISION_CONFLICT')
      const value = apiValue(result, locale)
      if (change.action === 'delete' && value === null) return { sceneId, name: change.expectedName, deleted: true }
      if (change.action !== 'rename' || value?.scene.id !== sceneId) throw new CameraAgentError('COMMAND_FAILED')
      return { sceneId, name: value.scene.name, revision: value.scene.revision }
    } catch (error) { return toolError(signal?.aborted ? new CameraAgentError('ABORTED') : error) }
  }

  const showInUI = z.boolean().optional().describe('Only true for an explicit user request to open the scene on screen. Defaults to background.')
  const [rename, remove] = stageCatalogChange.options
  const sceneIdSchema = cameraAgentInputs.openStage.shape.sceneId
  return {
    ...(agentApi && {
      list_camera_studio_scenes: tool({
        description: pick({
          'zh-CN': '列出当前剧目已有的 3D 摄影棚场景，返回每个场景的 sceneId、name 和目录版本 revision。',
          en: 'List existing Camera Studio scenes in the current drama with sceneId, name and catalog revision.',
        }, locale),
        inputSchema: z.object({}).strict(),
        metadata: { impact: 'read', resource: 'camera-studio' } satisfies AgentToolMetadata,
        async execute() {
          try {
            const scenes = apiValue(await agentApi.listStageScenes(), locale)
            return { scenes: scenes.map(({ id, name, revision }) => ({ sceneId: id, name, revision })) }
          } catch (error) { return toolError(error) }
        },
      }),
      rename_camera_studio_scene: tool({
        description: pick({
          'zh-CN': '重命名整个 3D 布景台。用 list_camera_studio_scenes 的 sceneId、name、revision 作为 sceneId、expectedName、expectedRevision，name 填新名称。修改布景内容用 edit_camera_studio_stage。',
          en: 'Rename a 3D scene. Use sceneId, name and revision from list_camera_studio_scenes as sceneId, expectedName and expectedRevision. Supply the new name as name. Use edit_camera_studio_stage for scene contents.',
        }, locale),
        inputSchema: rename.omit({ action: true }).extend({ sceneId: sceneIdSchema }),
        metadata: { impact: 'write', resource: 'camera-studio' } satisfies AgentToolMetadata,
        execute: ({ sceneId, name, expectedName, expectedRevision }, { abortSignal }) =>
          changeScene(sceneId, { action: 'rename', name, expectedName, expectedRevision }, abortSignal),
      }),
      delete_camera_studio_scene: tool({
        description: pick({
          'zh-CN': '用户明确要求删除整个 3D 布景台时使用，会同时删除该场景的历史。用 list_camera_studio_scenes 核对唯一目标，将 name、revision 填入 expectedName、expectedRevision。删除场景内物件用 deleteObject。',
          en: 'Delete an entire 3D scene and its history only when explicitly requested. Identify the unique target with list_camera_studio_scenes and pass its name and revision as expectedName and expectedRevision. For objects inside a scene use deleteObject.',
        }, locale),
        inputSchema: remove.omit({ action: true }).extend({ sceneId: sceneIdSchema }),
        metadata: { impact: 'write', resource: 'camera-studio' } satisfies AgentToolMetadata,
        execute: ({ sceneId, expectedName, expectedRevision }, { abortSignal }) =>
          changeScene(sceneId, { action: 'delete', expectedName, expectedRevision }, abortSignal),
      }),
      create_camera_studio_scene: tool({
        description: pick({
          'zh-CN': '在当前剧目中新建名为 name 的空白 3D 场景。继续编辑时，用返回的 sceneId 调用 inspect_camera_studio。',
          en: 'Create an empty 3D scene with the supplied name in the current drama. To edit it, pass the returned sceneId to inspect_camera_studio.',
        }, locale),
        inputSchema: z.object({ name: z.string().trim().min(1).max(120) }).strict(),
        metadata: { impact: 'write', resource: 'camera-studio' } satisfies AgentToolMetadata,
        async execute({ name }, { abortSignal }) {
          try {
            if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
            const scene = apiValue(await agentApi.createStageScene(name, abortSignal), locale)
            return { sceneId: scene.id, name: scene.name }
          } catch (error) { return toolError(abortSignal?.aborted ? new CameraAgentError('ABORTED') : error) }
        },
      }),
      duplicate_camera_studio_scene: tool({
        description: pick({
          'zh-CN': '按 sourceSceneId 复制当前剧目中的基础 3D 场景，用 name 命名副本。从场景列表确认源场景，使用回执中的副本 sceneId 调用 inspect_camera_studio。',
          en: 'Duplicate a base 3D scene in the current drama using sourceSceneId and name the copy. Identify the source in the scene list, then pass the returned copy sceneId to inspect_camera_studio.',
        }, locale),
        inputSchema: z.object({
          sourceSceneId: cameraAgentInputs.openStage.shape.sceneId,
          name: z.string().trim().min(1).max(120),
        }).strict(),
        metadata: { impact: 'write', resource: 'camera-studio' } satisfies AgentToolMetadata,
        async execute({ sourceSceneId, name }, { abortSignal }) {
          try {
            if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
            const result = await agentApi.duplicateStageScene(sourceSceneId, name, abortSignal)
            if (!result.ok && result.status === 404) throw new CameraAgentError('SCENE_NOT_FOUND')
            if (!result.ok && result.code === 'REVISION_CONFLICT') throw new CameraAgentError('REVISION_CONFLICT')
            const scene = apiValue(result, locale)
            return { sceneId: scene.id, name: scene.name, sourceSceneId }
          } catch (error) { return toolError(abortSignal?.aborted ? new CameraAgentError('ABORTED') : error) }
        },
      }),
      open_camera_studio_scene: tool({
        description: pick(DESCRIPTIONS.openStage, locale),
        inputSchema: cameraAgentInputs.openStage.pick({ sceneId: true }).extend({ showInUI }),
        metadata: { impact: 'write', resource: 'camera-studio' } satisfies AgentToolMetadata,
        async execute({ sceneId, showInUI }, { abortSignal }) {
          try {
            if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
            const scenes = apiValue(await agentApi.listStageScenes(), locale)
            if (!scenes.some(({ id }) => id === sceneId)) throw new CameraAgentError('SCENE_NOT_FOUND')
            if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
            const result = parseCameraAgentResult(await execute({ type: 'openStage', sceneId, ...(showInUI !== true && { background: true }) }, abortSignal))
            if (result.type !== 'openStage' || result.sceneId !== sceneId) throw new CameraAgentError('SCENE_MISMATCH')
            return result
          } catch (error) { return toolError(error) }
        },
      }),
    }),
    ...(production && {
      open_camera_studio_for_roll: tool({
        description: pick(DESCRIPTIONS.openProductionStage, locale),
        inputSchema: cameraAgentInputs.openProductionStage.pick({ sceneId: true, rollId: true }).extend({ showInUI }),
        metadata: { impact: 'write', resource: 'camera-studio' } satisfies AgentToolMetadata,
        async execute({ sceneId, rollId, showInUI }, { abortSignal }) {
          try {
            const stage = apiValue(await production.agentApi.listStageScenes(), locale).find(({ id }) => id === sceneId)
            if (!stage) throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
            if (abortSignal?.aborted) throw new CameraAgentError('ABORTED')
            const target = await production.executeScript('attach_production_stage', {
              rollId, stage: { id: stage.id, name: stage.name },
              ...(abortSignal ? { signal: abortSignal } : {}),
            })
            const command = parseCameraAgentCommand({ ...cameraAgentInputs.openProductionStage.parse(target), type: 'openProductionStage', ...(showInUI !== true && { background: true }) })
            const result = parseCameraAgentResult(await execute(command, abortSignal))
            if (result.type !== 'openProductionStage' || result.sceneId !== sceneId || result.rollId !== rollId) {
              throw new CameraAgentError('SCENE_MISMATCH')
            }
            return result
          } catch (error) { return toolError(error) }
        },
      }),
    }),
    inspect_camera_studio: cameraTool('inspect', cameraAgentInputs.inspect),
    get_camera_studio_action: cameraTool('getAction', cameraAgentInputs.getAction),
    get_camera_studio_camera_path: cameraTool('getCameraPath', cameraAgentInputs.getCameraPath),
    inspect_camera_studio_context: cameraTool('inspectContext', cameraAgentInputs.inspectContext),
    inspect_camera_studio_model: cameraTool('inspectModel', cameraAgentInputs.inspectModel),
    validate_camera_studio_pipe: cameraTool('validatePipe', cameraAgentInputs.validatePipe),
    measure_camera_studio_seat_contact: cameraTool('measureSeatContact', cameraAgentInputs.measureSeatContact),
    list_camera_studio_resources: cameraTool('listResources', cameraAgentInputs.listResources),
    edit_camera_studio_stage: cameraTool('editStage', cameraAgentInputs.editStage),
    add_camera_studio_camera: cameraTool('createCamera', options.requireCameraRevision
      ? cameraAgentInputs.createCamera.required({ expectedRevision: true }) : cameraAgentInputs.createCamera),
    update_camera_studio_camera: cameraTool('updateCamera', options.requireCameraRevision
      ? cameraAgentInputs.updateCamera.required({ expectedRevision: true }) : cameraAgentInputs.updateCamera),
    activate_camera_studio_camera: cameraTool('activateCamera', cameraAgentInputs.activateCamera),
    ...(!options.editorOnly && {
      export_camera_studio_still: cameraTool('exportStill', cameraAgentInputs.exportStill),
      export_camera_studio_video: cameraTool('exportVideo', cameraAgentInputs.exportVideo),
    }),
  }
}

export function cameraStudioPreviewDescription(locale: AgentLocale): string {
  return pick(DESCRIPTIONS.previewFrames, locale)
}

const mcpCameraTools = new Set<string>(Object.values(headlessCameraTools))

/** Avoid opening an editor for unrelated requests. Allow the 120 s modeling worker plus transport time. */
export function mcpCameraTimeoutMs(body: unknown): number | undefined {
  const { method, params } = (body ?? {}) as { method?: unknown; params?: { name?: unknown } }
  if (method === 'tools/list') return 30_000
  if (method === 'tools/call' && typeof params?.name === 'string' && mcpCameraTools.has(params.name)) return 130_000
}

/** MCP can operate only on the scene bound by its own host, without desktop exports or scene management. */
export function mcpCameraStudioTools(execute: CameraAgentExecutor, locale: AgentLocale) {
  const tools = cameraStudioTools(execute, locale, { editorOnly: true, requireCameraRevision: true })
  return Object.fromEntries(Object.entries(tools).filter(([name]) => mcpCameraTools.has(name)))
}
