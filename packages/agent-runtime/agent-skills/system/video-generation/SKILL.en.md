---
name: video-generation
description: Use when planning, normalizing, or submitting a DreamHorse video generation task. Covers creative prompt normalization, structured materials, shot timelines, reference purposes/scopes, and the one-submit task contract shared by all video providers.
metadata:
  version: "1.5.0"
---

# Video generation (shared layer)

This skill is provider-neutral. Model fields, reference syntax and material limits live in provider skills (for example `kling-video`).

## Workflow

1. Read the roll prompt, shot timeline, and registered characters/sets/props. Call `list_characters` / `list_sets` / `list_props` when needed. Production shot descriptions travel in `timeline[].text`, including explicit dialogue and reaction timing when automatic timing is enabled.
2. Load `video-prompt-writing` with `load_agent_skill` to develop the creative prompt. Carry the story purpose, new information for the audience, the time needed for dialogue and reactions, and the visible end state into the corresponding shots.
3. State a **purpose** and **scope** for every reference material, e.g. "character styling photo (three-view sheet): costume and hair, whole film".
4. Call `submit_video_job` exactly once. Submit entity ids, look intent and material purposes through that tool; never hand-build provider JSON.

The request supplies model parameters such as frame format, resolution, duration, and seed. Use the requested looks and references and bind each character once.

## Multiple References for One Uninterrupted Take

- For screenplay shots, read the rendered image from `get_shots_by_scene`. For production shots, use `openingImageAssetId` from `get_production_rolls_by_scene` to respect the user's choice of a 3D still or rendered image. When several frames constrain one continuous shot, follow `orderedFrameAssetIds` from opening through intermediate states to closing. Preserve a closing frame that returns to the opening composition. Avoid binding these images again as appearance references.
- Each reference must be a clean full-frame still. Obtain the clean single frame first if the source is a grid, split screen, collage, overlay of several moments, or sketch with camera arrows. Give each image a time point and a visual purpose in the prompt, and state that the take has no cuts.
- For a direct request to generate a single clip, use `list_video_providers` to check the model's supported frame roles and count. Pass multiple keyframes in order via `create_video_job` and `keyframeAssetIds` when supported. If the set exceeds the limit, retain the opening, closing, and intermediate frames that show the most important changes.
- If the model supports only first and last frames, pass the opening and closing in `referenceAssetIds` in that order. If it supports only a first frame, pass the opening. Describe every unbound moment as an action and timing cue in the prompt and tell the user which frames were used. If the model accepts no frames, or the user requires every image to constrain the take and the model cannot do that, explain the limitation and let the user decide whether to proceed with fewer frames.
- For roll jobs, `submit_video_job` uses the frames and timeline supplied by the original request. Explain the roles of those frames in the prompt.

## Fallbacks

- If a subject is not ready, failed, or lacks images, degrade to ordinary reference images and record the reason. Never pretend a subject was used.
- If the Agent is unavailable or times out, the template composer produces a safe draft. Never submit a second job after a timeout.
- Auto-bind only succeeded default voices; never auto-create voices.

## References

- [Full workflow and material rules](references/workflow.en.md)
