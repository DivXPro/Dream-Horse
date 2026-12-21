# DreamBird 2.13 建模

先查 `inspect_camera_studio_context({sceneId})` 的 modeling、topologyOperations、busy 和 readOnlyReason。预览占用、无编辑权限或租约已失效时停止写入。先用 [Scene Pipe](scene-pipe.md) 的预检与执行流程提交下面独立的脚本，避免逐顶点调用工具。每段用预检返回的 revision，保留回执 operation.objects。已有物体需精确修改时再读取局部拓扑。

用 `preview_camera_studio_frames({sceneId,observe:"scene",quality:"draft"})` 检查整体，发现问题后以 `observe:"object "+objectId` 隔离四视图。只对有疑问的细节取 high。对照尺寸和诊断修正参数，再复查相同视角。不要把整张顶点表放入回复。

## 修改器栈与布尔工具

先确认 `inspect_camera_studio_context` 的 `modeling.operations` 包含所需操作。对目标和刀体分别调用 `inspect_camera_studio_model`，使用同一场景 revision 检查两者均已就绪、为不同对象、网格封闭且能作为布尔输入，并在提交时传入目标的 `inputHash`。通过 `edit_camera_studio_stage` 的 `editModifiers` 操作提交修改器栈，刀体在 `operand` 中使用完整 `model:...` ID。不要通过 `append` 添加 `kind:"boolean"`，也不要传入内部 `source` 或三角面数组。

- `{"op":"boolean","id":"op1","operand":"model:Tool","operation":"difference","linked":true}` 在目标上添加布尔修改器。`operation` 可为 `difference`、`union` 或 `intersection`。`linked:true` 让结果随后续刀体几何和变换更新，`linked:false` 保存提交时的几何快照。
- `{"op":"setBooleanOperand","id":"op1","operand":"model:OtherTool","linked":true}` 替换现有布尔修改器的刀体，保留启停状态；`linked` 决定新刀体是否继续联动。
- `{"op":"freeze","id":"op1"}` 捕获当前联动刀体的几何并解除联动。仅对带联动来源的布尔修改器使用，用户未明确要求固定几何时保留联动。
- `{"op":"duplicateModifier","id":"op1","newId":"op2"}` 把现有修改器复制为参数相同的禁用副本。布尔副本保留当前联动关系；调整参数或位置间距后，再用 `setEnabled` 启用。基础倒角和矩形开口不支持复制。
- `{"op":"setParam","id":"op1","field":"operation","value":"union"}` 可切换布尔类型；`setEnabled`、`move` 和 `remove` 用于管理修改器栈。

提交后重新调用 `inspect_camera_studio_model`，核对修改器顺序、启停状态、`operation`、`linked` 和 `operand`。保留原刀体，除非用户明确要求删除。修改器操作可放在同一原子批次，拓扑操作另批提交。共享场景沿用同一 `edit_camera_studio_stage` 参数，由宿主按协议 4 预检并提交。

## 墙体、门框和窗框

在空白副本中创建三个静态件。示例只切空门框和窗框，墙体保持完整，便于演示来源恢复。布尔刀体穿出两侧。重切同一位置前先核实已有开口，遇到相交壳体先检查输入。

```pipe
wall = solid("result = box(5,0.16,3)",name="墙体")
door = solid("result = box(1.1,0.2,2.2) | cut(tool=box(0.94,0.4,2.22,z0=-0.1))",name="门框") | position(-1.3,0,0.22)
win = solid("result = box(1.4,0.2,1.2) | cut(tool=box(1.24,0.4,1.04,z0=0.08))",name="窗框") | position(1.2,0.9,0.22)
```

以下 JS 供已有工具客户端执行。令 `call(name,input)` 调用同名 Agent 工具，成功返回解包后的回执，失败抛错。在物体模式下沿用同一 sceneId 和编辑会话，宿主为每条建模写命令单独授予租约。`created` 是上面创建三件物体的执行回执。不要将 JS 发给 Pipe。每次调用 selectModels 都会替换当前选区。

