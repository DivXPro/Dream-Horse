---
name: interactive-film
description: Use when 用户要设计、检查或修改互动影游的全剧大纲、剧情流程、分支设计、路径连续性、跨画布跳转、项目起点、节点试播、视频节点、分支选项、条件、变量、结局或片中选择。
metadata:
  version: "1.3.0"
---

# 互动影游

## 按需加载参考

用 `load_agent_skill`，传 `skillId: "interactive-film"` 和对应的 `path`。

| 当前任务 | 按需加载 |
| --- | --- |
| 规划或评审选择、分支结构、汇合位置、结局和制片量 | [分支设计](references/choice-design.md) |
| 检查或改写多路径可达的场次、跨画布状态、伏笔回收和回环 | [路径连续性](references/path-continuity.md) |

设计全剧分支并安排汇合时，先定选择及其后果，再逐条核对抵达汇合点的路径。仅调整节点位置、视频绑定或生成试播链接时，按下方对应操作处理。

## 定位与编写

1. 用 `read_interactive_flow` 读取当前图。单流程任务可传上下文中的 `flowId`。跨流程连线或检查全局状态时读全图。节点名称可以重复，定位时用 `{ flowId, nodeId }`。连线的 `edgeId` 从来源流程读取。
2. 全剧共用一份 Markdown 大纲。编写时阅读全图和 `read_interactive_flow` 返回的 `outline`，梳理主线、跨画布分支的选择与汇合，以及各个结局。用 `update_interactive_outline({ outline })` 保存完整文档。局部修改时保留其余原文。用 `create_interactive_flow` 新增流程，用 `update_interactive_flow` 重命名流程。
3. 向 `create_interactive_node` 传 `name` 创建场次节点。新场次默认是视频，附带一个固定场头和空正文。可以省略坐标使用画布默认位置。用 `update_interactive_node.patch` 编辑场次节点，或用 `heading` 更新场头，提供 `intExt`、`timeOfDay` 与 `location` 或已有 `setId`。
4. 用节点的 `sceneId` 调用 `read_script`、`append_blocks` 等工具写剧本。按场次调用 `get_shots_by_scene` 和原有分镜工具，`episodeId` 从 `read_script` 的回执取得。视频素材使用当前项目中的已有资产 ID，可用 `list_assets` 查询。
5. 删除节点前，先向用户确认节点和删除范围，再用 `delete_interactive_node`。删除场次节点会同时移除其连线、正文和分镜。删除跳转节点会移除其连线并保留目标场次。
6. 删除画布前，先用 `read_interactive_flow` 读取全图，向用户确认画布及受影响的场次、连线和跨画布跳转，再调用 `delete_interactive_flow({ flowId, confirm: true })`。删除会一并移除流程内变量、关联场次的正文、分镜和制片数据，以及其他画布中指向该画布的跳转节点和连线。如果项目起点在被删除的画布中，删除后需要重新设置起点。

## 跨画布跳转与试播

- 先读取全图，找到目标流程的场次节点。调用 `create_interactive_node`，外层 `flowId` 填跳转节点所在的画布，`jumpTarget` 填其他画布的目标 `{ flowId, nodeId }`。例如从旧仓库跳到码头的侧门，传 `{ "flowId": "warehouse", "jumpTarget": { "flowId": "pier", "nodeId": "side-door" } }`。
- 用创建回执的 `flowId` 和 `nodeId` 作为来源连线的 `to`，`from` 填连线起点的场次节点。试播走到跳转节点时进入其目标场次。不同跳转节点可以引用同一画布的不同场次。用 `update_interactive_node({ ref, jumpTarget })` 更换目标，其中 `ref` 标识跳转节点。
- 用户要设置正式开场时，调用 `set_interactive_entry({ ref })`，`ref` 指向实际场次。`read_interactive_flow` 回执的 `entry` 是整个项目唯一的正式入口。
- 用户要从指定节点试播时，调用 `prepare_interactive_trial({ ref })`。它接受场次节点或跳转节点，返回实际起播场次 `startAt` 和 `href`。把 `href` 原样放入 Markdown 链接，链接文字注明「从〔场次名〕试播」。用户点击后用初始变量进入该场次。

## 分支与状态

- 连线用 `upsert_interactive_edge`。新增时提供 `from`、`to`、`kind`，修改时提供原 `from` 和 `edgeId`，只传要改的字段。用 `reorder_interactive_edges` 重排同一节点的全部出口。
- `choice` 是观众可以点击的选项。所有条件命中的选项都会显示。文字节点和无时间窗的视频节点会先等待可见选项，无可见选项时自动继续。`continue` 按顺序走第一条条件命中的继续连线，最后使用无条件继续作为兜底。
- `rule.mode` 用 `all` 表示且，用 `any` 表示或。每项检查包含 `variableId`、`operator`、`value`。`rule: null` 清除条件。布尔用 `eq` 或 `ne` 并对比布尔值，整数可做大小比较。
- 用 `upsert_interactive_variable` 声明变量和初值。`flowId: null` 为项目全局，指定 `flowId` 为流程内变量。跨流程需要延续的状态用全局变量。流程内状态在返回该流程时保留。移除变量或修改类型前，先处理引用它的条件和效果。
- 节点 `effects` 每次到达立即执行。连线 `effects` 只在实际通过时执行。跨流程连线使用来源流程的变量做判断和更新，抵达后执行目标节点的入场效果。布尔用 `set`，整数可用 `set` 或 `add`。
- 分支可以进入同一个汇合节点。涉及钥匙、承诺或调查次数等后续判断时，把变化写入变量，在汇合之后的出口读取。回环检查退出路径和重复执行的入场效果。结局用节点的 `ending` 字段。

## 视频选择与检查

- `patch.media` 用 `{ kind: "video", assetId }` 绑定视频。用 `patch.media: null` 切换为文字节点。`patch.prompt` 和 `patch.choiceStyle` 配置选项提示和布局，布局可选 `list`、`subtitle` 或 `cards`。
- 默认在视频播完后呈现选项。需要片中选择时，在非结局视频节点设置 `choiceWindow.openAtMs` 和可选的 `closeAtMs`，均为相对视频的毫秒值。选择窗口内首次有效点击锁定选项。视频继续播完，片尾才跳转并执行连线效果。
- 定时节点应有且仅有一条无条件 `continue`。无人选择时先检查条件继续，最后走兜底。确认选择窗口内有机会出现选项。
- 保存后重读相关流程，检查入口、跨流程目标、变量作用域、自动继续兜底和可达结局。试播以变量初值执行起播场次的入场效果。
