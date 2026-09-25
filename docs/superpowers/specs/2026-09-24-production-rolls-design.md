# 制片多胶卷设计(2026-09-24)

前序:`2026-09-23-production-flow-redesign-design.md`(每场一个 flow)落地后,
发现缺失**胶卷(Roll)层级**:一个场次可有多个胶卷;制片文字分镜是对「一段视频」
(大模型单次可生成,上限约 15s)中各分段的描述,整卷一次开拍生成。

参考 Laper(实测 `无人生还` 项目制片页):场次 tab 下是一条胶卷卡条,每卡 =
名称 + 开机拍摄,右上角「+ 添加胶卷」;胶卷卡拉边到自己的内容簇;分镜节点有
成片时长预设(5s/8s/10s/15s)与每镜时长 chip。本设计吸收其「胶卷为开拍单元」
模型,布局适配 DreamLoom 既有的左→右 flow。

## 数据模型

### 新增 ProductionRoll

```ts
ProductionRoll = {
  id: ProductionRollId
  episodeId, sceneId
  order: number            // 场内顺序
  name?: string            // 默认展示「胶卷 N」
  keyframeMode?: 'firstShot' | 'manual'   // 从 SceneProduction 下沉
  continuity?: 'natural' | 'lastFrame'    // 从 SceneProduction 下沉
  videoSelectedAssetId?: string           // 从 SceneProduction 下沉
  createdAt: number
}
```

- `ProductionShot` 新增 `rollId`;`order` 语义改为**卷内顺序**(删除分镜时卷内重排)。
- `WorkspaceSnapshot.productionRolls` 为可选 record;旧快照无此字段 →
  加载/读取时按场景合成:每场景一卷(默认名「胶卷 1」),该场既有 shots 全部归入。
- `SceneProduction` 保留:`excludedFromProduction`、`nodePositions`;
  `keyframeMode/continuity/videoSelectedAssetId` 的读取迁移到 roll
  (旧值在迁移时带到合成的那一卷);`budgetSec`/`storyboardAssetId` 继续封存不读。
- 视频任务:`CreateVideoJobBody` 新增可选 `rollId`;服务端落库。
  `useVideoGenJobs` 的版本/进行中/尾帧分组键由 sceneId 改为 rollId
  (无 rollId 的旧 job 按 sceneId 归到该场第一卷展示)。

### 时长约束

- 常量 `ROLL_MAX_SEC = 15`(模型单段上限;将来可升级读 provider `durationRange`)。
- 每段分镜时长 **≥ 1s**:时长输入小于 1 时夹紧为 1。
- 每卷 **Σ ≤ 15s**:超出不是硬阻断编辑,但进入开拍就绪清单(见下),胶卷卡标红。

## 画布布局(泳道式)

每个胶卷一条横向泳道,按 roll order 上→下排列:

```
[胶卷A卡]──实线──>[分镜A1][分镜A2]…──实线箭头──>[开拍A节点]
                     ↑ 虚线(参考列:地点/人物,场级共享)
[胶卷B卡]──实线──>[分镜B1][分镜B2]…──实线箭头──>[开拍B节点]
```

- **胶卷卡**(泳道左端,对应 Laper 的胶卷卡):
  名称(点击改名,默认「胶卷 N」)、Σ时长/15s badge(超出标红)、
  菜单:重命名、删除胶卷。实线连向本卷各分镜(Laper 同款锚点边)。
- **分镜节点**:同现状(文本 + 时长 + 分镜图),新增菜单项「移动到胶卷 ▸」
  (枚举本场其他卷;不做拖拽跨道)。
- **开拍节点**(每卷一个,泳道右端):就绪清单、接力、关键帧模式、
  开机拍摄、成片播放与版本——逻辑同现状,数据源由场次改为本卷。
- **添加**:
  - 「+ 添加胶卷」入口(顶部工具条,参照 Laper 右上角)→ 追加到本场末尾;
  - 每卷尾部「+ 空白分镜」与该卷的「引用剧本分镜」(归属该卷)。
- 空卷允许存在,胶卷卡显示「空」;只有空卷才可一键删除,非空卷删除需二次确认。

### 删除胶卷(决策:连分镜一起删)

删除非空卷 → AlertDialog 二次确认(「删除胶卷 N 及其 X 个分镜?」)→
整卷分镜一并删除,卷 order 重排。场统计同步减少。

## 尾帧接力(决策:胶卷间 + 跨场次)

全剧胶卷按 (场景 order, 卷 order) 排出全局序列:

- 卷的「上一卷」= 同场 order-1 的卷;本场第一卷 → 上一未移除场次的最后一卷。
- 接力源 = 上一卷最近成片的尾帧;「首卷」仅指全剧第一卷(无上一卷,接力项禁用)。
- 接力/独立生成为每卷设置(`ProductionRoll.continuity`)。

## 开拍链路

- 每卷独立一次生成:`durationSec = Σ本卷分镜时长`;timeline = 本卷分镜分段描述;
  首帧/手动关键帧/尾帧接力逻辑不变,取值范围由场次改为本卷。
- 就绪清单(每卷):
  1. 绑定场景地点(场级)
  2. 出场人物都有形象图(场级)
  3. 至少一个制片分镜
  4. 至少一个分镜有分镜图
  5. **新增**:每段 ≥1s 且 Σ ≤15s(不满足列出「胶卷总时长超出 15s 上限」/
     「存在不足 1s 的分镜段」,禁止开拍)
- 成片版本、播放器按卷分组展示。

## 时长预设不做

Laper 的成片时长预设(5s/8s/10s/15s)是给 AI 填充的目标时长;
DreamLoom 时长由分镜段加总推导,不引入目标档位。

## 兼容与迁移

- 快照 `productionRolls` 可选;旧数据读取时按场合成单卷(shots 归入,
  SceneProduction 的 keyframeMode/continuity/videoSelectedAssetId 带到该卷)。
- 旧视频 job 无 rollId:按 sceneId 落到该场第一卷的版本列表。
- 路由不变:`#/production/:episodeId/:sceneId`;选中卷为画布内状态,不入路由。

## 测试(vitest)

- **script-core**:roll CRUD、场内 order 排序、快照序列化/反序列化、
  旧快照合成单卷迁移、分镜 rollId 归属与卷内重排、删卷连删分镜。
- **apps/web**:泳道布局推导(多卷上下排列、胶卷卡/开拍节点分列)、
  时长约束(段 <1s 夹紧、Σ 超 15s 进就绪清单并禁拍)、
  移动到胶卷、全局接力序列推导(场内相邻卷 + 跨场次首卷)、
  每卷独立开拍 POST(sceneId + rollId + 本卷 timeline)。
- **server**:video job `rollId` 透传落库;无 rollId 时行为不变。

## 分期

1. schema + session API + 迁移(合成单卷)+ 测试地基。
2. server:video job rollId 透传;useVideoGenJobs 分组改 rollId。
3. 画布:胶卷卡节点 + 泳道布局 + 移动到胶卷 + 添加胶卷 + 删卷(二次确认连删)。
4. 开拍链路按卷改造(就绪清单含时长约束、接力全局序列、版本按卷)。
