# 制片画布:素材列 → 胶卷节点 → 拍摄节点

日期:2026-11-04
状态:已实施。web 81 文件 612 用例 / script-core 30 文件 210 用例全绿,tsc 干净。
评审决定(已并入):aspectRatio 仅显式选择时发送;画幅与首帧不匹配接受现状;
道具按当前选中卷收集。

## 意图

开拍/成片节点今天是个"全家桶":分镜时间轴、添加分镜、就绪清单、接力/关键帧、
开拍、成片播放全塞在一个节点;地点/人物参考列虚线连到各分镜,分镜各自是独立
节点。用户要把画布改成**数据流向明确的节点图**:

```
素材列(参考)          胶卷节点              拍摄节点
场地卡  ─╮              ┌────────────┐      ┌──────────────┐
人物卡  ─┤ (虚线)        │ 分镜卡列表  │      │ 就绪清单      │
人物卡  ─┼─────────────→│ 时间轴      │─────→│ 拍摄设置      │
道具卡  ─╯              │ + 添加分镜  │(实线)│ 开机拍摄      │
                       └────────────┘      │ 成片播放/版本 │
                                            └──────────────┘
```

- 分镜**不再是独立节点**:整卷的分镜卡 + 时间轴 + 添加分镜收进一个「胶卷节点」。
- 素材列新增**道具**参考卡(从本卷分镜 @道具 mention 收集)。
- 拍摄节点承载**全部生成设置**,包括新增的画幅比例。
- 顶部工具条的设置控件(美术风格/清晰度/制作水平)移除,设置收口到拍摄节点。

## 目标

1. 三列布局:素材参考列(场地/人物/道具)→ 胶卷节点 → 拍摄节点。
2. 素材节点只连拍摄节点(虚线 reference);胶卷节点实线(main)连拍摄节点。
3. 分镜编辑能力不丢:文本编辑(@mention)、分镜图生成/重生成、时长色点、
   移动到胶卷、删除——全部以「分镜卡」形式保留在胶卷节点内(非 React Flow 节点)。
4. 时间轴(RollTimeline)、添加分镜(空白/引用剧本)留在胶卷节点。
5. 拍摄节点:就绪清单、开机拍摄/拍摄中/失败重试、关键帧降级/截断提示、
   成片播放与历史版本;新增设置区:美术风格、画幅比例、清晰度、制作水平、
   接力、关键帧、总时长预算。
6. 画幅比例(aspectRatio)落地:schema 加字段 + 拍摄时传入 videoGen.createJob。
   **仅用户显式选择时才发送**;未选择时不传,保留服务端 Kling 4 的
   `aspectRatioExplicit=false` → Omni adaptive 路径(跟随首帧/参考图)。
7. 道具参考卡:**当前选中卷**分镜 mentions 里的 propId 并集(按出场顺序去重),
   切卷时道具卡跟随变化;展示道具名/道具图,缺图可生成(链路同地点/人物)。

## 非目标

- 不改 videogen 服务端(aspectRatio 已支持,默认 16:9 / adaptive)。
- 不改 RollStrip / SceneRail / 接力链 rollSequence / 统计。
- 不改 brief 结构(道具暂不进入 brief,仅画布展示与参考图;后续如需再说)。
- 不做分镜在胶卷节点内的拖拽排序(今天也没有)。
- 不做画幅感知的分镜图生成:首帧/关键帧图仍为 1920×1080;用户选非 16:9
  画幅时接受首帧与画幅不匹配的现状(provider 自行处理),不就绪清单加警告。

## 反目标(做了就算失败)

- 分镜仍以独立 React Flow 节点存在。
- 设置同时出现在顶部工具条和拍摄节点(双写入口)。
- 丢掉任何现有交互(移动到胶卷、引用剧本分镜、版本取消选中等)。

## 数据模型

`ProductionSettingsSchema` 新增:

```ts
/** 画幅比例;缺省服务端默认 16:9。 */
aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', 'adaptive']).optional(),
```

旧快照无此字段,解析天然兼容。`aspectRatio === 'adaptive'` 时同样直接传
(服务端允许 adaptive)。

`Prop` 实体已有 `imageAssetId`(prop-asset-library 已落地),无需 schema 变更。

