---
name: camera-studio-production
description: 当任务涉及梦马 3D 摄影棚的交互上下文、合并来源恢复、穿透切割、网格诊断与修复、多网格编辑、动作分层、骨骼遮罩、IK 接触、轨迹与动作烘焙、可编辑网格拓扑、原生建模、DreamBird Scene Pipe 脚本、修改器栈、Boolean 布尔运算与刀体管理、根运动、基础场景复制与剧情布景、布景图与 3D 场景的先后流程、物件命名与编组、模型导入与选择、人物走位、动画片段和动作关键帧、路径轨、机位沿路径运动、机位取景、导演自由漫游、漫画模式、中间帧截图，或摄影棚与制片胶片的挂接和素材回存时使用。
metadata:
  version: '1.20.0'
---

# 3D 摄影棚

默认在后台编辑、检查和预览。指定目标时直接用 `sceneId` 调用 `inspect_camera_studio`。目标已打开时复用当前编辑器。只有用户明确要求打开或展示场景时，才在 `open_camera_studio_scene` 或 `open_camera_studio_for_roll` 中传 `showInUI: true`。后台操作失败时保留当前页面并说明原因。

旧版场景开启仅支持位置同步的双人协作时，只允许有编辑权限的用户提交静态物体绝对位置。不要接管编辑器、关闭协作、改用旧保存接口或绕到后台执行。工具提示编辑器不可用时先核实场景状态，保留用户草稿，等待用户结束协作后重新读取场景版本。

视觉检查优先一次调用 `preview_camera_studio_frames({sceneId, observe:"scene"})` 获取自动多视图拼图。建模时用 `observe:"object model:ID"` 隔离四视图，替换为实际完整模型 ID。默认每格 512×512。快速布景用 `quality:"draft"`，细节不清时对局部用 `quality:"high"`。仅 observe 支持 quality。最终构图使用真实 cameraId。

用户可从摄影棚视口工具栏开启「自由漫游导演视角」，用 WASD 移动、Q/E 升降、鼠标观察、Shift 加速、滚轮调速，按 Esc 或再次点击工具栏按钮退出。该模式只在本地改变观察位置，不修改场景、机位、时间轴或历史，退出后停在当前漫游位置并回到导演视角编辑。Agent 没有进入或控制自由漫游的工具，需要从不同位置检查场景时，用 `preview_camera_studio_frames` 的 `view` 指定位置和朝向，或用 `observe`、`cameraId`。用户处于自由漫游时，`inspect_camera_studio_context` 返回 `busy: true` 与 `tool: "free-roam"`，此时不要写入，等待用户按 Esc 退出或切换编辑工具后，再用最新版本重新检查。

涉及多物体建模、动画混合、FK、自动插帧、接触、烘焙或曲线精修时，先读 [多对象与动画编辑流程](references/workbench-24.md)。用同一场景的最新版本发起编辑，检查回执并在关键时刻预览。

先确认要操作的 **3D 场景**、素材来源、最终机位或交付形式。

