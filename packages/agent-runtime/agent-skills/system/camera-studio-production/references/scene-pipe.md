# DreamBird 原生建模与 Scene Pipe

仅在当前宿主提供以下工具时使用。先用 `inspect_camera_studio` 核对剧目中的目标场景、选择和时长。需要保留原场景时，先按主指南复制并在后台查看副本。

1. 调用 `validate_camera_studio_pipe`，参数为 `{sceneId, script}`。传入完整脚本文本。检查 `steps`、`assetIds`、`revision`。预检不修改场景，几何求值、骨架适配和轨道冲突仍可能在执行时失败。
2. 调用 `edit_camera_studio_stage`，传入 `{sceneId, expectedRevision: revision, operation: {type: "executePipe", script}}`。脚本必须与预检一致。版本冲突后重新检查场景并预检。每个底层命令分别提交，出错或超时后先重新查看场景，不能直接重跑。
3. 从回执 `operation.objects` 取变量对应的对象 ID，`stripIds` 为动作条，`clipIds` 为路径动画块。跨脚本用 `object("model:实际ID")` 引用已有对象。变量只在一次执行中有效。导出交付用宿主提供的摄影棚导出工具并核实保存回执。Pipe 的 `jobIds` 只代表任务已提交。

## 预检失败时

读取回执的 `error.pipe`，根据 `code`、`message`、`command`、`line` 和 `column` 定位失败步骤。先单独预检下面的最小实体，成功后逐步加回材质和变换。预检不会创建对象，勿执行这个诊断样例。

```text
part = solid("result = box(1, 2, 3)")
```

- `CAPABILITY_UNAVAILABLE` 时，用 `inspect_camera_studio_context` 核对同一场景的 `readOnlyReason`。记录具体原因，避免直接判定不支持建模。
- `INVALID_ARGUMENT` 时，修正报错的那一步。`solid` 接受一个双引号字符串，内层引号需要转义。每段几何脚本最多 8192 个 UTF-16 码元，不可访问文件。
- 透明玻璃先单独预检 `glass = solid("result = box(1, 1, 0.04)") | material("#e1f6ff", roughness=0.06, metalness=0, opacity=1, transmission=0.96, ior=1.52)`。物理透射保持不透明度为 1。普通半透明用 `opacity=0.35, transmission=0`。透射率和不透明度范围 0 到 1，折射率 1 到 2.333。若旧版报告未知参数，告知用户具体限制。
- 执行失败时核对 `completed` 和当前场景，已提交的步骤不能直接重放。

## 变量和命名

新版支持中文变量名。旧版若提示语法错误或未知命令，先使用英文变量名和不带名称的 solid 单独预检。新建 `solid`、`mesh`、`primitive` 时可用 `name="测试块"` 或在管道中写 `| name("测试块")`，同一对象只指定一次。名称在创建时生效，回执仍按变量名索引。已有对象改名用 `renameObject`。基础体可用 `p = primitive("box")`，支持 `plane`、`box`、`sphere`、`cylinder`。

## 创建可编辑的圆角底板

```pipe
plate = solid("result = box(2.8, 2.8, 0.36) | bevel(\"vertical\", 0.38, 8)")
  | material("#2288cc", roughness=0.4)
  | position(0, 0, 0)
```

几何脚本局部 Z 向上，最多 8192 个 UTF-16 码元。场景 Y 向上，单位为米、秒和度，最多 32768 个码元、128 步。每个变量只能赋值一次。若要修改底板，调用 `inspect_camera_studio_model` 传入 `sceneId`、`objectId`。核实 `stats`、`modifiers`、`revision` 和 `inputHash`。沿用 `edit_camera_studio_stage`，将最新版本放在外层 `expectedRevision`，下面是 `operation` 示例。替换其中的 ID 和哈希值。

```json
{"type":"editModifiers","objectId":"model:Plate","expectedInputHash":"HASH","ops":[{"op":"setParam","id":"op1","field":"code","value":"result = box(3, 2, 0.4)"}]}
```

