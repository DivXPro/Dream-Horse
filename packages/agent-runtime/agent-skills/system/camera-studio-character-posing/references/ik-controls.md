# 用 IK 控制人物

1. 用 `list_camera_studio_resources` 传 `sceneId`、`kind: "poseControls"`、`objectId` 和明确的 `timeSeconds`。每条记录的 `id` 才是 `adjustPose.targets[].pointId` 的值。记录 `position` 和需要旋转时的 `quaternion`、`canRotate`。只有表中缺少所需控制点且返回 `nextOffset` 时再翻页。若控制点不可用，先确认场景、模型已加载、时间和骨架兼容性，再考虑兼容预设或已知骨骼数据。
2. 用实际测得的位置确定目标。`position: {x,y,z}` 是绝对世界坐标，`+Y` 向上。把「抬高 10 厘米」落实为读取的坐标加上相应世界位移。把「向前」按角色当时朝向换算，必要时参考 `hips:front` 与 `hips` 的差向量在水平面的投影，或通过预览确定朝向。`L`、`R` 指人物的左、右。用户明确指画面左右时按目标机位判断。道具的 `position` 通常是模型原点，用预览和可取得的几何信息定位实际扶手、座面或台面。道具有动画时，可先用 `seekTimeline` 将 Agent 播放头移到目标时刻并重新查看对象。
3. 选用已返回的控制点。常用 `armL` / `armR` 是腕部，`legL` / `legR` 是足部，`hips`、`chest` 和 `head` 控制骨盆、胸和头。`legL:elbow` / `legR:elbow` 对应膝部；如有 `:elbow-direction`、`:knee-direction`、`:palm`、`:heel` 或 `:toe`，可用于核对弯曲方向和接触。只有 `canRotate: true` 的点可提交世界四元数 `{x,y,z,w}`。从当前四元数和确认的旋转轴计算目标方向并归一化。姿势接触需要位置和朝向时，可在同一个目标传两项。
4. 调用 `edit_camera_studio_stage`，在一条 `adjustPose` 里提交同一人物、同一时刻、同一种模式的目标。求解按 `targets` 的顺序执行。先处理影响全身的重心与躯干，再处理依赖它的局部约束。`local` 适合单条肢体的小幅调整。`fullbody` 适合躯干配合或多个接触点，把需要维持的支撑和新的接触放在同一次求解中，并在回读后确认是否达成。需要从全身调整切换到局部微调时，先读全身调整后的实际点位。
5. `adjustPose` 将姿势写入离 `timeSeconds` 最近的编辑器帧，`poseControls` 使用相同的帧对齐规则。默认姿势用预设或已知骨骼局部变换设置。写入回执包含请求目标，实际求解位置从同一时刻的控制点回读。需要精确报告帧位时使用已确认的编辑器帧时间。偏差明显时先定位最先失配的条件，缩小位移、换合适的模式或重选底姿后再验收。触及可达性限制时说明仍有偏差的具体部位。

## 调用示例

例如用户要求「1.5 秒时只把右手抬高 10 厘米」。查询得到该帧 `armR` 的位置是 `{ "x": 0.32, "y": 1.10, "z": 0.45 }`。以当前场景、人物和版本对应的真实值替换示例，并只提交位置。

```json
{
  "sceneId": "scene-1",
  "expectedRevision": 12,
  "operation": {
    "type": "adjustPose",
    "objectId": "model:Actor",
    "timeSeconds": 1.5,
    "mode": "local",
    "targets": [{ "pointId": "armR", "position": { "x": 0.32, "y": 1.20, "z": 0.45 } }]
  }
}
```

回读右腕高度，并用 `timesMs: [1500]` 检查右手抬起、肘部方向自然，躯干与支撑腿没有明显跟随。

## 动画中的关节与接触

DreamBird 2.7 的 adjustPose 继续接受 local 或 fullbody。需要直接旋转关节、镜像或在一个时间区间锁定手脚时，加载 camera-studio-production 的 references/workbench-24.md。使用 Scene Pipe 的 fk、mirror_pose、ik_contact 和 list_contacts。先核对人物 ID、控制点与时间范围，再预检脚本。不要向 adjustPose 传入 fk。自动插帧是会话状态，结束后恢复用户原有设置。
