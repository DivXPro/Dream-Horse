---
name: production-storyboarding
description: Use for Smart Shots in Production, creating or revising production roll shots (rollId, pshot_), writing production shot prompts, or scheduling verbatim dialogue, performance, sound, and timing within a roll.
metadata:
  version: "1.0.1"
---

# Production Roll Storyboarding

Write executable audiovisual shots for a production roll. The `description` covers composition, blocking, performance, camera movement, verbatim dialogue, and applicable ambience, sound effects, music, or voiceover. Indicate where audio enters, whether it is offscreen, and how it continues across cuts. Write in the screenplay's language and tag characters with registered `@RealName` references. Take the original lines from the screenplay. User–Agent chat and task instructions provide direction for the work.

## Workflow

1. Use `read_script` to read the scene, `get_shots_by_scene` to check existing screenplay panels, and `get_production_rolls_by_scene` to find the target roll, its existing shots, and its budget.
2. Treat existing screenplay panels as both visual references and sources for the camera plan. For every source shot, read `framing`, `angle`, `movement`, and `lens` together with the move direction, opening frame, closing frame, and pace written in `description`; every production shot must carry the applicable camera setup into its own `description`. Then split, combine, or add shots according to performance beats, audiovisual cuts, and the roll budget. One panel may become several production shots and several panels may become one. Add reactions or inserts supported by the screenplay and preserve story order and who performs each action.
3. Read the [Production Shot Operations Guide](references/system-operation.en.md) before writing. For durations, cuts, or dialogue placement, read [Estimating Production Shot Duration](references/shot-timing.en.md). Make room for the full line inside one roll before choosing picture cuts. Check positions, eyelines, prop handling, light, and sound continuity across shots.
4. To insert a shot between existing shots in a roll, create a separate new production shot and position it with `move_production_shot` immediately before or after the target shot in the same roll. Never rewrite the text of neighboring existing cards. Each existing card's ID, relative order, text, and generated image must stay together.
5. Check the shot count, order, and budget against tool receipts.
6. When importing a sketch, using an existing asset, or regenerating an image, follow the operations guide and get explicit user approval before replacing an existing production shot image.

## Inherit the Camera Plan from Screenplay Panels

When generating production shots from the screenplay storyboard, never inherit the image while dropping the camera plan. Every production shot `description` must state the applicable framing, camera position and angle, lens, and camera movement. State “locked camera” explicitly for a static shot.

- Treat the screenplay panel's `movement` as a main-move label and expand it with its `description` into an executable opening frame, path, pace, and closing frame. Put specific rack-focus, zoom, vertical, arc, or lateral directions in the production prompt.
- When one screenplay panel becomes several production shots, assign a camera setup and movement that fit each new shot's picture task; do not copy one move mechanically across all of them.
- When several screenplay panels become one production shot, merge only if their camera moves can continue naturally. Otherwise keep a cut, or specify the trigger and completion of the in-shot repositioning, zoom, or focus change.
- Give reactions and inserts a complete camera setup too. If the source has no camera configuration or it conflicts with the story and composition, complete or adjust it from the scene's space and narrative needs, then state the final camera plan explicitly. Never omit it silently.

## Acting in Production Storyboard Prompts

For performance-led shots, read [Writing Performances for Production Storyboards](references/acting-performance.en.md). Describe whom the character wants to affect, what they do, what triggers it, and how the other person reacts. Keep the original wording and speaker, and mark pauses, delivery, and action timing when relevant. Anchor each shot in a readable pose or reaction and choose details the framing can show. For an image-only prompt, choose one visible moment.

Example

- Shot 01. Over-the-shoulder medium shot. `@Zhou Lan` sits with her back to camera at left. She pushes the keys across the table with a scrape and says, “The keys are here.”
- Shot 02. `@Lin Wan` stops halfway through turning a page. `@Zhou Lan` continues offscreen, “You decide.”

Adapted from the acting principles and performance grammar in `ai-acting-director` (CC BY 4.0).
