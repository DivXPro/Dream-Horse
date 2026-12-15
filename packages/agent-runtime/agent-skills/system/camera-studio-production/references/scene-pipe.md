# DreamBird 原生建模与 Scene Pipe

仅在当前宿主提供以下工具时使用。先用 `inspect_camera_studio` 核对剧目中的目标场景、选择和时长。需要保留原场景时，先按主指南复制并打开副本。

1. 调用 `validate_camera_studio_pipe`，参数为 `{sceneId, script}`。传入完整脚本文本。检查 `steps`、`assetIds`、`revision`。预检不修改场景，几何求值、骨架适配和轨道冲突仍可能在执行时失败。
2. 调用 `edit_camera_studio_stage`，传入 `{sceneId, expectedRevision: revision, operation: {type: "executePipe", script}}`。脚本必须与预检一致。版本冲突后重新检查场景并预检。每个底层命令分别提交，出错或超时后先重新查看场景，不能直接重跑。
3. 从回执 `operation.objects` 取变量对应的对象 ID，`stripIds` 为动作条，`clipIds` 为路径动画块。跨脚本用 `object("model:实际ID")` 引用已有对象。变量只在一次执行中有效。导出交付用宿主提供的摄影棚导出工具并核实保存回执。Pipe 的 `jobIds` 只代表任务已提交。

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

只对 recipe 修改器设置 code。还可用 `setEnabled` 配合 enabled、`move` 配合 direction（1 或 -1），以及 `remove`。每次最多 32 项。修改后重新检查几何统计与修改器顺序。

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

frame 是从 0 开始的帧号。等待回执，读取 operation.assetId 和实际名称。同内容可能复用已有条目，同名不同内容可能自动改名。原生模型仍在源场景中，入库的 GLB 为静态副本，模型库按需生成缩略图。首次入库不会新增场景实例。需要更多同款时才用 placeModel 传入 assetId、position 和独立名称。跨场景先打开同剧目的目标场景并重新读取版本。超时后先查模型库，避免重复操作。