```js
const read = (objectId, topology = false) =>
  call('inspect_camera_studio_model', {sceneId, objectId, topology})
const write = (expectedRevision, operation) =>
  call('edit_camera_studio_stage', {sceneId, expectedRevision, operation})
const {wall, door, win} = created.operation.objects
async function layer(other, depth) {
  const before = await read(wall)
  const expectedDepth = other ? depth - 1 : depth + 1
  if (before.sources?.issue || (before.sources?.depth ?? 0) !== expectedDepth)
    throw Error('先检查来源')
  const objectIds = other ? [wall,other] : [wall]
  await write(before.revision, {type:'selectModels', objectIds})
  const script = 'require_context(mode="object")\na = object(' + JSON.stringify(wall) + ')\n' +
    (other ? 'b = object(' + JSON.stringify(other) + ')\nmeshJoin([a,b])' : 'meshSeparate(a)')
  const plan = await call('validate_camera_studio_pipe', {sceneId, script})
  if (plan.revision !== before.revision) throw Error('场景已改变')
  const saved = await write(plan.revision, {type:'executePipe', script})
  const after = await read(wall)
  if (after.revision !== saved.revision || after.sources?.issue || (after.sources?.depth ?? 0) !== depth)
    throw Error('重新核对来源与场景版本')
  return after
}
await layer(door, 1)
await layer(win, 2)
await layer(null, 1)
await layer(null, 0)
```

每次只恢复上次合并的一层。按新的 `placementId` 找实例，用 `sourceId` 追溯几何，旧工程可能没有来源 ID。回读场景，核对修改器、变换、材质、UV 和顶点色。整体平移可传递；局部改形、旋转缩放、底色改变或来源多义时检查 `sources.issue`。不要擅自改用松散块分离。单次 2–64 个对象，最多 16 层，关注 sources.units 和文档上限。

直接用 editTopology 时，把 `{op:"join",targets:[...]}` 或 `{op:"separate",mode:"sources"}` 单独提交。主对象和其余目标均带各自的 objectId、expectedInputHash、expectedGeneration。targets 中排除主对象，全部来自同一 revision。

## 家具连续边倒角

```pipe
desk = solid("result = mesh() | vertex('a',0,0,0) | vertex('b',2,0,0) | vertex('c',2,1,0) | vertex('d',0,1,0) | polyline(['a','b','c','d'],closed=true,edges=['front','right','back','left']) | face(edges=['front','right','back','left'],name='panel') | extrude(face='panel',delta=[0,0,0.12]) | bevelEdges(edges=['front','right'],amount=0.03,segments=4,profile=0.5) | validate(solid=true)",name="桌板")
```

segments 为 1–32，profile 为 0–1，宽度小于相邻短边的一半。倒角后重新检查已拆分的边。

## 柜门和墙裙区域挤出

```pipe
cabinet = solid("result = mesh() | vertex('a',0,0,0) | vertex('b',0.6,0,0) | vertex('c',0.6,0,0.8) | vertex('d',0,0,0.8) | face(vertices=['a','b','c'],name='lo') | face(vertices=['a','c','d'],name='hi') | extrude(faces=['lo','hi'],mode='region',delta=[0,-0.04,0]) | validate(solid=true)",name="柜门")
trim = solid("result = mesh() | vertex('a',0,0,0) | vertex('b',3,0,0) | vertex('c',3,0,0.9) | vertex('d',0,0,0.9) | face(vertices=['a','b','c','d'],name='front') | extrude(faces=['front'],mode='region',delta=[0,-0.02,0]) | validate(solid=true)",name="墙裙") | position(1,0,0)
```

Geometry Pipe 局部 Z 向上。区域用 delta，沿法线或独立面可将 `mode='region',delta=[0,-0.04,0]` 换为 `mode='normal',distance=0.04` 或 `mode='individual',distance=0.04`。建议在单面墙裙上试独立挤出。柜门的相邻共面面片独立挤出可能产生重合侧壁，需封闭时优先用区域。

## 不等长环桥接和栅格补面

