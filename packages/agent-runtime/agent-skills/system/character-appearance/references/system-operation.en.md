# Fields and Tools Guide

## Three texts, never mixed

- **appearance**: The main body of the appearance description — gender presentation, apparent age, and the visible traces of nationality/ethnicity and era, plus bone structure, facial features, skin tone, hairstyle and hair color, identifying marks, and visual presence, ending with the `[Presentation]` line. It focuses on facial features and stable, recognizable traits; build is only a brief supplement. Write only the visual result of origin and period, never labels or historical exposition.
- **look.stylingNote**: The styling description covers makeup, hairstyling, hair accessories, wardrobe, accessories, the overall look, and optionally a default posture. The Agent reads and writes it through the nested `look`. The server saves it on the default look and uses it in the character styling photo prompt, which produces the front, side, and back views.
- **bio**: The character bio — history, personality, occupational narrative, and one source for nationality/ethnicity, era, region, and living circumstances. Extract the facts and translate them into visual traits; do not copy the passage into appearance or look.stylingNote.
- Personality and history must not become the main body of an appearance description; conversely, appearance must not contain invisible words like "strong-willed" or "tragic."

## What goes into a single-character styling note

- Limit `look.stylingNote` to the target character's visible styling. Include makeup, hair styling, clothing, shoes, worn accessories, and established personal assistive devices such as glasses, a cane, or a wheelchair. Describe default poses the character can sustain independently, with their own assistive device if needed.
- Before saving, remove other people (including unnamed friends, partners, or bystanders), vehicles, furniture, sets, background objects, and story props. Translate actions that depend on them into the character's expression, weight distribution, or body position. Keep scene interactions and settings in the script or storyboard.
- For example, turn the script detail “navy jacket, leaning on a car with an arm around a friend and chin slightly raised” into “navy jacket, weight shifted slightly to the right, shoulders relaxed, chin slightly raised.”

Apply this check when drafting a new styling note or rewriting one at the user's request. An image-only request leaves the saved character profile intact.

## Mapping dimensions to fields

| Dimension | Destination |
| --- | --- |
| [Gender] [Nationality/Ethnicity] [Era] [Bone structure] [Facial features] [Identification] [Presence] | appearance |
| [Hair] | Hair color / texture / length → appearance; updo / hair accessories → look.stylingNote |
| [Makeup] [Posture] | look.stylingNote |
| [Presentation] | End of appearance, with the portrait background, framing, and visible attire from the writing guide |
| Age, gender, occupation | Standalone fields age / gender / occupation; do not repeat exact values, but apparent age and visible traces of occupation or era may enter appearance |
| History, personality narrative | bio (when the user asks); nationality/ethnicity, era, and regional facts that support the character's origin are translated into appearance |

## Sourcing Origin and Era

1. First call `read_script` for the character's relevant scenes, first appearance, and how others address or describe them; then call `get_character` for bio, appearance, look.stylingNote, age, gender, and occupation; read worldbuilding settings as required by the general guide.
2. Before writing, check internally: nationality/ethnicity or regional origin, era and region, screenplay/bio evidence, and what can only be inferred. Do not paste this source check into appearance.
3. Use the screenplay and character bio as the main evidence for the person; let worldbuilding constrain era and region. If sources conflict, use the most specific description that does not contradict the setting and state the uncertainty when delivering the draft.
4. If the sources do not specify nationality/ethnicity or period, do not force a label. Describe only the broad regional/period traits supported by names, language, places, occupation, kinship, props, and plot. If that is still impossible, tell the user which setting is missing.
5. Because the character avatar reads `appearance` only, every period/ethnic trait required in the portrait — facial baseline, skin tone, skin texture, natural hair color and length, static scars, and similar — must be written into `appearance`, not only into `look.stylingNote`.

## Portrait Presentation Line

When drafting or rewriting `appearance`, end it with the `[Presentation]` line. Retain any existing presentation line when editing individual traits. The avatar uses this line for framing, background, and visible attire. Record costume and styling in `look.stylingNote`. Carry the relevant physical traits into styling-photo, storyboard, and video prompts, omitting the presentation line.

When drafting or rewriting an appearance description, add a separate `[Presentation]` line at the end of `appearance`. Include it even for text-only requests. Use this wording for clearly adult human characters.

`[Presentation] Uniform solid-color background. Shoulders-up close-up with the face centered and the lower edge near the collarbones. Bare shoulders and neck, with no collar, straps, or clothing visible in frame.`

- Use a single background color without gradients, textures, patterns, or scenery.
- For minors or humans of unclear age, use appropriate clothing with the same framing and solid-color background.
- For non-human characters, choose framing, background, and attire that suit their form and established design. Keep the solid background when it fits, frame the most recognizable features, and preserve natural coverings such as fur, scales, or shells.
- Use the literal tag `[Presentation]` or `[呈现]`, followed by text in the drama's content language.

## Tool constraints

1. **Gathering material**: `read_script` the character's relevant scenes and dialogue; use `list_characters` / `get_character` to check existing bio, appearance, look.stylingNote, age, gender, and occupation; read worldbuilding as required by the general guide. Establish the source for nationality/ethnicity and era/region before writing. Never invent settings that contradict the dictionary or the screenplay.
2. For **partial updates**, pass only the fields being changed to `upsert_character`. Omitted fields keep their values. Pass styling as `look: { stylingNote: "..." }`. Omitting `look` keeps its value and passing whitespace clears it. Confirm with the user before clearing it. Preserve existing material when adding details and replace only the content the user explicitly asks to rewrite.
3. **Creating characters**: do not pass id; for aliases of the same character, confirm with the user first whether they are the same person, to avoid duplicate dictionary entries.
4. **Delivery order.** Present the proposed text for confirmation before saving it. Cover all ten dimensions for a full appearance description and show only the affected details for a partial update. If the user explicitly asks to write directly into the dictionary, save first and report afterward.
   When nationality/ethnicity or era can only be inferred, state the evidence and uncertainty in one sentence; never present an inference as fact.
5. **Image generation.** Call `generate_character_image` when the user explicitly asks for an image. Use `avatar` for a portrait based on the saved `appearance`. Save period and ethnic traits and the `[Presentation]` line in `appearance` first. Use `three_view` for the character styling photo. The server uses the existing portrait and `look.stylingNote` to generate and apply a sheet with front, side, and back views in one job.
   - When generating or updating the portrait first, wait for its job to succeed with `get_job_status` (`kind: image`) and confirm the current portrait through `get_character` before submitting the styling photo.
   - When the styling-photo job succeeds, call `get_character` and check that the `look.assets` entry with `role: three_view` has the job's `assetIds[0]`.
6. **Consistency**: appearance features already written are the anchor for all subsequent image generation; when modifying identification-level features, remind the user that it will affect the consistency of existing images.
