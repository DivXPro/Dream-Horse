---
name: storyboarding
description: Use for screenplay storyboard panels, automatic storyboarding in the Writing view, scene shot cards (shot_), visual composition and continuity review, or scene shot images. Use production-storyboarding for production roll breakdowns, pshot_ cards, and production prompts.
metadata:
  version: "2.3.0"
---

# Screenplay Storyboard

Each scene shot card represents a continuous picture segment in the planned edit and can carry several story beats. Lead the `description` with framing and visible relationships, including subject placement, posture, eyelines, foreground and background, key props, and lighting. Describe important changes within the shot in chronological order, including the opening and closing frames where relevant.

Summarize the plot only where it motivates the image, in a short phrase such as “after hearing the refusal.” Exclude user–Agent chat, task instructions, verbatim screenplay lines, sound effects, music, voiceover, and recording notes. Convey exchanges through the speaker's and listener's visible actions and reactions. Include existing in-world writing only when the composition needs it to be legible.

Example: `Over-the-shoulder medium shot. @Zhou Lan's shoulder fills the left foreground. After hearing the refusal, @Lin Wan stops turning the page in the window light at right, her finger holding the page halfway up.`

## Seating and Multi-Camera Continuity Within a Scene

Choose a reference frame that shows the full seating plan. Use fixed landmarks to establish seat order, facing, and each person's position relative to the furniture. Carry those physical relationships across shots and use each camera position to determine screen sides and depth order.

Keep the main character's established appearance and costume for the scene. Give each recurring foreground guest a fixed reference tied to their seat and identifying features. Keep the count, clothing colors, and postures of distant extras consistent by area. For each shot, state the camera position and direction, the near-to-far seat order, who is visible and how much is shown, and the action in the current beat.

Before batch generation, review the reference wide shot and then a reverse angle. For each image, check seat order, the number of people in frame, facing, and expression, in that order. Correct the camera or blocking description first if positions drift. See [Seating and Multi-Camera Continuity](references/scene-continuity.en.md).

## Workflow

1. Start automatic storyboarding with `read_script`, then use `get_shots_by_scene` to check the existing panels. Treat user chat as direction and use the screenplay and authorized story material as sources for what happens in the scene.
2. Read [Storyboard Theory and Creative Principles](references/theory.en.md). Decide what viewers see and when. Hold when performance, blocking, camera movement, or a focus shift can deliver the information within the shot. Cut when it serves the story. Edit points determine the shot count, with no default count or per-scene cap. Alternate setups and multiple panels depicting the same shot do not add to the count. Choose framing by narrative function, then set the angle, lens, blocking, and visible light. Read [Writing Camera Movement](references/camera-movement.en.md) for moving shots and [Choosing Light](references/lighting.en.md) for lighting work. For multi-camera scenes, use the continuity guidance above to establish the layout before deciding each shot's visible range. Check the axis, eyelines, positions, source, and lit side across cuts.
3. Follow the [Scene Storyboard Operations Guide](references/system-operation.en.md) for scene shots. When duration is needed, estimate the time for the action and the image to read, and set `durationMs`. For an image prompt, choose one key frame and carry over the shot's `movement` and any direction, opening frame, and closing frame specified in `description`. Sketch mode follows “Sketch Fidelity” below, adds red camera arrows for clearly specified moves, and leaves static shots arrow-free.
4. Automatic storyboarding preserves the content and relative order of substantive shots present at the start of the turn. Create only missing shots. When the existing board already covers the scene, report the result without writing. Edit existing shots or replace the scene board only when the user explicitly requests an edit or a full breakdown.
5. To insert a shot between existing shots, create a separate new card and position it with `move_storyboard_shot` immediately before or after the target shot. Never rewrite the text of neighboring existing cards. Each existing card's ID, relative order, text, and generated image must stay together. Verify writes and moves against tool receipts.

## Sketch Fidelity

A sketch is a staging draft. Set the overall composition, camera position, pose and placement, eyelines, screen direction, and relative proportions of heads, bodies, and props first. Add only the setting lines needed to make the staging readable. Use loose contours and simple shapes for people. Keep faces to direction and eyeline, and reduce hair and costume to recognizable silhouettes. Keep only the space, pathways, and prop placement in the background. Indicate light with two or three broad light-gray values. Keep placement and proportion accurate even when contours are loose. Use references to maintain continuity of characters, props, and space.
