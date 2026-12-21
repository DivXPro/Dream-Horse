---
name: storyboarding
description: Use for screenplay storyboard panels, automatic storyboarding in the Writing view, scene shot cards (shot_), visual composition and continuity review, or scene shot images. Use production-storyboarding for production roll breakdowns, pshot_ cards, and production prompts.
metadata:
  version: "2.6.0"
---

# Screenplay Storyboard

Each screenplay storyboard card depicts one key moment that can stand on its own as an image. In `description`, state the framing, subject placement, posture, eyelines, depth, key props, and lighting at that moment. When framing, subject position, or action changes substantially within an uninterrupted take, create separate cards in time order for the opening, the necessary intermediate moments, and the ending. Use text to describe the action or camera movement carrying over from the previous frame. Small changes can share one card. The cards sample the same take, and the intended edit determines the actual cut points.

Each card can store a 3D still from the shot's camera separately from the rendered image. When the still is bound, preserve its camera, framing, blocking, poses and occlusion, and focus the image prompt on character identities and visible details of styling, performance, lighting and materials. Use the [Scene Storyboard Operations Guide](references/system-operation.md) to read or update the binding.

Summarize the plot only where it motivates the image, in a short phrase such as “after hearing the refusal.” Exclude user–Agent chat, task instructions, verbatim screenplay lines, sound effects, music, voiceover, and recording notes. Convey exchanges through the speaker's and listener's visible actions and reactions. Include existing in-world writing only when the composition needs it to be legible.

Example: `Over-the-shoulder medium shot. @Zhou Lan's shoulder fills the left foreground. After hearing the refusal, @Lin Wan stops turning the page in the window light at right, her finger holding the page halfway up.`

## Workflow

1. Start automatic storyboarding with `read_script`, then use `get_shots_by_scene` to check the existing panels. Treat user chat as direction and use the screenplay and authorized story material as sources for what happens in the scene.
2. For shot design, load `storyboard-craft` via `load_agent_skill`. Use the [Scene Storyboard Operations Guide](references/system-operation.md) to map the plan to DreamLoom fields. Estimate the action or reading time covered by each card in `durationMs`. When one take spans several cards, split the take’s total duration across them; do not repeat the full duration on every card. Write a separate image prompt for each card. Require one full-frame still with no grid, split screen, collage, or combined opening and closing views. In sketch mode, draw red camera arrows for clear moves and leave static shots arrow-free.
3. Automatic storyboarding preserves the content and relative order of substantive shots present at the start of the turn. Create only missing shots. When the existing board already covers the scene, report the result without writing. Edit existing shots or replace the scene board only when the user explicitly requests an edit or a full breakdown.
4. To insert a shot between existing shots, create a separate new card and position it with `move_storyboard_shot` immediately before or after the target shot. Never rewrite the text of neighboring existing cards. Each existing card's ID, relative order, text, and generated image must stay together. Verify writes and moves against tool receipts.

When writing automatic storyboards, use `continuity` for facts carried over from the previous card. In `lightPath`, record the lit surface, the camera-visible surface, and paths for any local reflections claimed in this shot. Use an empty list when none is claimed. Check the actual `description` against these facts and revise details the camera cannot see or the light cannot reach.
