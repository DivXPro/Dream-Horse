---
name: character-appearance
description: Use when 用户要求生成、完善或重写角色形象描述/外貌设定（捏脸），依据剧本、故事为角色定妆，或生成、更新角色正面定妆照或三视图。从剧作、角色小传和世界观取材，补足国籍/族裔、时代与地域带来的样貌特征，按十维度展开为具体、有辨识度、可稳定复现的视觉描述，并正确写入 appearance / look.stylingNote 等字段。
metadata:
  version: "1.1.0"
---

# 角色形象描述生成

## Overview

把剧作中的角色转化为具体、可拍、可稳定复现的视觉形象。先读剧本与角色字典取材，再按十维度展开，最后按系统字段写入；不凭空捏造与剧本矛盾的设定。

## 工作流程

1. 动笔前读取[十维度写作规范](references/dimensions.md)。
2. 取材：先 `read_script` 读角色相关场次与台词，用 `list_characters` / `get_character` 查已有字典信息（bio、appearance、look.stylingNote、age、gender、occupation），并读取当前剧目世界观设定。先核对国籍/族裔或地域来源、时代与地域、剧本/小传依据、只能推断的部分，四项没有来源依据就不得写成确定事实。
3. 把叙事信息翻译成视觉决策：性格与命运决定骨相气质底盘，身份职业决定妆容姿态，国籍/族裔决定面孔基准，时代与生活处境决定年龄感、肤质、发质和磨损痕迹；按十维度逐维展开，质量线见 dimensions.md。不要用"东方脸""年代感"这类标签代替具体特征，也不要给角色硬套现代默认脸。
4. 写入前读取[字段与工具规范](references/system-operation.md)，按映射把各维度落到 appearance / look.stylingNote / 独立字段。生成或重写 `look.stylingNote` 时，检查每条描述是否能在该角色的单人定妆照中独立呈现。将合影、靠车等剧情动作提炼成角色自身的姿态。
5. 用 `upsert_character` 只传要修改的字段。增补时保留已有内容，重写时只替换用户明确要求重写的内容。
6. 用户明确提出生图时才用 `generate_character_image`。形象图选 `slot: avatar`，不传 `prompt`：服务端只使用已保存的形象描述，服化道描述只用于定妆照和三视图。生成服化道图片默认选 `slot: styling`，生成单人正面全身定妆照。用户明确要求三视图时选 `slot: three_view`。三视图依赖当前正面定妆照，定妆照正在更新时先等回填，再提交三视图。按[生图工具规范](references/system-operation.md)查询前置任务并核对回填。

## Quick Reference

| 任务 | 必须读取 |
| --- | --- |
| 生成或重写角色形象描述 | 两份 references |
| 只调整妆容/服装/姿态等服化道 | `references/system-operation.md` + dimensions.md 妆容/姿态两维 |
| 局部微调（加识别标记、改发型） | `references/system-operation.md`；维度密度参考 dimensions.md |
| 生形象图 / 定妆照 / 三视图 | `references/system-operation.md` |

## Common Mistakes

- 凭空捏脸不读剧本：形象必须能从剧作中推导，先 read_script 再展开。
- 只写性别和泛化五官，不写国籍/族裔与时代：先从小传或剧本确认出处，再把出身和年代落成面孔、肤质、发质与生活痕迹。
- 把国籍/族裔当作固定长相，或把"民国感""旧时代"当描述：标签不能代替具体形状、颜色和质地，也要避免刻板印象。
- 凭空补国籍、族裔或年代：来源不明确时只写可推断的部分，并在交付时说明依据与不确定项。
- 用空泛形容词堆叠："气质出众、五官端正"等于没写；每维度都要具体到形状、尺寸、颜色（见 dimensions.md 质量线）。
- 把角色写成全套完美五官：没有识别标记与轻微不对称的角色无法跨图一致，识别维度必须给。
- 把性格、经历、职业或历史说明写进 appearance：小传归 bio，服化道归 look.stylingNote，形象文本只写由这些事实推导出的可见特征与视觉气场。
- 局部更新重写全部字段：upsert_character 只传要改的字段，避免覆盖用户手改的内容。
- 用户没有提出就发起生图：形象描述与生图是两步，先交付描述并确认。
