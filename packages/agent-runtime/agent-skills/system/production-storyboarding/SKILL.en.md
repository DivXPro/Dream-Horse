---
name: production-storyboarding
description: Use for Smart Shots in Production, creating or revising production roll shots (rollId, pshot_), writing production shot prompts, or scheduling verbatim dialogue, performance, sound, and timing within a roll.
metadata:
  version: "1.1.0"
---

# Production Roll Storyboarding

Write executable audiovisual shots for a production roll. The `description` covers composition, blocking, performance, camera movement, verbatim dialogue, and applicable ambience, sound effects, music, or voiceover. Indicate where audio enters, whether it is offscreen, and how it continues across cuts. Write in the screenplay's language and tag characters with registered `@RealName` references. Take the original lines from the screenplay. User–Agent chat and task instructions provide direction for the work.

## Workflow

1. Use `read_script` to read the scene, `get_shots_by_scene` to check existing screenplay panels, and `get_production_rolls_by_scene` to find the target roll, its existing shots, and its budget.
2. Carry the source shots’ `framing`, `angle`, `movement`, `lens`, and any opening frame, closing frame, or speed into the production shot’s `description`. Split, combine, or add shots within the roll budget.
3. Load `production-shot-craft` with `load_agent_skill` for performance, sound and picture beats, or timing. Read the [Production Shot Operations Guide](references/system-operation.md) and [Roll Budget](references/roll-budget.md) before writing. Make room for the full line inside one roll before choosing picture cuts.
4. To insert a shot between existing shots in a roll, create a separate new production shot and position it with `move_production_shot` immediately before or after the target shot in the same roll. Never rewrite the text of neighboring existing cards. Each existing card's ID, relative order, text, and generated image must stay together.
5. Check the shot count, order, and budget against tool receipts.
6. When importing a sketch, using an existing asset, or regenerating an image, follow the operations guide and get explicit user approval before replacing an existing production shot image.
