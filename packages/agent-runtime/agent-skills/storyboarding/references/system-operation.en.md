# Storyboard System Operations Guide

## Two Storyboard Systems, Never Mixed

- **Screenplay scene storyboards** are this Skill's scope: you write shot entities attached to a scene; this is creative-layer shot design.
- **Production roll shot lists** are the text storyboards inside a film roll (roll) in the Production view; they are a separate dataset.
- For a production roll request, follow “Production roll shots” in the System Operation Guide. `create_production_shots` fills a roll’s sole initial blank shot first. To edit an existing `pshot_` shot’s text, use `update_production_shot` with `shotId` and the full replacement description; `rollId` is optional. `delete_production_shot` removes a confirmed leftover blank or a user-specified shot from its roll. The fields and scene storyboard tools below apply to screenplay scenes.

## Mapping System Fields to Theory Terms

The shot fields are `framing`, `angle`, `movement`, `lens`, `description` (required), and `durationMs` (optional). `description` is the prompt basis for later image/video generation and must be concrete and visualizable.

Shot numbers in the form "scene number - two-digit shot number" are derived by the system from shot order, and insertion slack is reserved automatically; you cannot and need not specify shot numbers—reordering shots is how you change shot numbers.

| Theory term | System write |
| --- | --- |
| ELS / LS | framing = 远景 (long shot) |
| FS / MS | framing = 全景 (full shot) / 中景 (medium shot) |
| MCU | framing = 近景 (medium close-up) |
| CU / ECU | framing = 特写 (close-up) |
| High angle / 俯视 | angle = 俯拍 (high angle) |
| Low angle / 仰视 | angle = 仰拍 (low angle) |
| POV / OTS / Dutch angle | State the subjective viewpoint, the over-the-shoulder relationship, or the tilted composition in `description`; `angle` only takes the base values 平视/俯拍/仰拍 (eye level / high angle / low angle) |
| Static / Dolly In / Dolly Out | movement = 固定 (static) / 推 (dolly in) / 拉 (dolly out) |
| Pan / Truck / Tracking / Handheld | movement = 摇 (pan) / 移 (truck) / 跟 (tracking) / 手持 (handheld) |
| Crane / pedestal (升降) | movement = 移 (truck), with the vertical direction stated in `description` |
| Rack focus | Not a camera movement; choose `movement` by the actual camera position, and write in `description` what the focus shifts from and to |
| Dialogue, SE, BGM, VO | Write into `description`; do not invent standalone sound fields |
| Seconds | Convert to milliseconds in `durationMs`, e.g. 3s → 3000 |
| Transitions | Do not invent standalone transition fields or parameters; write into `description` per "Writing Transitions" |

## Splitting and Shot Parameters

1. **Read the screenplay first**: Automatic storyboarding must call `read_script` first to get the scene's structured content (headings, action lines, dialogue); never fabricate from nothing. When writing, use the real `episodeId`/`sceneId` ids from the tool response explicitly—do not invent them.
2. **Split at story-driven edit points.** Each scene shot is a continuous picture segment in the planned edit. It can carry several beats, and a reveal can span several shots. Use the hold-or-cut guidance in the [theory reference](theory.en.md). There is no default count or per-scene cap. Treat a count as a creative constraint only when the user requests one. Unused alternate setups and panels depicting the same shot do not add to the count.
3. **Choose framing by narrative function.** A wide opening can establish space when viewers need to orient themselves. A detail can open the scene and leave the space to be revealed later. The accepted values are 远景/全景/中景/近景/特写 (long shot / full shot / medium shot / medium close-up / close-up).
4. **Every shot needs a focal length**: 14/24mm for spatial staging, 35/50mm close to the human eye, 85mm and above to focus emotion; choose by the narrative function the shot carries.
5. **Angle and movement serve content**: 俯拍 (high angle) for weakness or 全景 (full shot) establishing coverage, 仰拍 (low angle) for power or oppression, 手持 (handheld) for tension or a documentary feel; use moving shots only when the narrative needs them, with 固定 (static) as the default. Legal vocabulary: angle = 平视 (eye level) / 俯拍 (high angle) / 仰拍 (low angle); movement = 固定 (static) / 推 (dolly in) / 拉 (dolly out) / 摇 (pan) / 移 (truck) / 跟 (tracking) / 手持 (handheld).
6. **Duration reference.** For a first pass, allow 2–4 seconds for dialogue shots, 1.5–3 seconds for action shots, and 3–5 seconds for establishing shots. Set the actual duration using [Estimating Shot Duration](shot-timing.en.md).
7. **Dialogue integrity.** Keep a character's dialogue in the same roll where possible and keep each line entirely within one roll. When the whole line fits, cuts within the roll can follow a tonal turn, action beat, or listener reaction. When the remaining budget is too small, shorten optional lead-in time or place the intact line in a roll with enough time.
8. **Continuity**: Between adjacent shots, keep the axis consistent, eyeline directions matched, and character positions continuous, and implement the 30-degree camera rule from theory; crossing the line requires a clear narrative motivation and buffer handling.
9. **Scene joints.** A scene's first shot carries the transition from the previous scene, with a hard cut by default. Consider a fade or dissolve for large time spans, a sound bridge for emotional contrast or suspense, and a match cut at key-scene joints. For the narrative functions of transition types, see the transition chapter of theory.en.md.

## Writing `description`

