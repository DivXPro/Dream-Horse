# Fields and Tools Guide

## Three texts, never mixed

- **appearance**: The main body of the appearance description — gender presentation, apparent age, bone structure, facial features, skin tone, hairstyle and hair color, identifying marks, visual presence. It focuses on facial features and stable, recognizable traits; build is only a brief supplement.
- **look.stylingNote**: The styling description — makeup, hairstyle styling and hair accessories, wardrobe, accessories, overall styling; it may include a default posture. It is the current default look's styling note, read and written through the nested `look` in the Agent character DTO and persisted on the default look rather than the old character columns. It is a component of the default prompt for character reference sheet generation, not a character dossier.
- **bio**: The character bio — history, personality, occupational narrative. Do not write it into appearance or look.stylingNote.
- Personality and history must not become the main body of an appearance description; conversely, appearance must not contain invisible words like "strong-willed" or "tragic."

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
2. **Partial updates**: `upsert_character` — pass only the fields being changed; omit fields to keep their old values. Pass styling as `look: { stylingNote: "..." }`; omit `look` to retain it, and pass whitespace to clear it. Confirm with the user before any clearing operation. When substantive content already exists, only add to it — never overwrite — to avoid erasing the user's manual edits.
3. **Creating characters**: do not pass id; for aliases of the same character, confirm with the user first whether they are the same person, to avoid duplicate dictionary entries.
4. **Delivery order**: first give the complete nine-dimension description in the reply for user confirmation; upsert only after confirmation. Write first and report afterward only when the user explicitly says "write it straight into the dictionary."
5. **Image generation**: launch only when the user explicitly asks. The base character image uses `generate_character_image`; the base image does not carry styling, while the character reference sheet automatically incorporates `look.stylingNote`. The prompt for a given generation should only add imagery, composition, camera angle, or temporary requirements. When the job completes, the server automatically updates the default look image and retires the old one — do not manually write back the assetId or manage look-asset links.
6. **Consistency**: appearance features already written are the anchor for all subsequent image generation; when modifying identification-level features, remind the user that it will affect the consistency of existing images.