编辑前在支持的宿主上调用 `inspect_camera_studio_context({sceneId})`。若 `busy` 为真，等待用户完成或取消预览，重新读取上下文与场景版本。不要替用户确认操作。按顶点、边、面修改时先读[可编辑网格](references/scene-pipe.md#可编辑网格)。

**选模型或写脚本前，先列出每类要摆放的实物、件数和落位。** 「两排桌子」指宴会厅的布局，按每张桌子计数。每个资产只包含一件实物及其固定部件，同款复用一个 `assetId`，逐件摆放并取得各自的 `objectId`。用户明确要求编组，或某个布局单元会反复整体调整时，在摆放后使用原生组。已有组按原成员保留，仅需一次整体调整时用临时多选或逐件调整。缺少编组能力时保留独立实例。交付前用 `inspect_camera_studio` 对照清单核对件数、对象 ID 和位置。见[布景与机位](references/scene-layout.md#物件命名与编组)。

**新摆放人物时优先考虑 Female、Male 等内置带骨架模型。** 需要姿势或动画时先核对骨架与可用素材是否兼容。见[人物模型选型](references/model-library.md#人物模型选型)。

## 布景图与 3D 场景的先后流程

用户要求用 AI 生成布景图或从零搭建布景、但未说明先后顺序时，先让用户在以下流程中选择：
1. 先图后 3D：先生成或确认一张布景像素图，再参照它搭建 3D 场景。
2. 先 3D 后图：先按提示词搭建 3D 场景，再参照 3D 场景生成布景像素图。

用户已指定顺序、已提供指定参考图、只修改现有 3D 场景或只重绘现有布景图时直接执行。

先图后 3D：用 `list_sets` 确认布景及其主图，等待主图生成回填后用 `read_asset_image` 查看原图。按[布景与机位](references/scene-layout.md#参照布景图搭建-3d-场景)先确定交付机位、透视和画幅，再搭建地面、建筑结构和陈设，用预览逐项核对。
先 3D 后图：先按提示词搭建并核对 3D 场景，选定交付机位后获取场景静帧。需要用 AI 出图时，把静帧资产 ID 传入 `generate_set_image` 的 `referenceAssetIds`，提示词补充静帧之外的材质、光线和成片细节；用户直接采用场景画面时，用 `replace_entity_image` 把静帧设为布景主图。桌面端用 `export_camera_studio_still` 将静帧保存到已挂接的胶片并读取回执中的 `production.assetId`；浏览器端由用户在 3D 编辑器导出静帧。

## 按任务加载参考

多层合并与恢复、稳定引用、倒角、挤出、桥接、补面、穿透刀切、诊断修复、修改器栈、Boolean 布尔运算、刀体替换、联动冻结或禁用副本时，读 [DreamBird 2.13 建模](references/modeling-27.md)。优先用语义化 Pipe 建模并以多视图检查，再对局部进行修正。

需要可编辑几何、批量调整修改器、角色沿弧线行走或镜头跟拍时，先读[原生建模与 Scene Pipe](references/scene-pipe.md)。先用 `validate_camera_studio_pipe` 只读预检，再通过 `edit_camera_studio_stage` 执行 `executePipe`。已有模型先调用 `inspect_camera_studio_model`。

- 搭建或修改场景、摆角色和道具、命名或编组物件、调整构图时，读[布景与机位](references/scene-layout.md)。
- 编排路径与机位、编辑动作关键帧、检查坐姿接触或验收动画时，读[动画与画面验收](references/animation-review.md)。
- 查找、导入或准备新模型时，读[模型库与导入](references/model-library.md)。
- 应用姿势库预设、自定义人物姿势、设置指定帧姿势或用 IK 调整人体时，用 `load_agent_skill` 读取 `camera-studio-character-posing`。
- 使用编辑器的姿势选择器、手势、动画片段、路径片段或 Fullbody IK 时，读[编辑器工作流](references/editor-workflows.md)。

## 当前工具能力

以本轮实际提供的摄影棚工具和输入参数为准。MCP 以 `tools/list` 为准。仅当服务显式绑定本会话的无头宿主，签名授权包含 drama:write 且当前成员为 owner 或 editor 时，才提供 inspect_camera_studio、inspect_camera_studio_context、inspect_camera_studio_model、validate_camera_studio_pipe 和 edit_camera_studio_stage。不能自动接管已打开的桌面或浏览器。胶片挂接和导出由桌面 Agent Chat 提供。用户明确要求交付文件或回存胶片时再导出。

重命名整个布景台用 `rename_camera_studio_scene`，用户明确要求删除整个布景台及其历史时用 `delete_camera_studio_scene`。先从 `list_camera_studio_scenes` 核对唯一目标，传入 `sceneId`，将当前名称和目录版本分别填入 `expectedName`、`expectedRevision`。重命名时用 `name` 指定新名称。同名且无法区分时先询问。版本冲突时重新核对目标。仅删除物件时使用下方的 `deleteObject`。

1. 操作当前布景台时先调用 `inspect_camera_studio`。用户说「画面的人」时，优先根据当前选中的角色或明确的角色名称选择。如果场景中只有一个可识别的人物，可直接使用其模型 ID。多个候选均符合时，请用户指定。
2. 用 `edit_camera_studio_stage` 放置模型、变换、重命名或删除对象、编辑人物。使用 `placeModel` 或 `placePrimitive` 时，按[物件命名与编组](references/scene-layout.md)为新物件取名，并在创建请求中传入 `operation.name`。以查看结果的 `revision` 作为第一次修改的 `expectedRevision`。后续编辑按顺序逐条执行，每次用上一条回执的 `revision`。场景版本冲突时重新查看，检查已完成的修改，再处理待完成的步骤。
3. 创建可编辑物体用原生 `solid`。需要入库时使用 `bakeModel` 保存当前模型的静态副本，按回执的 `assetId` 复用。详见[建模与入库](references/scene-pipe.md)。
4. 用 `renameObject` 修改已放置对象的显示名，传入查看结果中的 `objectId` 和新名称 `name`。名称无法唯一定位目标时，先确认具体实例。
5. 当前工具提供编组操作时，从 `inspect_camera_studio` 核对成员和已有组。用 `createGroup` 新建，用 `updateGroup` 修改组名或成员，用 `transformGroup` 整体调整支持的成员，用 `deleteGroup` 解散组并保留成员。按 [建组判断](references/scene-layout.md#何时主动建组) 决定何时使用。
6. 用户明确要求删除场景对象时，用 `deleteObject`，并传入 `inspect_camera_studio` 返回的模型、路径、锚点或机位的 `objectId`。名称无法唯一确定目标时，先确认要删除哪些实例。

工具调用失败时，先按当前工具的错误与回读结果处理：版本冲突后重新查看场景和相关轨道，使用新版本决定后续修改；对象或资产不可用时重新查询 ID 和加载状态；输入或状态不满足时检查时间范围、骨架、轨道占用与操作前提。写入结果不明时先回读，确认已经生效的部分，再处理剩余部分。可用工具和参数以本轮提供的定义为准。

聊天回执简述完成的操作及相关的场景、摆放位置或保存去向。用「大厅中央」这类场景描述反馈摆位。用户明确要求技术细节时，再提供对应的 ID、精确坐标、修订号或工具状态。

## 新建空白 3D 场景

用 `create_camera_studio_scene` 传入场景名称 `name`。需要继续搭建时，用回执中的 `sceneId` 调用 `inspect_camera_studio` 读取初始版本。如果加载失败，沿用已创建的场景 ID 重试，避免重复创建。

## 从基础场景搭建剧情画面

1. 在 Web 或桌面端，可从当前剧目工作区直接开始。用 `list_camera_studio_scenes` 按名称查找指定的基础场景。按名称无法唯一确定时，请用户指明是哪一个基础场景。
2. 用 `duplicate_camera_studio_scene` 传入基础场景的 `sourceSceneId` 和副本的 `name`。优先用用户给出的名称，否则取能识别剧情或画面的简短名称。副本继承已保存的布景、机位和时间轴，复用素材。
3. 用回执里的副本 `sceneId` 调用 `inspect_camera_studio`。如果复制成功但加载失败，沿用同一个副本 ID 重试。桌面端需要挂接制片胶片时，使用下一节的胶片流程，并传入副本 ID。
4. 在同一轮对话中，用副本的 `sceneId`、对象 ID 和 `revision` 继续搭建。道具摆放、走位、动作和机位的变化都落在副本中。

## 已有场景与制片胶片

1. 确认目标胶片。用户说「当前胶片」时使用聊天上下文中的 `rollId`。按场次查找胶片时调用 `get_production_rolls_by_scene`，这里的 `sceneId` 是剧本场次 ID。多个候选都符合时，向用户确认。
2. 调用 `list_camera_studio_scenes`，从当前剧目的名单确认已有摄影棚。用返回的 **3D 场景 ID** 和目标 `rollId` 调用 `open_camera_studio_for_roll`。收到挂接回执后再操作编辑器。用相同的场景和胶片重试时会复用现有挂接。
3. 从场景查看结果确认机位 ID。用 `add_camera_studio_camera` 新建机位，或用 `update_camera_studio_camera` 调整已有机位并传入 `expectedRevision`。位置使用世界坐标，旋转使用 XYZ 欧拉角，单位为弧度。用 `activate_camera_studio_camera` 选择 Agent 预览和导出使用的机位。仅调整当前场景机位时可从这一步开始。
4. 回存胶片时调用 `export_camera_studio_still` 或 `export_camera_studio_video`，显式传入挂接回执中的 `sceneId` 和 `rollId`，可同时指定 `cameraId`。
5. 看到 `status: saved` 和 `production.rollId`、`production.nodeId` 后才能报告已添加到胶片。看到 `PRODUCTION_DESTINATION_UNAVAILABLE` 时重新确认场景和胶片的关系。
