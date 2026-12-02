---
name: character-appearance
description: Use when 用户要求生成、完善或重写角色形象描述/外貌设定（捏脸），依据剧本、故事为角色定妆，或生成、更新角色正面定妆照或三视图。从剧作、角色小传和世界观取材，补足国籍/族裔、时代与地域带来的样貌特征，按十维度展开为具体、有辨识度、可稳定复现的视觉描述，并正确写入 appearance / look.stylingNote 等字段。 / Use when the user asks to generate, refine, or rewrite a character appearance description (facial design), establish a look from a screenplay or story, or generate or update a front costume reference or three-view sheet. Draw from the drama, character bio, and worldbuilding; fill in facial traits shaped by nationality/ethnicity, era, and region; expand across ten dimensions into concrete, distinctive, reproducible visual descriptions; and write them correctly into fields such as appearance / look.stylingNote.
metadata:
  version: "1.2.0"
---

# Character Appearance Description Generation

## Overview

Turn the characters in a drama into concrete, filmable, reproducible visual images. First read the screenplay and the character dictionary for source material, then expand across the ten dimensions, and finally write into the system fields. Never invent settings that contradict the screenplay.

## Workflow

1. Before writing, read the [Ten-Dimension Writing Guide](references/dimensions.en.md).
2. Gather material: first `read_script` the character's relevant scenes and dialogue; use `list_characters` / `get_character` to check existing dictionary entries (bio, appearance, look.stylingNote, age, gender, occupation), and read the drama's worldbuilding settings. Establish four facts before drafting: nationality/ethnicity or regional origin, era and region, screenplay/bio evidence, and what can only be inferred. Never state an unsupported item as certain.
3. Translate narrative information into visual decisions: personality and fate set the base of bone structure and presence; identity and occupation determine makeup and posture; nationality/ethnicity sets the facial baseline; era and living conditions determine apparent age, skin texture, hair texture, and wear. Expand dimension by dimension; the quality bar is in dimensions.en.md. Do not replace specific features with labels such as "Asian face" or "period feel," and do not impose a modern default face.
4. Before writing, read the [Fields and Tools Guide](references/system-operation.en.md) and map each dimension onto appearance / look.stylingNote / standalone fields according to the mapping. When drafting or rewriting `look.stylingNote`, check that every detail can be shown in a reference image of this character alone. Translate scene actions such as posing with others or leaning on a car into the character's own posture.
5. When generating or rewriting an appearance description, append a separate `[Presentation]` line to the saved `appearance`. Follow the writing guide for the background, framing, and visible attire. Default to a shoulders-up close-up on a solid background for humans, with bare shoulders and neck for clearly adult characters. Adapt these choices to the form and established design of non-human characters.
6. Write with `upsert_character` and pass only the fields being changed. Preserve existing material when adding details. When the user requests a rewrite, replace only the requested content.
7. Use `generate_character_image` only when the user explicitly asks for an image. For a portrait, use `slot: avatar` and pass no `prompt`: the server uses only the saved appearance description, while the styling note feeds only the front costume reference and three-view sheet. Wardrobe and makeup images default to `slot: styling`, which creates a single full-body front costume reference. Use `slot: three_view` for explicit three-view requests. If the front costume reference is being updated, wait for the new front to be applied before submitting the three-view request. Follow the [Fields and Tools Guide](references/system-operation.en.md) to check the prerequisite job and confirm its writeback.

## Quick Reference

| Task | Must read |
| --- | --- |
| Generate or rewrite a character appearance description | Both references |
| Adjust only styling (makeup, wardrobe, posture, etc.) | `references/system-operation.en.md` + the Makeup and Posture dimensions in dimensions.en.md |
| Local tweaks (add an identifying mark, change the hairstyle) | `references/system-operation.en.md`; dimension density per dimensions.en.md |
| Generate a portrait, front costume reference, or three-view sheet | `references/system-operation.en.md` |

## Common Mistakes

- Inventing a face without reading the screenplay: the appearance must be derivable from the drama. Call read_script first, then expand.
- Writing only gender and generic features, with no nationality/ethnicity or era: establish the origin from the bio or screenplay, then turn origin and period into facial features, skin, hair, and traces of life.
- Treating nationality/ethnicity as one fixed look, or using "period feel" as a description: labels cannot replace concrete shapes, colors, and textures, and stereotypes must be avoided.
- Inventing a nationality, ethnicity, or period: when the sources are unclear, describe only what can be inferred and state the evidence and uncertainty when delivering the draft.
- Stacking vague adjectives: "outstanding bearing, regular features" is as good as writing nothing. Every dimension must be specific about shape, size, and color (see the quality bar in dimensions.en.md).
- Writing the character with a full set of perfect features: without identifying marks and slight asymmetries, a character cannot stay consistent across images. The Identification dimension is mandatory.
- Putting personality, history, occupation, or historical exposition into appearance: the bio belongs in bio; styling belongs in look.stylingNote. The appearance text describes only visible features and visual presence derived from those facts.
- Rewriting all fields on a partial update: pass only the fields being changed to upsert_character, to avoid overwriting the user's manual edits.
- Launching image generation when the user has not asked: description and image generation are two separate steps — deliver the description and confirm first.
