---
name: video-generation
description: Use when planning, normalizing, or submitting a DreamHorse video generation task. Covers creative prompt normalization, structured materials, shot timelines, reference purposes/scopes, and the one-submit task contract shared by all video providers.
metadata:
  version: "1.1.0"
---

# Video generation (shared layer)

This skill is provider-neutral. Model fields, reference syntax and material limits live in provider skills (for example `kling-video`).

## Workflow

1. Read the roll prompt, shot timeline, and registered characters/sets/props. Call `list_characters` / `list_sets` / `list_props` when needed.
2. Load `video-prompt-writing` with `load_agent_skill` to develop the creative prompt.
3. State a **purpose** and **scope** for every reference material, e.g. "character styling: costume and hair, whole film".
4. Call `submit_video_job` exactly once. Submit entity ids, look intent and material purposes through that tool; never hand-build provider JSON.

The request supplies model parameters such as frame format, resolution, duration, and seed. Use the requested looks and references and bind each character once.

## Fallbacks

- If a subject is not ready, failed, or lacks images, degrade to ordinary reference images and record the reason. Never pretend a subject was used.
- If the Agent is unavailable or times out, the template composer produces a safe draft. Never submit a second job after a timeout.
- Auto-bind only succeeded default voices; never auto-create voices.

## References

- [Full workflow and material rules](references/workflow.en.md)