修改器栈的 Boolean 布尔运算、刀体替换、联动冻结和禁用副本见 [DreamBird 2.13 建模](modeling-27.md#修改器栈与布尔工具)。

只对 recipe 修改器设置 code。还可用 `setEnabled` 配合 enabled、`move` 配合 direction（1 或 -1），以及 `remove`。每次最多 64 项。修改后重新检查几何统计与修改器顺序。

## 弧线行走和低机位跟拍

先查询模型和动画资产。以下名称仅作示例，按场景中实际可用的兼容资产替换，重名时用 ID。准备至少三秒时间轴。

```pipe
seek(0)
actor = model("Male")
route = path([(-1.4,0,-0.55), (0,0,0.42), (1.4,0,-0.55)])
actor
  | animate("Mixamo Locomotion - Walking", repeat=2)
  | follow(route, orient=true)
  | root_motion("auto")
shot = camera()
  | position(-0.9, 0.14, 1.58)
  | rotate(24.64, 0, -6.88)
  | fov(82)
  | keyframe("position.x", 0, -0.9)
  | keyframe("position.x", 2.067, 0.9)
  | curve("position.x", 0.42, 0, 0.58, 1)
  | active()
```

`follow` 默认沿用前一动作的实际时长。换动作后按实际时长调整相机第二帧。用回执中的 shot ID 明确指定预览机位，检查动作起点、转弯和结束时的构图及滑步。已有角色用 `object` 引用，避免重复创建。调整现有走位和根运动见[动画验收](animation-review.md)。

## 保存到模型库

用 `inspect_camera_studio_model` 核对可编辑模型、修改器及版本。调用 `edit_camera_studio_stage`，外层传目标 sceneId 与刚读取的 expectedRevision，operation 示例如下。将 objectId 换成实际 ID。

```json
{"type":"bakeModel","objectId":"model:Plate","name":"圆角底板","frame":0}
```

frame 是从 0 开始的帧号。等待回执，读取 operation.assetId 和实际名称。同内容可能复用已有条目，同名不同内容可能自动改名。原生模型仍在源场景中，入库的 GLB 为静态副本，模型库按需生成缩略图。首次入库不会新增场景实例。需要更多同款时才用 placeModel 传入 assetId、position 和独立名称。跨场景直接传入同剧目目标场景 ID 并重新读取版本。超时后先查模型库，避免重复操作。

## 可编辑网格

合并、分离、诊断与修复见 [DreamBird 2.7 建模](modeling-27.md)。当前宿主提供 `inspect_camera_studio_context`。传入 `sceneId`，检查 `region`、`mode`、`tool`、`selectionCount` 和 `busy`。预览中暂停写入，结束后重新检查。遇到 `EDITOR_UNAVAILABLE` 也先复查上下文。不要将界面动作 `operators` 当作工具调用。只使用 `topologyOperations` 中的拓扑操作。若返回 `readOnlyReason`，先解决只读状态。

1. 用 `inspect_camera_studio` 取得场景 revision。新建空网格时调用 `edit_camera_studio_stage`，传入 `{sceneId, expectedRevision: revision, operation: {type: "createMesh", name: "台面"}}`，记录回执的 `operation.objectId`。已有模型直接使用其 ID。首次拓扑写入会把参数模型的求值结果转成可编辑网格。需要保留实时参数时继续使用 `editModifiers`。
2. 调用 `inspect_camera_studio_model({sceneId, objectId, topology: true, offset: 0, limit: 64})`。每次同时分页读取顶点、边和面，按 `topology.totals` 翻页，limit 最大 256。只用返回的稳定 ID，不用数组下标。不同页的 revision、inputHash、generation 必须一致。
3. 以局部 Y 向上、米为单位。下例的 view 是上一步结果。将参数交给 `edit_camera_studio_stage`。

```js
const input = {
  sceneId, expectedRevision: view.revision,
  operation: {
    type: "editTopology", objectId,
    expectedInputHash: view.inputHash,
    expectedGeneration: view.topology.generation,
    ops: [{op: "polyline", closed: true, points: [[0,0,0],[2,0,0],[2,0,-1],[0,0,-1]]}]
  }
}
```

4. 每批执行后重新检查模型并更新三项版本值。可用 `fill` 传闭环 edges，再用 `extrude` 传 face 和 delta。检查回执 selection、remap 和 diagnostics 中的 boundary、nonManifold。冲突时重新定位元素，禁止直接重放。
5. 每批 1 到 64 项，修改器单独提交。可用 `createVertex`、`connect`、`merge`、`delete`、`duplicate`、`transform` 和 `slide`。transform 使用列主序 16 项矩阵，可附带 proportional。slide 只选顶点或边，factor 在 -1 和 1 之间且不能为零。`polyline`、`join` 和 `separate` 各自单独提交。折线最多 32 点。分离前核对 selectedObjectIds 中已选中目标静态物体，分离后核对 created 和 remaps。

也可用 Scene Pipe 创建可复现的几何体。内层 Geometry Pipe 使用 Z 向上，按本页的预检和执行流程提交下列脚本。

```text
part = solid("result = mesh() | vertex(\"a\",0,0,0) | vertex(\"b\",2,0,0) | vertex(\"c\",0,1,0) | face([\"a\",\"b\",\"c\"]) | extrude(\"all\",0.2)")
```

## 上下文条件

脚本依赖当前选区时，在 Scene Pipe 首句写入所需条件。下例要求视口处于物体模式、选中一件物体且移动操作可用。

```text
require_context(mode="object", region="viewport", selectionCount=1, operator="transform.move")
pause()
```

预检和执行都会检查条件。operator 只验证可用性。选区数量相同也可能换了物体，另用 inspect_camera_studio 核对 selectedObjectIds。遇到 CONTEXT_CHANGED 先复查上下文、场景版本与已完成步骤。首句条件不会锁定后续交互，脚本中途失败也不会回滚先前步骤。
