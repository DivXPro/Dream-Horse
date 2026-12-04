# 3D 来电 1.2.0

在视频场次中显示来电。观众先接听或拒接；接听后由项目提供回应列表，组件暂停视频并等待观众选择。每个回应可以播放音频、更新变量并绑定一条普通选项线。

## 组件语义与项目数据

- 组件只声明两个稳定路径：`answer`（接听）是开放分组，`decline`（拒接）是叶子。
- 组件不包含任何具体回应文案。回应属于当前剧目，保存在节点的 `interactionPlugin.pathBindings.answer.responses` 中。
- 回应最多 4 条，`id` 必须唯一且只含小写字母、数字和连字符。
- 每条回应在 `pathBindings` 中都有对应的 `answer/<response-id>` 条目。叶子条目用 `edgeId` 指向当前节点的一条普通 `choice` 连线。
- `answer` 分组本身不绑定 `edgeId`。组上的 `audioRef` 和 `onSelectEffects` 在观众点“接听”时生效。

## 配置顺序

1. 用 `get_interaction_component_guide` 读取 `incoming-call-3d` 的 `1.2.0` 说明，再用 `read_interactive_flow` 读取目标场次、已有出边、变量和音频资产。
2. 用 `update_interactive_node` 给视频节点设置 `media`、`choiceWindow`，并把 `interactionTemplate` 设为 `path-choice`。
3. 为每条回应和拒接各建立一条普通 `choice` 连线。连线文案应与项目要呈现的回应一致；方向和目标由项目决定。
4. 用 `update_interactive_node` 保存完整的 `interactionPlugin`。`config` 只填组件的展示参数 `callerName` 和 `avatarText`；`pathBindings` 保存项目自己的回应文案和绑定。
5. 用 `prepare_interactive_trial` 试播，确认接听后出现全部回应，并且每个回应结束时沿对应连线继续。

## 示例

下例只演示结构，回应文案、变量和节点 ID 都应替换为当前剧目的实际内容。

先建立两条普通选项线，一条给回应 A，一条给拒接。

```json
[
  {
    "from": { "flowId": "main", "nodeId": "call" },
    "to": { "flowId": "main", "nodeId": "after-a" },
    "kind": "choice",
    "label": "回应 A"
  },
  {
    "from": { "flowId": "main", "nodeId": "call" },
    "to": { "flowId": "main", "nodeId": "declined" },
    "kind": "choice",
    "label": "拒接"
  }
]
```

把连线的回执 ID 填入 `pathBindings`。回应 B 没有音频或效果时，只保留 `label` 和 `edgeId` 即可。

```json
{
  "media": { "kind": "video", "assetId": "asset_call_video" },
  "choiceWindow": { "openAtMs": 500 },
  "interactionTemplate": "path-choice",
  "interactionPlugin": {
    "id": "incoming-call-3d",
    "version": "1.2.0",
    "config": { "callerName": "访客", "avatarText": "访" },
    "pathBindings": {
      "answer": {
        "label": "接听",
        "audioRef": "asset_intro",
        "onSelectEffects": [
          { "variableId": "answered", "operation": "set", "value": true }
        ],
        "responses": [
          { "id": "response-a", "label": "回应 A" },
          { "id": "response-b", "label": "回应 B" }
        ]
      },
      "answer/response-a": {
        "label": "回应 A",
        "edgeId": "edge_response_a",
        "audioRef": "asset_reply_a",
        "onSelectEffects": [
          { "variableId": "score", "operation": "add", "value": 1 }
        ]
      },
      "answer/response-b": {
        "label": "回应 B",
        "edgeId": "edge_response_b"
      },
      "decline": { "label": "拒接", "edgeId": "edge_decline" }
    }
  }
}
```

## 常见配置问题

- `responses` 至少保留一条；删除回应时同时删除对应的 `answer/<response-id>` 绑定。
- 修改回应文案时，同时更新 `responses` 中的 `label` 和子绑定的 `label`。回应的 `id` 是稳定标识，不要因为改文案而改 `id`。
- 每个叶子 `edgeId` 必须是当前节点自己的 `choice` 连线，并指向不同去向。不要用 `continue` 兜底线承载回应。
- `audioRef` 使用剧目里的音频资产 ID，不要填 URL。
- 旧版 `choice-with-follow-up` 的 `followUp.options` 与 1.2.0 的 `pathBindings` 不混用。1.2.0 不需要 `set_interactive_result_target` 给回应指定去向，直接使用叶子绑定的 `edgeId`。
