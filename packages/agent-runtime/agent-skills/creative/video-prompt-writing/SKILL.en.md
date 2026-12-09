---
name: video-prompt-writing
description: Use when turning a screenplay and shot timeline into video prompts covering action, framing, lighting, camera movement, rhythm, and reference material.
metadata:
  version: "1.3.0"
---

# Writing Video Prompts

Gather the intended action, emotion, camera position, framing, and rhythm from the screenplay and user direction. Keep the shot order and durations from the timeline. Resolve ambiguous mentions to specific characters, sets, or objects. Use the characters and events established in the screenplay.

## Carry Forward the Production Rhythm

- Read the segment’s story purpose and what the audience learns from the roll prompt and shot descriptions. Express them as visual reveals or audible cues in the original sequence.
- Keep original lines, speakers, essential delivery, pauses, and reaction time on their beats. Indicate which actions and lines overlap. Under automatic timing, honor any required timing or cut conditions already written into the shot text and leave unspecified shot lengths to the video model.
- Describe the closing beat with a visible state, such as “the badge stays in her left palm, stamp up.” When continuing a prior roll, state the action and visible condition at the opening.
- When compressing the prompt, remove repeated reference descriptions, workflow commentary, and vague style words first. Keep the reveal, original dialogue, required reaction time, and closing image in their shots.

## Prompt shape

- Subjects: character name + established look; do not bind the same character both as a subject and as a plain reference image.
- Scene: set name plus the light/time/weather explicitly present in the script.
- Camera: framing, angle, movement, and lens in timeline order. For one uninterrupted take with several reference frames, write a continuous opening → intermediate node → closing move within the same shot and map each image to one time point; do not turn the references into multiple shots or cuts.
- Materials: every reference states a purpose and scope; omit materials with no purpose.

## Opening Frames and Prop Appearance Photos

- When two references are confirmed to show the same physical prop, use the opening frame for its position or holder, condition, and the stated item count. Use the prop photo for specified appearance details such as cracks, material, or wear. Follow the same object through movement, handoff, and the closing state.
- A purpose can be “appearance of the cracked screen on the phone already at the right of the vanity,” with scope “from the opening until she picks up the phone.” In the prompt, show the action: one cracked phone sits on the vanity’s right side, she picks it up in her right hand, and its original spot is empty.
- For two copies of the same model, a position conflict, or uncertain identity, use established positions or holders to keep the objects distinct. Bind only the objects supported by the shot or confirmed sources. Report any unresolved conflict that affects the result. Use system-assigned reference numbers.
