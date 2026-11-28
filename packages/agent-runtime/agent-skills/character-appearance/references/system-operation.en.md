# Fields and Tools Guide

## Three texts, never mixed

- **appearance**: The main body of the appearance description — gender presentation, apparent age, bone structure, facial features, skin tone, hairstyle and hair color, identifying marks, visual presence. It focuses on facial features and stable, recognizable traits; build is only a brief supplement.
- **look.stylingNote**: The styling description — makeup, hairstyle styling and hair accessories, wardrobe, accessories, overall styling; it may include a default posture. It is the current default look's styling note, read and written through the nested `look` in the Agent character DTO and persisted on the default look rather than the old character columns. It is a component of the default prompt for front costume reference generation, not a character dossier.
- **bio**: The character bio — history, personality, occupational narrative. Do not write it into appearance or look.stylingNote.
- Personality and history must not become the main body of an appearance description; conversely, appearance must not contain invisible words like "strong-willed" or "tragic."

## What goes into a single-character styling note

- Limit `look.stylingNote` to the target character's visible styling. Include makeup, hair styling, clothing, shoes, worn accessories, and established personal assistive devices such as glasses, a cane, or a wheelchair. Describe default poses the character can sustain independently, with their own assistive device if needed.
- Before saving, remove other people (including unnamed friends, partners, or bystanders), vehicles, furniture, sets, background objects, and story props. Translate actions that depend on them into the character's expression, weight distribution, or body position. Keep scene interactions and settings in the script or storyboard.
- For example, turn the script detail “navy jacket, leaning on a car with an arm around a friend and chin slightly raised” into “navy jacket, weight shifted slightly to the right, shoulders relaxed, chin slightly raised.”

Apply this check when drafting a new styling note or rewriting one at the user's request. An image-only request leaves the saved character profile intact.

## Mapping dimensions to fields

| Dimension | Destination |
| --- | --- |
| [Gender] [Bone structure] [Facial features] [Identification] [Presence] | appearance |
| [Hair] | Hair color / texture / length → appearance; updo / hair accessories → look.stylingNote |
| [Makeup] [Posture] | look.stylingNote |
| Age, gender, occupation | Standalone fields age / gender / occupation; do not repeat them in the appearance text |
| History, personality narrative | bio (when the user asks) |

## Tool constraints

1. **Gathering material**: `read_script` the character's relevant scenes and dialogue; `list_characters` / `get_character` to check existing bio, appearance, look.stylingNote. Never invent settings that contradict the dictionary or the screenplay.
2. For **partial updates**, pass only the fields being changed to `upsert_character`. Omitted fields keep their values. Pass styling as `look: { stylingNote: "..." }`. Omitting `look` keeps its value and passing whitespace clears it. Confirm with the user before clearing it. Preserve existing material when adding details and replace only the content the user explicitly asks to rewrite.
3. **Creating characters**: do not pass id; for aliases of the same character, confirm with the user first whether they are the same person, to avoid duplicate dictionary entries.
4. **Delivery order.** Present the proposed text for confirmation before saving it. Cover all nine dimensions for a full appearance description and show only the affected details for a partial update. If the user explicitly asks to write directly into the dictionary, save first and report afterward.
5. **Image generation.** Call `generate_character_image` when the user explicitly asks for an image. Use `avatar` without a prompt: the server composes the portrait from the saved `appearance` only and never reads `look.stylingNote`. Use `styling` for wardrobe or makeup images to generate a single full-body front costume reference from the portrait and saved `look.stylingNote`. Use `three_view` for an explicit three-view request, using the current front costume reference as its source. The server composes and applies both look images; the styling note only feeds those two look-image types.
   - When updating both images, submit `styling` first and save its `jobId`. If a three-view request encounters `REFERENCE_IN_PROGRESS`, find the front costume job using `blockingJobId` on submission errors or the job ID in the error message for queued jobs.
   - Check the front costume job with `get_job_status` (`kind: image`). Wait while it is `queued`, `running`, or `finalizing`, even when the character still has an older front reference. Once the job reports `succeeded`, call `get_character` and verify that the `look.assets` entry with `role: reference` has an `assetId` equal to the job's `assetIds[0]`. Submit or retry `three_view` once those IDs match.
   - If the prerequisite job fails, report the failure. If you cannot confirm writeback in the current turn, report the front reference status and tell the user the three-view request is still unsubmitted.
6. **Consistency**: appearance features already written are the anchor for all subsequent image generation; when modifying identification-level features, remind the user that it will affect the consistency of existing images.
