---
name: kling-video
description: Use when creating Kling 4.0 video prompts or binding Kling subjects, images, videos and voices. Covers Omni reference syntax (@element_n, @image_n, @video_n, numeric voice slots), material limits, model differences, audio rules and the official Kling 4.0 API contract.
metadata:
  version: "1.0.0"
---

# Kling 4.0 video

Based on Kling AI Skill `2.0.3` and the official API docs; only the rules used by DreamHorse's generation pipeline are kept. Update this skill separately when the provider upgrades.

## Reference syntax

- Subjects: `@element_1`, `@element_2`, … in stable submission order.
- Images: `@image_1`, … for Omni `refer_image` only; keyframes are not reference images.
- Videos: `@video_1`, …; the edit source is always `@base_1`.
- Voices: `contents[].id = "1"`/`"2"`/`"3"` and prompt `@1`/`@2`/`@3`. **Never** emit `voice_1` or `@voice_1`.

The compiler owns numbering. Keep existing valid references; reject unknown references instead of guessing.

## Material rules

- Subject images: 1 `frontal_image` + 1–3 `refer_images`, 2–4 total.
- The styling photo (a three-view sheet) counts as ONE asset; never split it into three angles.
- State a purpose and scope for every material (identity/costume/scene/camera/dialogue).
- Replace names longest-first; ambiguous names and pronouns are the Agent's job, not the compiler's.

## Omni limits (4.0)

- Subjects ≤ 7, voices ≤ 3, reference images ≤ 10, reference videos ≤ 5, total materials ≤ 15.
- Keyframes may mix with other references; array order defines first/middle/last frame roles.
- Audio binds only through voice slots; never fabricate `reference_audio` when unsupported.

## Model differences

- `kling-4.0-flash` is Standard; `kling-4.0` is Pro. Capabilities are identical; submit the selected model.
- Result URLs expire quickly; the server downloads and stores them immediately.

## References

- [Omni 4.0 request rules](references/omni-4.en.md)
- [Subject and voice management](references/subjects.en.md)

Official sources:

- Kling AI Skill 2.0.3: https://clawhub.ai/klingai-dev/skills/klingai
- Elements: https://klingai.com/document-api/api/video/4-0/elements.md
- Voices: https://klingai.com/document-api/api/video/4-0/voice-customization.md
- Omni video: https://klingai.com/document-api/api/video/4-0/video-omni.md
