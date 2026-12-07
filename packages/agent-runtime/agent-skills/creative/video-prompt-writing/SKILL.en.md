---
name: video-prompt-writing
description: Use when turning a screenplay and shot timeline into video prompts covering action, framing, lighting, camera movement, rhythm, and reference material.
metadata:
  version: "1.1.0"
---

# Writing Video Prompts

Gather the intended action, emotion, camera position, framing, and rhythm from the screenplay and user direction. Keep the shot order and durations from the timeline. Resolve ambiguous mentions to specific characters, sets, or objects. Use the characters and events established in the screenplay.

## Prompt shape

- Subjects: character name + established look; do not bind the same character both as a subject and as a plain reference image.
- Scene: set name plus the light/time/weather explicitly present in the script.
- Camera: framing, angle, movement, and lens in timeline order. For one uninterrupted take with several reference frames, write a continuous opening → intermediate node → closing move within the same shot and map each image to one time point; do not turn the references into multiple shots or cuts.
- Materials: every reference states a purpose and scope; omit materials with no purpose.
