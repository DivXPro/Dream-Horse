---
name: video-generation
description: Use when planning, normalizing, or submitting a DreamLoom video generation task. Covers creative prompt normalization, structured materials, shot timelines, reference purposes/scopes, and the one-submit task contract shared by all video providers.
metadata:
  version: "1.0.0"
---

# Video generation (shared layer)

This skill is provider-neutral. Model fields, reference syntax and material limits live in provider skills (for example `kling-video`).

## Workflow

1. Read the roll prompt, shot timeline, and registered characters/locations/props. Call `list_characters` / `list_locations` / `list_props` when needed.
2. Identify intent: action, emotion, camera, framing, pacing, aspect ratio. Never invent events or characters absent from the script.
3. Normalize the user prompt: keep character names, appearance and styling; replace ambiguous references with registered entities; preserve the timeline order and per-shot duration.
4. State a **purpose** and **scope** for every reference material, e.g. "character styling: costume and hair, whole film".
5. Call `submit_video_job` exactly once. Submit entity ids, look intent and material purposes through that tool; never hand-build provider JSON.

## Prompt shape

- Subjects: character name + registered look; do not bind the same character both as a subject and as a plain reference image.
- Scene: location name plus the light/time/weather explicitly present in the script.
- Camera: framing, angle, movement and lens in timeline order.
- Materials: every reference states a purpose and scope; omit materials with no purpose.
- Constraints: do not write model settings (resolution, duration, seed); DreamLoom injects them from the original request.

## Fallbacks

- If a subject is not ready, failed, or lacks images, degrade to ordinary reference images and record the reason. Never pretend a subject was used.
- If the Agent is unavailable or times out, the template composer produces a safe draft. Never submit a second job after a timeout.
- Auto-bind only succeeded default voices; never auto-create voices.

## References

- [Full workflow and material rules](references/workflow.en.md)