## 结构改动

### flow-model.ts

- `FlowNodeKind`:`'roll' | 'location' | 'character' | 'prop' | 'shoot'`
  (去掉 `'shot'`)。
- `SceneFlowInput`:`shots` 保留(胶卷节点内容),新增 `props: Prop[]`;
  `location`/`characters` 不变。
- 节点:`location:*` / `character:*` / `prop:*` / `roll`(每画布一个)/
  `shoot`。位置持久化继续走 `SceneProduction.nodePositions`(含 roll)。
- 边:素材 → shoot(reference);roll → shoot(main)。不再有 shot 相关边。
- `FlowNodeModel` 不再携带 `shot`;`prop?: Prop` 新增。
- 删除 `SHOT_ROW_DY` 等分镜布局常量,保留参考列步长。

### nodes.tsx

- `ShotFlowNode` → `ShotCard`(普通 React 组件,不再含 Handle/NodeShell),
  props 增加 `index`;全部现有交互保留,testid 不变(`flow-shot-*`)。
- 新增 `RollFlowNode`:NodeShell 标题「胶卷 N」,内部渲染 ShotCard 列表 +
  RollTimeline + 添加分镜区(从 ShootFlowNode 搬来,testid 不变:
  `flow-timeline-*`、`flow-add-shot*`、时长 tab `flow-shoot-budget-*`
  改名为 `flow-roll-budget-*` 并同步测试)。
- 新增 `PropFlowNode`:与 Location/Character 参考节点同构,
  生成链路 targetAssetType `'prop_image'`、binding field `'imageAssetId'`。
- `ShootFlowNode`:移除时间轴/添加分镜/总时长 tabs 至 RollFlowNode;
  新增设置区(风格/画幅/清晰度/制作水平/接力/关键帧/总时长预算),
  顶部摘要行(风格 · 清晰度 · 水平 · 时长)保留但反映最新设置。
- `ShootFlowNode` 需要 `updateSettings`(经 flow-context 注入)。

### flow-context.ts

`ProductionFlowContextValue` 增加 `updateSettings(patch: Partial<ProductionSettings>)`。

### ProductionView.tsx

- 顶部工具条移除:美术风格 Select + 自定义输入、清晰度 Select、制作水平 Select;
  保留已省略过滤与统计。
- `sceneInputs` 不变;道具按**当前选中卷**收集:`currentRollModel.shots`
  的 mentions 里 propId 并集(出场顺序去重),映射 entityStore.getProp,
  过滤 null,传入 `buildSceneFlow`。
- `buildSceneFlow` 传入 `props`;`onNodeDragStop` 去掉 `shot:` 分支
  (shot.canvasX/canvasY 字段留在 schema 不清理,仅不再读写)。
- `flowContext` 增加 `updateSettings`。
- 视频生成 `createJob` 调用(在 ShootFlowNode.shoot)仅在
  `settings.aspectRatio !== undefined` 时携带 `aspectRatio`。

### 测试

- `flow-model.test.ts`:改为新节点/边结构(无 shot 节点;roll → shoot 主线;
  prop 参考节点)。
- `ProductionView.test.tsx`:testid 调整(`flow-shoot-budget-*` →
  `flow-roll-budget-*`);设置相关用例(美术风格进入生图 brief 等)改从
  拍摄节点设置区操作;新增:aspectRatio 传入 createJob、道具卡出现/去重、
  分镜卡在胶卷节点内且当前卷过滤仍生效。
- @xyflow/react mock 不变。

## 实施顺序(TDD)

1. schema `aspectRatio` + script-core 测试。
2. flow-model 新结构(节点/边)+ 单测。
3. nodes.tsx 拆分(ShotCard/RollFlowNode/PropFlowNode/ShootFlowNode)+
   flow-context `updateSettings`。
4. ProductionView 接线 + 工具条移除 + props 收集。
5. 全量回归(web + script-core)+ tsc。

## 留给实施者的决定

- 设置区控件复用现有 Select/Tabs 样式,不引入新组件。
- 道具卡生成提示词:`${prop.name}道具图`(与人物/地点同风格)。
- `flow-roll-budget-*` 的改名是唯一有意的 testid 变更,其余保持以缩小测试 diff。