```pipe
link = solid("result = mesh() | vertex('a',0,0,0) | vertex('b',1,0,0) | vertex('c',1,1,0) | vertex('d',0,1,0) | vertex('e',0,0,1) | vertex('f',1,0,1) | vertex('g',0.5,1,1) | polyline(['a','b','c','d'],closed=true,edges=['ab','bc','cd','da']) | polyline(['e','f','g'],closed=true,edges=['ef','fg','ge']) | bridgeLoops(edges=['ab','bc','cd','da','ef','fg','ge'],cuts=1,twist=0) | face(vertices=['d','c','b','a']) | face(vertices=['e','f','g']) | validate(solid=true)",name="方转三角接头")
patch = solid("result = mesh() | vertex('a',0,0,0) | vertex('b',1,0,0) | vertex('c',1.2,1,0) | vertex('d',0,1,0) | polyline(['a','b','c','d'],closed=true,edges=['ab','bc','cd','da']) | gridFill(edges=['ab','bc','cd','da'],span=1,offset=-2) | solidify(0.02)",name="补板") | position(2,0,0)
```

桥接两个独立简单环，cuts 为 0–32，twist 为 ±1024 以内的整数。栅格填充只接收一个简单偶数环，span 从 1 到边数一半减一，offset 为 ±2048 以内的整数。出现折叠时检查绕序和端点配对。solid 的几何输出必须封闭且绕序一致。示例给桥接环的两端加盖，并用 solidify 为栅格补板添加厚度。

## 穿透折线切割

```pipe
part = solid("result = box(1,1,1)",name="切割样件")
meshKnife(part, [[[-0.5,0.25,0.5],[0.1,0.6,0.5],[0.5,0.65,0.5]],[[-0.5,0.25,-0.5],[0.1,0.6,-0.5],[0.5,0.65,-0.5]]])
```

网格路径为局部 Y 向上，每层独立提供 2–512 个点。每条路径占用一个修改器，先查剩余额度。不要把前后面连成一条穿过空隙的折线。

## 诊断和单孔修复

沿用上文 read、write。只在测试副本新建以下样件，用 sampleReceipt 保存执行回执。示例仅删除样件的顶面，保留边界。

```pipe
sample = solid("result = box(1,1,1)",name="补洞测试盒")
```

```js
const sample = sampleReceipt.operation.objects.sample
const edit = (v, ops) => write(v.revision, {
  type:'editTopology', objectId:v.objectId, expectedInputHash:v.inputHash,
  expectedGeneration:v.topology.generation, ops
})
const start = await read(sample, true)
const positions = new Map(start.topology.vertices.map(v => [v.id,v.position]))
const top = start.topology.faces.filter(f =>
  f.vertices.every(id => Math.abs(positions.get(id)[1]-1) < 1e-5))
if (top.length !== 1) throw Error('需要未编辑的单面盒顶')
await edit(start, [{op:'delete',mode:'onlyFaces',selection:{faces:[top[0].id]}}])
const open = await read(sample, true)
const d = open.topology.diagnostics
console.log(d)
```

确认四条 boundary 边构成刚才移除的单个简单环。交互端先在网格检查面板预览补洞，取消后再继续，若已点应用请直接复查。无头端先核实边界和多视图，有歧义就停止。只对上述样件执行下段，真实工程不得默认填掉所有开口。

```js
if (d.incomplete !== false || d.nonManifold.length || d.nonManifoldVertices.length ||
    d.intersections.length || d.inconsistent.length || d.boundary.length !== 4)
  throw Error('存在其他缺陷或检查不完整')
await edit(open, [{op:'fill',edges:d.boundary}])
const repaired = await read(sample, true)
const check = repaired.topology.diagnostics
if (!check.solid || check.incomplete !== false || check.boundary.length)
  throw Error('修复后仍需检查')
console.log(check)
```

确认 solid 为真、boundary 为空且扫描完整。intersections 是相交面 ID 对，inconsistent 是绕序冲突边。检查有上限，不能据空数组保证没有自交。对非流形分支或交叉壳体先定位来源，再修改生成参数。

## 引用失效

优先对稳定 ID 操作，按回执 selection、remap 和新一代 topology 重新定位。布尔、倒角、扫掠等生成几何仅在构造路径唯一时可恢复。检查 warnings 和 modifiers 中的 refs。需要语义面时用 `inspect_camera_studio_model({sceneId,objectId,faces:true,offset:0,limit:32})`，按 totalFaces 翻页。无法唯一匹配时回到修改器输入重新选择，确认完整局部 XYZ 后用 editModifiers 的 reselect 提交 id、anchors 和所需分段参数，禁止猜测最近的面或沿用旧哈希。
