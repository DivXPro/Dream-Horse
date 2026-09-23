# 制片视图改版:每场次一个 flow(左→右)

日期:2026-09-23
状态:已评审(设计四节均经用户确认)

## 背景与问题

当前制片视图(ProductionView)把一集所有场次合并成一条横向胶卷带,每场一张
RollCard,所有配置挤在一页里,场次一多就没法看。参考 Laper 的制片交互,改为:

- **一个场次一个 flow**,单场次画布 + 场次导航;
- flow 节点**从左往右**布局(地点 → 出场人物 → 分镜 → 开拍/成片);
- 场次中**每个分镜文本对应产生一张分镜图**。

## 关键决策(用户已确认)

| 决策点 | 结论 |
| --- | --- |
| 整体布局 | 单场次画布 + 左侧场次导航,路由加 sceneId |
| flow 逻辑 | 分镜并列主列(最左)→ 地点/人物参考列(中间)→ 开拍/成片(最右);Laper 制片的逻辑顺序,输出从顶部改为右端 |
| 与分镜画布关系 | 并存:分镜画布管剧本分镜,制片 flow 管制片分镜与开拍 |
| 分镜图 | 每镜一张图,取代整卷定稿图(storyboardAssetId 退役) |
| 制片分镜实体 | 与剧本分镜(Shot)**完全独立**的新实体,创建时可引用剧本分镜做参考 |
| 时长预算 | 去掉「Σ镜头时长 = 预算」硬约束;视频时长默认取 Σ制片分镜时长 |
| 开拍首帧 | 默认首镜图作首帧;提供手动关键帧拼接能力 |
| 参考节点 | 地点/人物节点可在 flow 内直接生成堪景图/形象图 |
| 画布实现 | 引入 @xyflow/react(React Flow v12,兼容 React 19) |
| 节点拖动 | 可自由拖动,初始自动布局从左往右 |

注:设计阶段通过 Kimi WebBridge 实际查看了 Laper 的制片视图(React Flow
实现,胶卷/分镜/场景节点,输出在顶部),布局逻辑以其为准、输出方向改为左→右。

## 数据模型(script-core)

### 新实体 ProductionShot(制片分镜)

```ts
ProductionShotSchema = {
  id: ProductionShotId, episodeId, sceneId,
  order: number,            // 场次内顺序
  text: string,             // 制片视角分镜文本,独立编辑
  durationMs?: number,      // 用于视频时间轴
  imageAssetId?: string,    // 该分镜的分镜图
  canvasX?: number, canvasY?: number,  // 画布坐标;缺省走自动布局
  sourceShotId?: ShotId,    // 创建时引用的剧本分镜,仅溯源,不联动
  createdAt: number,
}
```

- 存入 `WorkspaceSnapshot.productionShots`(可选数组,旧快照缺省为空),CRDT
  演进方式与 shots/entities 相同,无迁移脚本。
- `WorkspaceSession` 新增:
  - `getProductionShotsByScene(sceneId): ProductionShot[]`(order 排序)
  - `upsertProductionShot(shot: ProductionShot): void`
  - `deleteProductionShot(id: ProductionShotId): void`

### SceneProduction 变更

- `storyboardAssetId`(整卷定稿)**退役**:字段保留兼容旧数据,UI 不再读写;
  开拍首帧改从制片分镜来。
- 新增 `keyframeMode?: 'firstShot' | 'manual'`(默认 firstShot)。
- `videoSelectedAssetId`、`continuity`、`excludedFromProduction` 语义不变。

### ProductionSettings 变更

- `budgetSec` 不再是硬约束:视频时长默认 = Σ制片分镜时长(无分镜时回落
  budgetSec);UI 去掉「多一秒少一秒都不行」标红禁拍。字段保留。

## 视图结构(apps/web)

### 布局

- 顶部工具条保留:标题、剧集切换、美术风格(预设/自定义)、清晰度、制作水平、
  已移除恢复入口、影片统计。
- 左侧场次导航栏(约 16rem,可折叠):该集所有场次,每项显示标题 + 状态图标
  (地点未绑定 ⚠ / 人物缺形象图 / 分镜数 / 已成片 ✓)。点击切换当前场次。
- 路由:`#/production/:episodeId/:sceneId`;sceneId 失效时回退第一场并回写 URL
  (同 StoryboardCanvasView 模式)。
- 主区域:React Flow 画布,仅渲染当前场次。

### flow 节点与布局

三列式布局,逻辑主线从左往右:**分镜(最左)→ 参考素材(中间)→ 开拍/成片(最右)**。

```
[分镜1: 文本+图] ──┐
[分镜2: 文本+图] ──┤        [地点·堪景图] ──┐
[分镜3: 文本+图] ──┼──────→ [人物A·形象图] ──┼──→ [开拍/成片]
   …  (纵向并列)   ┘        [人物B·形象图] ──┘
```

- **分镜是最左主列**:不同分镜是**并列关系**(纵向排列),不是串联;每个分镜
  节点 = 文本 + 自己的分镜图。