- Write filmable or audible images, sounds, actions, and blocking. Start with the opening frame's subject, action, environment, and lighting. Put the key actions, changes in composition, and closing frame of a continuous shot in the same `description`, in chronological order.
- Do not write information beyond the camera; psychology must be bound to physical action and ambient sound: "He feels extreme anxiety and guilt" cannot be filmed; "He stares fixedly at the screen, his index-fingernail bitten until it bleeds, sweat drops pattering on the keyboard" can be filmed. No novelistic language; no piling up adjectives.
- Characters use their real screenplay names with the @ marker: write `@real-name` directly (names verbatim from the screenplay, e.g. `@老周`); the system converts it into a character reference. The character must already exist in the dictionary or the tool errors; create it first with the screenplay or character tools—create before use.
- **A set empty plate is not a storyboard empty shot**: Set reference images provide only an unpeopled space; `description` must restore the principal characters per the plot, stating their positions, actions, and blocking; never omit story characters just because the reference image is empty.
- **Background extras per the plot**: Decide whether background characters are needed, and their density, from the set's nature, the time, and the story mood—for example, a daytime street can have many passersby, while a late-night street has sparse pedestrians or none. When the environment is visible, state the approximate count, positions, and actions of background people; shots framed as 特写 (close-up) where the background is not visible, or shots explicitly empty of people, do not force extras in.
- Background passersby belong to picture description only: do not create them as formal characters, do not add @, do not write them into the character dictionary; background figures must not steal the narrative focus or add new plot events.
- Quote dialogue with curly quotes ("…"); appearance traits follow the character dictionary—do not invent traits that contradict it.
- POV, OTS, focus shifts, sound, and other information without standalone fields goes into `description`, but `description` must not be used to bypass character references or field constraints.

## Writing Transitions

Transitions have no standalone field; they are expressed entirely through `description`. For transition types from theory, see section 7 of theory.en.md.

- **Hard cut is the default; do not annotate it**: The vast majority of shot joins are hard cuts; `description` needs no transition wording.
- **Inter-scene visual transitions** (fade, dissolve, wipe, freeze frame): Write at the joint in the next scene's first shot or the previous scene's last shot `description`, as executable, concrete content, e.g. "image fades to black into the transition" or "dissolve from the previous scene"—not just a transition noun.
- **J-cut / L-cut**: When sound precedes the picture or continues into the next scene, state the sound's source and destination in the relevant shot's `description`, e.g. "sirens cut in early; the picture has not transitioned; the sound source is revealed in the next scene."
- **Sound blackout**: Write "sound abruptly drops to zero" at the switch, plus the image continuing alone, e.g. "the party noise cuts away, the sound instantly hollowed out, only the echo of a dripping faucet in the empty room."
- **Match cut**: The two shots' `description`s must echo each other—the outgoing shot's closing composition/action and the incoming shot's opening form a shape, action, or color match; each shot writes half, and the design is only visible when the two are read together.
- **Axial cut**: Jumping framings directly along the same axis is legal and powerful; write both shots' framings and images normally—the framing span itself is the design point.
- **Whip pan transition**: movement = 摇 (pan); `description` states the whip direction and the new space whipped into.
- **Deduplicate against the screenplay layer**: Inter-scene transitions already expressed by `transition` blocks in the screenplay (cut / dissolve / fade in, fade out / black) are not re-annotated in shot `description`s; storyboards only add the sound bridges, matches, and sound design that the screenplay layer cannot express.
- **Restraint**: Design at most one memorable non-hard-cut transition per scene; when the user's stylization needs are unconfirmed, rely mainly on hard cuts and sound bridges.

**Join example** (how two shots each write half, combining into a color match + J-cut):

- Shot A (last shot of this scene, 特写 (close-up), 固定 (static), 85mm): `@林晚` folds the red scarf away and clenches it in her fist; the camera settles on her tightened fist, the red mass centered in the frame.
- Shot B (first shot of the next scene, 特写 (close-up), 固定 (static), 85mm): A 特写 (close-up) of the red surgical lamps in the emergency room; `@陆沉`'s profile enters the frame in the red light; `@林晚`'s gasping breath enters before the picture cuts.

## Writing and Adjusting

- Before writing, call `get_shots_by_scene` to check the scene's existing shots. In automatic storyboarding, preserve the content and order of substantive shots present at the start of the turn and append only missing shots. Report the result if the existing board already covers the scene.
- For local edits to existing scene shots explicitly requested by the user, call `update_storyboard_shot` with only the changed fields. Use `create_storyboard_shots` to append up to 12 shots per call in planned order. For longer lists, confirm each batch's result before appending the next batch of remaining shots. If a receipt is unclear, check existing shots again before retrying. Production `pshot_` shots do not use these scene tools.
- Empty placeholders (shots without substantive content) can be cleared with `delete_storyboard_shot`.
- **Batch cleanup for a full breakdown.** Only when the user explicitly requests a full breakdown, clear the scene in one call with `delete_storyboard_shots`, then batch-write the new storyboard.
- Report counts from the tool responses (the number of shotIds, the deleted count); do not do mental arithmetic.

## Shot-Level Storyboard Images

- Before using `generate_storyboard_image`, call `get_shots_by_scene` to get the shot's @character references (mentions) and the scene's bound set, and pass `characterIds`/`setId` along.
- Generation uses the set and character images as references (image_to_image), not a pure text submission; write character real names in full in the prompt, because mentions are zero-width references and plain text may lack a subject. The shot image is backfilled automatically on completion.
- Scene-level final storyboard images and storyboard videos are outside the Agent tool scope: direct the user to generate them per scene in the Production view; do not initiate them yourself.
