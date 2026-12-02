---
name: storyboarding
description: Use for screenplay storyboard panels, automatic storyboarding in the Writing view, scene shot cards (shot_), visual composition and continuity review, or scene shot images. Use production-storyboarding for production roll breakdowns, pshot_ cards, and production prompts.
metadata:
  version: "2.1.0"
---

# Screenplay Storyboard

Each scene shot card represents a continuous picture segment in the planned edit and can carry several story beats. Lead the `description` with framing and visible relationships, including subject placement, posture, eyelines, foreground and background, key props, and lighting. Describe important changes within the shot in chronological order, including the opening and closing frames where relevant.

Summarize the plot only where it motivates the image, in a short phrase such as “after hearing the refusal.” Exclude user–Agent chat, task instructions, verbatim screenplay lines, sound effects, music, voiceover, and recording notes. Convey exchanges through the speaker's and listener's visible actions and reactions. Include existing in-world writing only when the composition needs it to be legible.

Example: `Over-the-shoulder medium shot. @Zhou Lan's shoulder fills the left foreground. After hearing the refusal, @Lin Wan stops turning the page in the window light at right, her finger holding the page halfway up.`

## Workflow

1. Start automatic storyboarding with `read_script`, then use `get_shots_by_scene` to check the existing panels. Treat user chat as direction and use the screenplay and authorized story material as sources for what happens in the scene.
2. Read [Storyboard Theory and Creative Principles](references/theory.en.md). Decide what viewers see and when. Hold when performance, blocking, camera movement, or a focus shift can deliver the information within the shot. Cut when it serves the story. Edit points determine the shot count, with no default count or per-scene cap. Alternate setups and multiple panels depicting the same shot do not add to the count. Choose framing by narrative function, then set the angle, lens, blocking, and visible light. Read [Writing Camera Movement](references/camera-movement.en.md) for moving shots and [Choosing Light](references/lighting.en.md) for lighting work. Check the axis, eyelines, positions, source, and lit side across cuts.
3. Follow the [Scene Storyboard Operations Guide](references/system-operation.en.md) for scene shots. When duration is needed, estimate the time for the action and the image to read, and set `durationMs`. For an image prompt, choose one key frame and carry over the shot's `movement` and any direction, opening frame, and closing frame specified in `description`. Sketch mode uses black-and-white pencil line art and adds red camera arrows for clearly specified moves as described in “Camera Notation in Sketch Mode.” Static shots have no arrows.
4. Automatic storyboarding preserves the content and order of substantive shots present at the start of the turn. Append only missing shots. When the existing board already covers the scene, report the result without writing. Edit existing shots or replace the scene board only when the user explicitly requests an edit or a full breakdown. Verify writes against tool receipts.
