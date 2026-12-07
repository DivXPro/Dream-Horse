---
name: storyboarding
description: Use for screenplay storyboard panels, automatic storyboarding in the Writing view, scene shot cards (shot_), visual composition and continuity review, or scene shot images. Use production-storyboarding for production roll breakdowns, pshot_ cards, and production prompts.
metadata:
  version: "2.4.0"
---

# Screenplay Storyboard

Each scene shot card represents a continuous picture segment in the planned edit and can carry several story beats. Lead the `description` with framing and visible relationships, including subject placement, posture, eyelines, foreground and background, key props, and lighting. Describe important changes within the shot in chronological order, including the opening and closing frames where relevant.

Summarize the plot only where it motivates the image, in a short phrase such as “after hearing the refusal.” Exclude user–Agent chat, task instructions, verbatim screenplay lines, sound effects, music, voiceover, and recording notes. Convey exchanges through the speaker's and listener's visible actions and reactions. Include existing in-world writing only when the composition needs it to be legible.

Example: `Over-the-shoulder medium shot. @Zhou Lan's shoulder fills the left foreground. After hearing the refusal, @Lin Wan stops turning the page in the window light at right, her finger holding the page halfway up.`

## Workflow

1. Start automatic storyboarding with `read_script`, then use `get_shots_by_scene` to check the existing panels. Treat user chat as direction and use the screenplay and authorized story material as sources for what happens in the scene.
2. For shot design, load `storyboard-craft` via `load_agent_skill`. Use the [Scene Storyboard Operations Guide](references/system-operation.md) to map the plan to DreamLoom fields. When duration is needed, estimate the time for the action and the image to read, and set `durationMs`. For image prompts, choose a key frame and include the planned movement's direction and endpoints. In sketch mode, draw red camera arrows for clear moves and leave static shots arrow-free.
3. Automatic storyboarding preserves the content and relative order of substantive shots present at the start of the turn. Create only missing shots. When the existing board already covers the scene, report the result without writing. Edit existing shots or replace the scene board only when the user explicitly requests an edit or a full breakdown.
4. To insert a shot between existing shots, create a separate new card and position it with `move_storyboard_shot` immediately before or after the target shot. Never rewrite the text of neighboring existing cards. Each existing card's ID, relative order, text, and generated image must stay together. Verify writes and moves against tool receipts.

When writing automatic storyboards, use `continuity` for facts carried across the cut. In `lightPath`, record the lit surface, the camera-visible surface, and paths for any local reflections claimed in this shot. Use an empty list when none is claimed. Check the actual `description` against these facts and revise details the camera cannot see or the light cannot reach.
