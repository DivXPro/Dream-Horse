# DreamBird 多对象与动画编辑流程

先用 `inspect_camera_studio_context` 检查 busy、可用操作和只读原因。用户正在拖动时等其结束。用 `inspect_camera_studio` 取得场景版本和真实对象 ID。下文的结构化操作均作为 `edit_camera_studio_stage({sceneId, expectedRevision, operation})` 的 operation。每次写入后更新版本。

## 多网格与高级操作

用 [Scene Pipe](scene-pipe.md) 创建新网格，先以 `validate_camera_studio_pipe` 预检，再用相同脚本和预检版本执行 `executePipe`。示例会添加两个闭合的三角形线框。

```pipe
left = mesh()
right = mesh()
meshEdit([left, right], ["[{\"op\":\"polyline\",\"points\":[[0,0,0],[1,0,0],[1,0,1]],\"closed\":true}]", "[{\"op\":\"polyline\",\"points\":[[0,0,0],[0,1,0],[1,1,0]],\"closed\":true}]"])
```

编辑已有网格时，对每个对象调用 `inspect_camera_studio_model` 并传 `topology:true`，分页读取稳定的边 ID。所有结果须来自同一场景版本。下例仅示意字段，按查询结果替换值。

```json
{
  "type": "editMeshes",
  "targets": [
    {"objectId":"model:A","expectedGeneration":2,"expectedInputHash":"hashA","ops":[{"op":"bevel","edges":[5],"amount":0.02}]},
    {"objectId":"model:B","expectedGeneration":4,"expectedInputHash":"hashB","ops":[{"op":"dissolve","edges":[7]}]}
  ]
}
```

2～64 个不同网格共用一次提交和撤销。读取 operation.results 中各自的 inputHash、generation、selection、remap 和 diagnostics。单网格用 editTopology。join 与 separate 分别单独提交。bridge 支持两个不等长简单环和 cuts、twist，gridFill 支持偶数环的 span、offset。bevel 使用局部长度 amount，可加 segments 和 profile。详见 [DreamBird 2.7 建模](modeling-27.md)。多对象 meshEdit 的原子性只覆盖这一步，先前创建的对象会保留。遇到冲突重新读取全部目标和版本，禁止沿用旧 ID 重放。

## 动画分层与曲线

查询 animationTracks 取得轨道 id 和 clips[].id。读取现有混合设置，避免覆盖其他轨道。下列操作逐条提交，使用实际 ID。

- `{"type":"setTrackBlend","objectId":"model:A","trackId":"upper","blend":"additive","influence":0.6}`。可用 replace、mute、solo。
- `{"type":"setClipBlend","objectId":"model:A","clipId":"wave","mask":"right_arm","blendInMs":200,"blendOutMs":150}`。可用 upper_body、lower_body、arms、full 或按真实骨名提供 weights。混合区间不超过片段时长。
- 先用 `get_camera_studio_action` 读取通道与键，使用源动作毫秒。默认仅修改当前条，用户明确要求且 canApplyToAll 时才选 scope 为 all。
- `{"type":"editActionKeys","objectId":"model:A","clipId":"walk","keys":[{"channel":{"kind":"bone","boneName":"Hips"},"timeMs":200}],"edit":{"kind":"move","deltaMs":100}}`。duplicate 同样使用 deltaMs，copy 传 toTimeMs，scale 传 pivotMs 和 factor，delete 只传 kind。碰撞或越界先重新读键。
- `{"type":"setActionCurve","objectId":"model:A","clipId":"walk","channel":{"kind":"bone","boneName":"Hips"},"timeMs":200,"component":"position.y","curve":{"interpolation":"bezier","handles":[0.3,0.02,0.7,-0.02]}}`。手柄横向为区间比例，纵向为值偏移。curve 传 null 恢复默认。回读 componentCurves。

## 人物姿势与运动

跨脚本用 object 重新绑定。替换示例 ID，检查骨架及素材可用性。Scene Pipe 的位置和关键帧时间以秒计，带 Ms 后缀的参数用毫秒。

```pipe
actor = object("model:Actor")
actor | pose_status() | list_contacts() | motion_path()
```

执行后按顺序读取 operation.motion 中的 tool 和 data。validate 只做预检。下表调用接在 actor 后，按需要选择，避免自动执行整套操作。

| 用途 | Pipe |
| --- | --- |
| 关节局部旋转与镜像 | `fk("armL",[0,0,0.2,0.98],limits=true)`、`mirror_pose("leftToRight")` |
| 现场编辑自动插帧 | `auto_key(action="enable")` 或 disable。先询问是否改变会话设置。检查待处理姿势后用 `pending_poses(action="keyAll")`。仅在明确要求丢弃时使用 discard |
| 接触约束 | `ik_contact(action="add",limb="rightHand",startMs=400,endMs=1200,fadeMs=100)`，移除用 `ik_contact(action="remove",contactId="实际ID")` |
| 动作衔接 | `match_motion(fromStripId="A",toStripId="B",blendMs=150,phaseWindowMs=350)` |
| 轨迹 | `display_path(action="select",position=1)`、`move_path_key(position=1,x=1.5)`，仅修改该时刻已插帧的局部位置轴 |
| 全序列烘焙 | `bake_motion(fps=30)`。暂停并退出动作编辑，确认无待插帧姿势后执行。保留源动作，避免重复烘焙 |
| 精修 | `refine_action(stripId="A",operation="simplify",tolerance=0.01)`。另可选 smooth、remap、loop |

接触点省略时使用当前末端位置。指定 targetId 时 point 相对目标，否则为世界坐标。同一肢体的区间不能重叠。衔接需要已加载、同根的全身替换片段，可能裁短入场动作。检查衔接前后、接触起止及末帧，确认手脚可达、根运动和遮罩符合预期。脚本中途失败时先查已完成的改动，不能假设整段回滚。
