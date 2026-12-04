# 3D 来电

在视频场次中显示来电。观众主动接听或拒接。接听后暂停视频，播放开场音频并等待观众选回应。回应可以同时播放自己的音频、更新变量和指定独立去向。

## 配置顺序

1. 用 `read_interactive_flow` 确认来电场次和目标场次。用 `list_assets` 查找视频和剧目里的 `reference_audio` 素材。`introAudioRef` 和 `audioRef` 填音频资产 ID。
2. 用 `update_interactive_node` 绑定视频并设置 `choiceWindow.openAtMs`。这是相对视频开头的毫秒值。将 `interactionTemplate` 设为 `choice-with-follow-up`。如果从其他模板切换，可以在同一个 `patch` 中用 `challenge: null` 和 `action: null` 清除旧设置。
3. 用 `upsert_interactive_edge` 建立接听、拒接两个 `choice`，以及一条无条件 `continue` 兜底。接听的连线必须包含至少一条 `followUp.options`，拒接直接使用本身的 `to`。
4. 用 `update_interactive_node` 保存 `interactionPlugin`。`id` 填 `incoming-call-3d`，`version` 用本说明的工具回执版本。`config` 填 `callerName` 和 `avatarText`，`slotBindings.answer` 和 `slotBindings.decline` 分别填刚创建的两条连线 ID。
5. 用 `set_interactive_result_target` 给指定回应设置独立去向。省略独立去向时，使用接听连线的目标。编辑回应列表时保留现有回应的 `id`。删除那条回应或对其独立去向传 `target: null` 可解除绑定。

## 示例

先建立「停车场来电」「通话结束」「拒接后继续」「抵达停车场」。示例中的节点、资产、连线和变量 ID 都用当前剧目的实际回执替换。用 `upsert_interactive_variable` 声明布尔变量 `answered` 和 `agrees`，两者初值均为 `false`。

接听连线的 `upsert_interactive_edge` 输入如下。

```json
{
  "from": { "flowId": "main", "nodeId": "call" },
  "to": { "flowId": "main", "nodeId": "call-ended" },
  "kind": "choice",
  "label": "接听",
  "onAcceptEffects": [{ "variableId": "answered", "operation": "set", "value": true }],
  "followUp": {
    "introAudioRef": "asset_intro",
    "prompt": "怎么回应？",
    "options": [
      {
        "id": "go",
        "label": "我去停车场",
        "audioRef": "asset_reply",
        "effects": [{ "variableId": "agrees", "operation": "set", "value": true }]
      },
      { "id": "stay", "label": "我留在这里" }
    ]
  }
}
```

给第一条回应设置独立去向。`edge_answer` 来自接听连线回执。

```json
{
  "ref": { "flowId": "main", "nodeId": "call" },
  "result": { "kind": "response", "edgeId": "edge_answer", "optionId": "go" },
  "target": { "flowId": "main", "nodeId": "parking" }
}
```

在 `update_interactive_node.patch` 写入下列对象。示例的 `"1.1.0"` 用已读取的发布版本替换。

```json
{
  "media": { "kind": "video", "assetId": "asset_call_video" },
  "choiceWindow": { "openAtMs": 500 },
  "interactionTemplate": "choice-with-follow-up",
  "interactionPlugin": {
    "id": "incoming-call-3d",
    "version": "1.1.0",
    "config": { "callerName": "顾宁", "avatarText": "宁" },
    "slotBindings": { "answer": "edge_answer", "decline": "edge_decline" }
  }
}
```

用 `read_interactive_flow` 核对两个槽位、音频资产 ID 和回应关联的 `result` 连线。用 `prepare_interactive_trial` 从来电场次试播。等待视频结束，确认仍可接听或拒接。选「我去停车场」时，`answered` 和 `agrees` 应依次变为 `true`，回应音频结束后进入「抵达停车场」。另试一次「我留在这里」，核对接听连线原定的目标。

## 常见配置问题

- `callerName` 和 `avatarText` 按该版本 `paramsSchema` 的长度限制填写。`slotBindings` 的值是选择连线 ID。
- 回应列表用完整的 `followUp.options` 保存，可增加或删除任意条目，至少保留一条。用 `onAcceptEffects` 更新接听时的变量，用回应自己的 `effects` 更新回应时的变量。
- 新配置省略 `followUp.timeoutMs` 和 `defaultOptionId`。等待期间由观众选择回应。
