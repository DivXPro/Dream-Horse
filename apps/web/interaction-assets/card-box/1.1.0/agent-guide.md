# 3D 抽牌卡匣

卡匣在视频中出现并自动开盖。观众抽出一张牌后，播放器翻开牌面、应用该结果的变量更新，再按结果去向或继续规则推进。

## 配置顺序

1. 用 `read_interactive_flow` 确认抽牌场次和目标场次，用 `list_assets` 确认视频和牌面图片资产。将剧目内图片的资产 ID 填入对应结果的 `imageRef`。省略 `imageRef` 可用组件内置牌图。
2. 用 `update_interactive_node` 在非结局视频场次保存 `interactionTemplate: "draw"`、`interactionPlugin` 和 `challenge`。`interactionPlugin.id` 是 `card-box`，`version` 用本说明的工具回执版本。`config` 填 `title`。每张牌的稳定 `id`、名称 `label`、图片 `imageRef`、权重和变量更新配置在 `challenge.outcomes`。牌数由条目数决定，上限从 `maxDrawOutcomes` 读取。
3. 用 `upsert_interactive_edge` 创建继续线。可以先放条件继续线，再保留一条无条件 `continue` 作兜底。用 `set_interactive_result_target` 设置某张牌的独立去向。独立去向优先于继续线，该牌的 `effects` 仍会执行。
4. 用 `read_interactive_flow` 回读牌面、变量和结果连线，再用 `prepare_interactive_trial` 从抽牌场次验证。

## 固定牌、随机牌与未完成

- 固定牌用 `challenge.fixedOutcomeId` 指向某张已配置的牌。观众无论抽哪个牌位，都翻出该牌。随机牌省略这个字段，由各牌的整数 `weight` 决定概率。相同的正权重对应相同概率，权重总和至少为 1。
- 随机牌可选 `pity: { variableId, afterMisses, outcomeId }`。计数用初值为 `0` 的整数变量，由播放器维护。达到未抽中次数后，下一抽会保底命中配置的牌。牌的普通 `effects` 可以更新其他变量。
- 默认等待观众抽牌。只有用户明确允许未抽牌继续时才写 `allowIncomplete: true`，按需要设置 `timeoutMs` 或视频时间截止 `closeAtMs`。未完成独立去向用 `{ "kind": "draw-incomplete" }` 设置。关闭此模式后会清理未完成结果连线。

## 示例

先准备两个目标「寻找出口」和「持钥匙进入」，并用 `upsert_interactive_variable` 建立初值为 `false` 的布尔变量。下面是 `update_interactive_node.patch` 的示例，节点、素材、变量 ID 用剧目中的实际值。版本号用已读取的发布版本。

```json
{
  "media": { "kind": "video", "assetId": "asset_draw_video" },
  "choiceWindow": null,
  "action": null,
  "interactionTemplate": "draw",
  "interactionPlugin": { "id": "card-box", "version": "1.1.0", "config": { "title": "钥匙匣" } },
  "challenge": {
    "kind": "draw",
    "id": "draw-card",
    "label": "抽一张牌",
    "openAtMs": 700,
    "fixedOutcomeId": "key",
    "outcomes": [
      {
        "id": "key",
        "label": "银钥匙",
        "weight": 1,
        "imageRef": "asset_key_card",
        "effects": [{ "variableId": "has_key", "operation": "set", "value": true }]
      },
      { "id": "moon", "label": "月亮", "weight": 1 }
    ]
  }
}
```

为抽牌场次 `draw` 创建到「寻找出口」的无条件继续线。再调用 `set_interactive_result_target` 绑定「银钥匙」。

```json
{
  "ref": { "flowId": "main", "nodeId": "draw" },
  "result": { "kind": "draw", "outcomeId": "key" },
  "target": { "flowId": "main", "nodeId": "enter-with-key" }
}
```

试播中先等视频结束，确认页面仍等待抽牌。拖出任意牌应翻开「银钥匙」的自定义牌面，将 `has_key` 设为 `true` 并进入「持钥匙进入」。如需切换为随机，先读回 `challenge`，再提交省略了 `fixedOutcomeId` 的完整对象。

## 常见配置问题

- `challenge` 整体保存。编辑牌数时保留既有牌的 `id`，以保留对应去向。清空单张牌的独立去向时给工具传 `target: null`。
- 抽牌场次的普通出口使用 `continue`。为牌面创建的 `result` 连线由独立去向工具负责。
