---
name: interactive-film
description: Use when 用户要设计、检查或修改互动影游的剧情流程、流程大纲、视频节点、分支选项、条件、变量、结局或片中选择，也适用于把故事拆成可试玩的分支。
metadata:
  version: "1.0.0"
---

# 互动影游

## 定位与编写

1. 用 `read_interactive_flow` 读取当前图。单流程任务可传上下文中的 `flowId`。跨流程连线或检查全局状态时读全图。节点名称可以重复，定位时用 `{ flowId, nodeId }`。连线的 `edgeId` 从来源流程读取。
2. 用 `create_interactive_flow` 新增流程，用 `update_interactive_flow` 重命名或保存 Markdown 大纲。`outline` 替换整篇，局部修改时先读取原文并保留其余内容。每个流程各有一份大纲。
3. 用 `create_interactive_node` 创建节点。新节点默认是视频，附带一个固定场头和空正文。可以省略坐标使用画布默认位置。用 `update_interactive_node.patch` 更改节点名、坐标、边线色、结局或选项样式，节点名称和场头分别编辑。用 `heading` 编辑该节点唯一的场头，提供 `intExt`、`timeOfDay` 与 `location` 或已有 `setId`。
4. 用节点的 `sceneId` 调用 `read_script`、`append_blocks` 等工具写剧本。按场次调用 `get_shots_by_scene` 和原有分镜工具，`episodeId` 从 `read_script` 的回执取得。视频素材使用当前项目中的已有资产 ID，可用 `list_assets` 查询。
5. 用 `set_interactive_entry` 设置项目起点。需要删除节点时，先向用户确认节点及删除范围，再用 `delete_interactive_node`。删除会同时移除连接该节点的连线、绑定场次和分镜。

## 分支与状态

- 连线用 `upsert_interactive_edge`。新增时提供 `from`、`to`、`kind`，修改时提供原 `from` 和 `edgeId`，只传要改的字段。跨流程跳转同样用目标 `{ flowId, nodeId }`。用 `reorder_interactive_edges` 重排同一节点的全部出口。
- `choice` 是观众可以点击的选项。所有条件命中的选项都会显示。文字节点和无时间窗的视频节点会先等待可见选项，无可见选项时自动继续。`continue` 按顺序走第一条条件命中的继续连线，最后使用无条件继续作为兜底。
- `rule.mode` 用 `all` 表示且，用 `any` 表示或。每项检查包含 `variableId`、`operator`、`value`。`rule: null` 清除条件。布尔用 `eq` 或 `ne` 并对比布尔值，整数可做大小比较。
- 用 `upsert_interactive_variable` 声明变量和初值。`flowId: null` 为项目全局，指定 `flowId` 为流程内变量。跨流程需要延续的状态用全局变量。流程内状态在返回该流程时保留。移除变量或修改类型前，先处理引用它的条件和效果。
- 节点 `effects` 每次到达立即执行。连线 `effects` 只在实际通过时执行。跨流程连线使用来源流程的变量做判断和更新，抵达后执行目标节点的入场效果。布尔用 `set`，整数可用 `set` 或 `add`。
- 分支可以进入同一个汇合节点。涉及钥匙、承诺或调查次数等后续判断时，把变化写入变量，在汇合之后的出口读取。回环检查退出路径和重复执行的入场效果。结局用节点的 `ending` 字段。

## 视频选择与检查

- `patch.media` 用 `{ kind: "video", assetId }` 绑定视频。用 `patch.media: null` 切换为文字节点。`patch.prompt` 和 `patch.choiceStyle` 配置选项提示和布局，布局可选 `list`、`subtitle` 或 `cards`。
- 默认在视频播完后呈现选项。需要片中选择时，在非结局视频节点设置 `choiceWindow.openAtMs` 和可选的 `closeAtMs`，均为相对视频的毫秒值。选择窗口内首次有效点击锁定选项。视频继续播完，片尾才跳转并执行连线效果。
- 定时节点应有且仅有一条无条件 `continue`。无人选择时先检查条件继续，最后走兜底。确认选择窗口内有机会出现选项。
- 保存后重读相关流程，检查入口、跨流程目标、变量作用域、自动继续兜底和可达结局。从项目入口试播可以验证分支汇合后是否保留了前面的状态。用界面的「从这里试播」检查单节点时，变量从初值开始并执行该节点的入场效果。
