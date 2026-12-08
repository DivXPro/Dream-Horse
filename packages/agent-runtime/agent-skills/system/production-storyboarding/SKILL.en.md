---
name: production-storyboarding
description: Use for Smart Shots in Production, creating or revising production roll shots (rollId, pshot_), writing shot prompts, or scheduling verbatim dialogue, performance, sound, and timing within a roll.
metadata:
  version: "1.3.0"
---

# Production Roll Shots

Write executable audiovisual shots for a production roll. Each uninterrupted take is one production shot card with one continuous `description`, covering composition, blocking, performance, camera movement, verbatim dialogue, and applicable ambience, sound effects, music, or voiceover. Indicate where audio enters, whether it is offscreen, and how it continues across cuts. Write in the screenplay's language and tag characters with registered `@RealName` references. Take the original lines from the screenplay. User–Agent chat and task instructions provide direction for the work.

## Workflow

1. Use `read_script` to read the scene and `get_shots_by_scene` to check existing screenplay panels. Pass `sceneId` and `rollId` to `get_production_rolls_by_scene` to read the target roll, its budget, and `continuity` with the prior roll’s closing shot and the following roll’s opening shot in the same scene. If the target has yet to be identified, first list the scene’s rolls with `sceneId` alone, then read the chosen roll’s boundaries.
2. Decide the production shot count from actual cut points before developing the picture. When several screenplay panels belong to one uninterrupted take, combine them into one production shot and write the opening, necessary intermediate states, and closing in one continuous `description`. Carry the source shots’ `framing`, `angle`, `movement`, `lens`, and any opening frame, closing frame, or speed into the production shot’s `description`. Split, combine, or add shots within the roll budget.
3. Load `production-shot-craft` with `load_agent_skill` for performance, sound and picture beats, or timing. Read the [Production Shot Operations Guide](references/system-operation.md) and [Roll Budget](references/roll-budget.md) before writing. Make room for the full line inside one roll before choosing picture cuts.
4. To insert a shot between existing shots in a roll, create a separate new production shot and position it with `move_production_shot` immediately before or after the target shot in the same roll. Never rewrite the text of neighboring existing cards. Each existing card's ID, relative order, text, and generated image must stay together.
5. Before writing, check each affected join: prior roll close to this roll’s opening, and this roll’s close to the following roll’s opening. Use the screenplay to distinguish continuous action, a time jump, or an intentional cut. For continuous action, compare blocking and eyelines, action progress, wardrobe, prop ownership and state, light, and sound. Write inherited visible facts into this roll’s opening and record the closing state that affects the next roll. If an adjacent roll is empty or evidence is insufficient, proceed with facts the screenplay establishes and flag any unverified join. If a fix requires changing a neighboring shot, identify the shot and specific conflict and follow the user’s requested scope.
6. Check the shot count, order, and budget against tool receipts. When the opening or closing shot changes, read the same roll again to verify the actual joins and report any remaining conflicts.
7. When importing a sketch, using an existing asset, or regenerating an image, follow the operations guide and get explicit user approval before replacing an existing production shot image.

8. For an uninterrupted take, the production card stores ordered connections to external image nodes in the roll via `referenceFrameNodeIds`, from the opening through the intermediate states to the closing. `import_production_sketches` and `update_production_shot` set or replace the opening for each target shot and preserve any later connections. Choose a clean opening still for a new shot and describe the other moments in `description`. Keep the intermediate and closing frames for that same take out of the bulk shot import. For video submission, follow `video-generation` to prepare the ordered keyframes.
