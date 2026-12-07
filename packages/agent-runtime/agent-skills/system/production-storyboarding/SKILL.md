---
name: production-storyboarding
description: Use when 用户请求制片视图的智能分镜、安排或修改制片胶片（rollId、pshot_）分镜、撰写制片镜头提示词，或为卷内镜头安排逐字对白、表演、音效和时长。
metadata:
  version: "1.1.0"
---

# 制片胶片分镜

为制片胶片编写可执行的声画镜头。`description` 承载构图、演员走位与表演、运镜、逐字对白及适用的环境声、音效、配乐或旁白。标明声音从何处进入、是否画外、如何跨切。按剧本语言书写，并用字典中的 `@真名` 提及角色。剧本正文提供台词原句。用户与 Agent 的聊天及操作指令仅用于理解任务。

## 工作流程

1. 先用 `read_script` 读取场次正文，用 `get_shots_by_scene` 读取已有剧本分镜，再用 `get_production_rolls_by_scene` 确认目标卷、现有镜头及预算。
2. 把已有剧本分镜的 `framing`、`angle`、`movement`、`lens` 及起幅、落幅和速度落实到制片镜头的 `description`。按表演节拍和预算拆分、合并或补充镜头。
3. 设计声画节拍、表演和镜头时长时，用 `load_agent_skill` 加载 `production-shot-craft`。写入前读[制片分镜系统操作规范](references/system-operation.md)和[卷内时长预算](references/roll-budget.md)。先给整句台词留足同一卷内的播放时间，再选择画面切点。
4. 需要在已有卷内镜头之间插镜时，新建一张独立制片分镜，再用 `move_production_shot` 把它紧挨着放到同卷目标镜头之前或之后；绝不改写相邻旧卡的文本。已有卡的 ID、相对顺序、文本和已生成图片的对应关系必须保持不变。
5. 写入后按工具回执核对镜头数量、顺序和预算。
6. 导入草图、使用图片资产或重新生图时，如果目标制片分镜已有图片，按系统操作规范征得用户明确同意后再替换。
