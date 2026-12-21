# Video generation workflow

## 1. Inputs

- The user's original prompt (primary source of creative intent).
- Shot timeline: per-shot text, duration, optional keyframe.
- Structured entities: characters (with default look), sets, props.
- Aspect ratio and production level: injected by the request; never rewritten by the Agent.

## 2. Entities and looks

- Select only entities explicitly mentioned, or referents that map uniquely.
- This phase uses the default look only; other looks wait for future explicit UI selection.
- The identity image and the character styling photo are different visual inputs: identity stabilizes the face, while the styling photo (three-view sheet) supplies costume/body/state.

## 3. Material purpose

Every material answers two questions:

1. What does it constrain? (identity, costume, scene space, prop appearance, camera, voice)
2. Where does it apply? (whole film, one shot, a dialogue passage)

Omit materials without a clear purpose. Never bind one asset repeatedly as fake angles.

When the opening frame and appearance photo are confirmed to show the same physical prop, submit `purpose` and `scope` against the actual `assetId` of the prop image. State which object in the shot the image supplies appearance for, and identify the applicable shots. Keep the opening position, holder, item count, and movement in the shot description. Submit a separate opening frame in its frame role and let the compiler assign reference numbers. If a model cannot accept both, follow the existing frame fallback and put the confirmed appearance details of the unused reference into the shot text.

## 4. Submission contract

- Call `submit_video_job` exactly once per task.
- Never submit provider JSON, model settings or keys.
- Subject/voice bindings must match prompt references; do not keep both an old reference and a new entity binding.
- On failure or timeout, wait for the original job; never create a second task.

## 5. Fallbacks

- Subject unavailable: use the identity image and styling photo as ordinary references and record the reason in the note.
- Missing material: still submit, listing missing entities in the note.
- Voice unavailable: omit the voice binding and keep the dialogue text.
