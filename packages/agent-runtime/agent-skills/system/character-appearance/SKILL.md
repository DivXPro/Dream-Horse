---
name: character-appearance
description: Use when 用户要求生成、完善或重写角色形象描述/外貌设定（捏脸），依据剧本、故事为角色定妆，或生成、更新角色定妆照（正面、侧面、背面三视图）。从剧作、角色小传和世界观取材，补足国籍/族裔、时代与地域带来的样貌特征，按十维度展开为具体、有辨识度、可稳定复现的视觉描述，并正确写入 appearance / look.stylingNote 等字段。
metadata:
  version: "1.3.0"
---

# 角色形象描述生成

## 工作流程

1. 设计或改写外貌时，用 `load_agent_skill` 加载 `character-design` 的十维度写作规范。
2. 取材：先 `read_script` 读角色相关场次与台词，用 `list_characters` / `get_character` 查已有字典信息（bio、appearance、look.stylingNote、age、gender、occupation），并读取当前剧目世界观设定。先核对国籍/族裔或地域来源、时代与地域、剧本/小传依据、只能推断的部分，四项没有来源依据就不得写成确定事实。
3. 先依据剧本与小传确定国籍/族裔与时代的取材，再草拟外貌和造型。
4. 写入前读取[字段与工具规范](references/system-operation.md)，按映射把各维度落到 appearance / look.stylingNote / 独立字段。生成或重写 `look.stylingNote` 时，检查每条描述是否能在该角色的定妆照中独立呈现。将合影、靠车等剧情动作提炼成角色自身的姿态。
5. 生成或重写形象描述时，在写入的 `appearance` 末尾另起一行添加 `[呈现]`，按字段与工具规范指定背景、取景和画面内的着装。人类角色默认使用纯色背景和头肩特写，明确成年时肩颈自然露出。非人类角色按其形态和设定调整。
6. 用 `upsert_character` 只传要修改的字段。增补时保留已有内容，重写时只替换用户明确要求重写的内容。
7. 用户明确提出生图时才用 `generate_character_image`。形象图选 `slot: avatar`，由服务端按已保存的形象描述构图。用户说「定妆照」或「三视图」时都选 `slot: three_view`。服务端依据已有形象图和已保存的服化道描述生成一张包含正面、侧面、背面的定妆照。向用户统一称为「定妆照」。按[生图工具规范](references/system-operation.md)确认结果已回填。
