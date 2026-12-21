---
name: character-appearance
description: Use when 用户要求生成、完善或重写角色形象描述/外貌设定（捏脸），依据剧本、故事为角色定妆，或生成、更新角色定妆照（正面、侧面、背面三视图）。从剧作、角色小传和世界观取材，补足国籍/族裔、时代与地域带来的样貌特征，按十维度展开为具体、有辨识度、可稳定复现的视觉描述，并正确写入 appearance / look.stylingNote 等字段。 / Use when the user asks to generate, refine, or rewrite a character appearance description (facial design), establish a look from a screenplay or story, or generate or update a character styling photo with front, side, and back views. Draw from the drama, character bio, and worldbuilding; fill in facial traits shaped by nationality/ethnicity, era, and region; expand across ten dimensions into concrete, distinctive, reproducible visual descriptions; and write them correctly into fields such as appearance / look.stylingNote.
metadata:
  version: "1.3.0"
---

# Character Appearance Description Generation

## Workflow

1. For character design, use `load_agent_skill` to load the ten-dimension guide in `character-design`.
2. Gather material: first `read_script` the character's relevant scenes and dialogue; use `list_characters` / `get_character` to check existing dictionary entries (bio, appearance, look.stylingNote, age, gender, occupation), and read the drama's worldbuilding settings. Establish four facts before drafting: nationality/ethnicity or regional origin, era and region, screenplay/bio evidence, and what can only be inferred. Never state an unsupported item as certain.
3. Use the screenplay and biography to establish the character’s origin and era before drafting appearance and styling.
4. Before writing, read the [Fields and Tools Guide](references/system-operation.en.md) and map each dimension onto appearance / look.stylingNote / standalone fields according to the mapping. When drafting or rewriting `look.stylingNote`, check that every detail can be shown in the character's styling photo alone. Translate scene actions such as posing with others or leaning on a car into the character's own posture.
5. When generating or rewriting an appearance description, append a separate `[Presentation]` line to the saved `appearance`. Follow the writing guide for the background, framing, and visible attire. Default to a shoulders-up close-up on a solid background for humans, with bare shoulders and neck for clearly adult characters. Adapt these choices to the form and established design of non-human characters.
6. Write with `upsert_character` and pass only the fields being changed. Preserve existing material when adding details. When the user requests a rewrite, replace only the requested content.
7. Use `generate_character_image` only when the user explicitly asks for an image. For a portrait, use `slot: avatar`. The server uses the saved appearance description. For a styling photo or a three-view sheet, use `slot: three_view`. The server uses the existing portrait and saved styling notes to generate one image with front, side, and back views. Call it the “styling photo” when speaking to the user. Follow the [Fields and Tools Guide](references/system-operation.en.md) to confirm the result was applied.
