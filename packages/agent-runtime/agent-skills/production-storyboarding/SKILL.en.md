---
name: production-storyboarding
description: Use for Smart Shots in Production, creating or revising production roll shots (rollId, pshot_), writing production shot prompts, or scheduling verbatim dialogue, performance, sound, and timing within a roll.
metadata:
  version: "1.0.0"
---

# Production Roll Storyboarding

Write executable audiovisual shots for a production roll. The `description` covers composition, blocking, performance, camera movement, verbatim dialogue, and applicable ambience, sound effects, music, or voiceover. Indicate where audio enters, whether it is offscreen, and how it continues across cuts. Write in the screenplay's language and tag characters with registered `@RealName` references. Take the original lines from the screenplay. User–Agent chat and task instructions provide direction for the work.

## Workflow

1. Use `read_script` to read the scene, `get_shots_by_scene` to check existing screenplay panels, and `get_production_rolls_by_scene` to find the target roll, its existing shots, and its budget.
2. Treat existing screenplay panels as visual references. Split, combine, or add shots according to performance beats, audiovisual cuts, and the roll budget. One panel may become several production shots and several panels may become one. Add reactions or inserts supported by the screenplay and preserve story order and who performs each action.
3. Read the [Production Shot Operations Guide](references/system-operation.en.md) before writing. For durations, cuts, or dialogue placement, read [Estimating Production Shot Duration](references/shot-timing.en.md). Make room for the full line inside one roll before choosing picture cuts. Check positions, eyelines, prop handling, light, and sound continuity across shots.
4. Check the shot count, order, and budget against tool receipts.

## Acting in Production Storyboard Prompts

For performance-led shots, read [Writing Performances for Production Storyboards](references/acting-performance.en.md). Describe whom the character wants to affect, what they do, what triggers it, and how the other person reacts. Keep the original wording and speaker, and mark pauses, delivery, and action timing when relevant. Anchor each shot in a readable pose or reaction and choose details the framing can show. For an image-only prompt, choose one visible moment.

Example

- Shot 01. Over-the-shoulder medium shot. `@Zhou Lan` sits with her back to camera at left. She pushes the keys across the table with a scrape and says, “The keys are here.”
- Shot 02. `@Lin Wan` stops halfway through turning a page. `@Zhou Lan` continues offscreen, “You decide.”

Adapted from the acting principles and performance grammar in `ai-acting-director` (CC BY 4.0).