- **地点/人物是参考附带信息**,在中间列并列:它们的价值是作为分镜图生成的
  参考图,不处于主线上。
- **开拍/成片在最右**,是 flow 的最终输出,聚合左侧所有素材。
- 连线(bezier):地点与各人物节点 → 各分镜节点(参考关系,虚线或弱样式);
  各分镜节点 → 开拍节点(实线主线)。分镜之间不连线。
- 节点可自由拖动,松开后写 `canvasX/canvasY`;无坐标节点回退到上述三列
  自动布局。
- 画布平移/缩放/MiniMap 用 React Flow 自带能力。

### 四类节点

1. **制片分镜节点**(最左主列,并列):可编辑文本(复用 ShotDescriptionEditor,
   支持 @角色)、分镜图区域(空态「生成分镜图」按钮,image_to_image,参考 =
   地点图 + 人物图)、时长输入、删除。「添加制片分镜」支持空白新建或引用本场
   剧本分镜创建(sourceShotId 仅溯源)。
2. **地点节点**(中间参考列):名称 + 堪景图缩略图 + 生成/重生成堪景图
   (走 location_image 链路)。
3. **出场人物节点**(中间参考列,每人一个):形象图/定妆照 + 生成形象图
   (缺图高亮)。
4. **开拍/成片节点**(最右):就绪清单、首帧模式选择、开拍按钮、成片播放 +
   历史版本。

### 退役

`RollCard.tsx` 与横向胶卷带整体移除;`ProductionView.test.tsx`、
`RollCard.test.tsx` 旧用例按新结构重写。

## 生成链路

### 制片分镜图

- `ImageGenDialog` 复用;默认 prompt = 制片分镜文本;brief 走服务端 composer
  (artStyle + 地点 + 人物 + 参考图标签,同现有 storyboard brief 模式)。
- 有参考图时 `mode: image_to_image`,参考图沿用 `collectStoryboardReferences`。
- `targetAssetType` 新增 `'production_shot'`,`refId` = productionShotId;
  成功后自动回填 `imageAssetId`(空槽自由填入,替换仅限本视图发起的任务——
  沿用现有所有权规则)。

### 参考节点生图

- 地点堪景图:沿用 `location_image` 链路。
- 人物形象图:走实体形象图生图的同一 createJob 通路,结果直接显示在节点上。

### 开拍(视频生成)

就绪清单(替代 missingPrerequisites,去掉时长预算项):

1. 绑定场景地点
2. 出场人物都有形象图
3. 至少一个制片分镜
4. 至少一个制片分镜有分镜图(任何首帧模式都要求;手动关键帧模式下,
   无图分镜段退化为文本 + 时长,不阻塞开拍)

首帧模式(`SceneProduction.keyframeMode`,默认 `firstShot`):

- **首镜图**:现有通路不变——首个有图分镜的图作 `firstFrameAssetId`,时间轴 =
  各分镜文本 + 时长。
- **尾帧接力**:沿用现有逻辑,上一未移除场次成片的尾帧作首帧。
- **手动关键帧**:时间轴每项可单独指定关键帧图;有图分镜用自己的
  `imageAssetId` 作该段关键帧,无图段退化为文本 + 时长。
  `CreateVideoJobBody.timeline` 项新增可选 `keyframeAssetId`,服务端 composer
  组装;provider 不支持多关键帧时降级为「首帧 + 文本时间轴」并在 UI 明示。

视频时长 = Σ制片分镜时长(无分镜或全 0 时回落 budgetSec)。
成片播放与版本选择逻辑不变。

### Agent 工具

制片分镜读写工具经路由层 AgentApi 端口(apps/server/src/agent/tools/api.ts),
不 drizzle 直写;`tools/entities.ts` 旧 shots 工具待迁移模式不仿照。

## 兼容与迁移

- `WorkspaceSnapshot.productionShots` 可选,旧快照无此字段视为空数组。
- `storyboardAssetId`/`budgetSec` 字段保留,旧数据正常加载,UI 不再展示。
- 既有 `Shot.assetId`(分镜画布的单镜图)不受影响。
- React Flow 依赖:`@xyflow/react` v12(React 19 兼容),pnpm workspace 引入
  apps/web。

## 测试(vitest)

- **script-core**:productionShots CRUD、order 排序、快照序列化/反序列化
  (旧快照无字段)。
- **apps/web**:自动布局推导(无坐标节点的左→右排位,含地点/人物/分镜/成片)、
  就绪清单逻辑、视频时长推导(Σ时长优先,budgetSec 回落)、首帧模式切换;
  React Flow 画布组件测试(节点渲染与交互,用 @xyflow/react 测试模式)。
- **server**:`targetAssetType: 'production_shot'` 透传;timeline
  `keyframeAssetId` 组装与降级。

## 分期

1. schema + session API + 测试地基。
2. ProductionView 重写(场次导航 + React Flow 画布 + 四类节点 + 分镜图生成),
   移除旧胶卷带。
3. 开拍链路改造(首帧模式 + 手动关键帧拼接 + 服务端组装)。
4. Agent 工具(可后续迭代,不阻塞 1–2)。
