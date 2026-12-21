# Scene Storyboard Operations Guide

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
| Seconds | Convert to milliseconds in `durationMs`, e.g. 3s → 3000 |
| Transitions | Do not invent standalone transition fields or parameters; write into `description` per "Writing Transitions" |

## Splitting and Shot Parameters

1. **Read the screenplay first**: Automatic storyboarding must call `read_script` first to get the scene's structured content (headings, action lines, dialogue); never fabricate from nothing. When writing, use the real `episodeId`/`sceneId` ids from the tool response explicitly—do not invent them.
2. **Split at story beats and key images.** Use the hold-or-cut guidance in `storyboard-craft`. When one uninterrupted take moves through a substantial change in composition, subject position, or action state, add adjacent storyboard cards in the existing scene order for the moments that need their own image. Count shots by actual cut points. There is no default count or per-scene cap. Treat a count as a creative constraint only when the user requests one.
3. **Choose framing by narrative function.** A wide opening can establish space when viewers need to orient themselves. A detail can open the scene and leave the space to be revealed later. The accepted values are 远景/全景/中景/近景/特写 (long shot / full shot / medium shot / medium close-up / close-up).
4. **Every shot needs a focal length**: 14/24mm for spatial staging, 35/50mm close to the human eye, 85mm and above to focus emotion; choose by the narrative function the shot carries.
5. **Angle and movement serve content**: 俯拍 (high angle) for weakness or 全景 (full shot) establishing coverage, 仰拍 (low angle) for power or oppression, 手持 (handheld) for tension or a documentary feel; use moving shots only when the narrative needs them, with 固定 (static) as the default. Legal vocabulary: angle = 平视 (eye level) / 俯拍 (high angle) / 仰拍 (low angle); movement = 固定 (static) / 推 (dolly in) / 拉 (dolly out) / 摇 (pan) / 移 (truck) / 跟 (tracking) / 手持 (handheld).
6. **Duration reference.** Estimate how long the action and image need to read. Start with 1.5–3 seconds for an action and 3–5 seconds to establish a space.
7. **Continuity**: Between adjacent shots, keep the axis consistent, eyeline directions matched, and character positions continuous, and implement the 30-degree camera rule from theory; crossing the line requires a clear narrative motivation and buffer handling.
8. **Scene joints.** Default to hard cuts. Consider fades or dissolves for time gaps, and match cuts based on composition or action at key joints.

## Writing `description`

- Start with the composition, then describe the subject's placement, visible action, depth, and lighting. Example: “@老周 sits on the old sofa at frame right wiping a film camera. Dust drifts in the beam from the transom window between him and the table.”
- When an uninterrupted take has several cards, keep each `description` focused on that card's moment and mark it “same take continues,” with the action or camera direction carried over. Describe the opening and ending on their respective cards.
- Express emotion through visible poses and actions, such as “He stares at the screen, finger hovering over Enter.” Summarize dialogue and plot only to motivate the image. Exclude verbatim lines, chat excerpts, task instructions, and audio details from scene cards.
- Characters use their real screenplay names with the @ marker: write `@real-name` directly (names verbatim from the screenplay, e.g. `@老周`); the system converts it into a character reference. The character must already exist in the dictionary or the tool errors; create it first with the screenplay or character tools—create before use.
- **A set empty plate is not a storyboard empty shot**: Set reference images provide only an unpeopled space; `description` must restore the principal characters per the plot, stating their positions, actions, and blocking; never omit story characters just because the reference image is empty.
- **Background extras per the plot**: Decide whether background characters are needed, and their density, from the set's nature, the time, and the story mood—for example, a daytime street can have many passersby, while a late-night street has sparse pedestrians or none. When the environment is visible, state the approximate count, positions, and actions of background people; shots framed as 特写 (close-up) where the background is not visible, or shots explicitly empty of people, do not force extras in.
- Background passersby belong to picture description only: do not create them as formal characters, do not add @, do not write them into the character dictionary; background figures must not steal the narrative focus or add new plot events.
- Follow the character dictionary for appearance. Put visible details such as POV, OTS framing, and focus shifts in `description`.

## Writing Transitions

Transitions have no standalone field; they are expressed entirely through `description`. For creative transition types, see the theory reference in `storyboard-craft`.

- **Hard cut is the default; do not annotate it**: The vast majority of shot joins are hard cuts; `description` needs no transition wording.
- **Inter-scene visual transitions** (fade, dissolve, wipe, freeze frame): Write at the joint in the next scene's first shot or the previous scene's last shot `description`, as executable, concrete content, e.g. "image fades to black into the transition" or "dissolve from the previous scene"—not just a transition noun.
- **Match cut**: The two shots' `description`s must echo each other—the outgoing shot's closing composition/action and the incoming shot's opening form a shape, action, or color match; each shot writes half, and the design is only visible when the two are read together.
- **Axial cut**: Jumping framings directly along the same axis is legal and powerful; write both shots' framings and images normally—the framing span itself is the design point.
- **Whip pan transition**: movement = 摇 (pan); `description` states the whip direction and the new space whipped into.
- **Screenplay transitions.** When a `transition` block already names the cut, add only the visual details needed to execute it.
- **Restraint.** Use at most one memorable departure from hard cuts per scene.

**Color match example**

- Shot A (last shot of this scene, 特写 (close-up), 固定 (static), 85mm): `@林晚` folds the red scarf away and clenches it in her fist; the camera settles on her tightened fist, the red mass centered in the frame.
- Shot B (first shot of the next scene, 特写 (close-up), 固定 (static), 85mm): Red surgical lamps centered in the frame. `@陆沉`'s profile enters the red light from the edge of the frame.

## Writing and Adjusting

- Before writing, call `get_shots_by_scene` to check the scene's existing shots. In automatic storyboarding, preserve the content and relative order of substantive shots present at the start of the turn and create only missing shots. Report the result if the existing board already covers the scene.
- To change the content or settings of an existing scene shot (`shot_`) at the user's request, call `update_storyboard_shot` with only the changed fields. To change the order, call `move_storyboard_shot`. Use `create_storyboard_shots` to append up to 12 shots per call in planned order. For longer lists, confirm each batch's result before appending the next batch of remaining shots. If a receipt is unclear, check existing shots again before retrying.
- **Insert between existing shots.** Create a separate shot with `create_storyboard_shots`. Never make room by rewriting, shifting text across, or deleting existing cards: each card's text is tied to its generated image, so changed text produces a text-image mismatch. Then move the new card before or after the target shot in the same scene with `move_storyboard_shot`, and read the scene shots again to verify. `moved: false` means it is already in that position. Existing shot IDs, relative order, text, and image associations must stay unchanged.
- Empty placeholders (shots without substantive content) can be cleared with `delete_storyboard_shot`.
- **Whole-scene cleanup goes batch**: Only when the user explicitly requests a full breakdown, clear the scene in one call with `delete_storyboard_shots`, then batch-write the new storyboard; do not loop `delete_storyboard_shot`.
- Report counts from the tool responses (the number of shotIds, the deleted count); do not do mental arithmetic.

## Shot-Level Storyboard Images

- Before using `generate_storyboard_image`, call `get_shots_by_scene` to get the shot's @character references (mentions) and the scene's bound set, and pass `characterIds`/`setId` along.
- Call `generate_storyboard_image` separately for every card. Make `prompt` describe one complete, full-frame image of the current moment. Keep people, props, space, and light consistent, and explicitly exclude split frames, grids, collages, and multiple moments of the same person. If a multi-panel image is returned, mark it for correction and obtain the single frame before using it as a video keyframe.
- Bind a single 3D still from the shot's camera with `update_storyboard_shot` and `stageReferenceAssetId`. Pass `null` to clear the binding. `get_shots_by_scene` returns the 3D still separately from the rendered `assetId`; use `read_asset_image` to inspect either. Image generation includes the bound still automatically.
- When a 3D still establishes this shot, follow it for camera, perspective, crop, blocking, poses, scale, set layout and occlusion. Use the image prompt for stand-in identities, visible acting details, costume, props, materials and lighting. Place new subjects relative to landmarks in the frame. Describe changes to composition or blocking only when requested. Keep spatial information needed for editing, continuity and video in the shot fields and `description`. Use multi-view and overhead images for spatial context.
- When the user specifies a chat image, pass its attachment ID in `attachmentReferences`. Use `list_session_attachments` to find earlier uploads.
- For continuity of composition, appearance, or lighting, select the preceding shot's `assetId` or choose an image from `list_assets` and pass it in `assetReferences`. For a just-generated shot, get its output asset ID from a successful `get_job_status`. Give each selected reference a `purpose`. Selected images take priority, and the remaining slots use automatic set and cast references.
- Write the characters' full names in the prompt because mentions are zero-width references. The generated image is applied to its target card on completion.
- In Sketch mode, preserve composition, pose and placement, proportion, eyelines and depth from the still or shot description. Use simplified contours and keep faces to direction and eyeline.
- Scene-level final storyboard images and storyboard videos are outside the Agent tool scope: direct the user to generate them per scene in the Production view; do not initiate them yourself.

## Seating and Multi-Camera Continuity

- **Choose the reference frame first.** Use a wide shot to establish landmarks, seat order, and each person's position relative to the furniture. Carry the layout and character references across shots. For shots without a corresponding 3D still, use the camera angle to work out screen sides and depth, then put its direction, landmarks and visible seat order in the prompt.
- **Write people by visible range.** State who shows a face, who is only a shoulder, back, or partial view, and who is offscreen. Do not bring offscreen characters into frame or give a full face to someone who should show only a shoulder and back. Fix background extras by zone with a stable count, clothing color blocks, and posture.
- **Validate the wide shot and reverse angle before batch generation.** Generate the anchor wide shot, then one reverse angle, and confirm seat order and facing before generating the rest. Check each image in this order: seat order, head count, facing, then expression and light. When something is off, correct the camera and blocking in the prompt first, not just the face.

## Movement Mapping and Sketch Notation

For **screenplay scene shots**, put the main move in `movement` (固定, 推, 拉, 摇, 移, 跟, 手持) and write all five elements in `description`. A turn from a stationary position uses 摇. Lateral, arcing, and vertical moves use 移, with the specific direction in the description. Describe the start and end targets of a focus pull in `description` and set `movement` from the camera's physical movement.

## Camera Notation in Sketch Mode

Draw one key frame as a rough black-and-white hand-drawn blocking sketch. Use loose contours for people and setting while keeping pose, placement, proportion, and eyelines accurate. Place any red camera arrows near the frame edges or in negative space, clear of faces, hands, and key props. Reserve red for those arrows. Arrowheads point from the opening toward the closing framing and indicate a camera turn, camera travel, or an explicit optical zoom. Leave static shots, subject-only motion, and standalone focus pulls on a locked camera arrow-free. Read the direction from the shot description and movement field. Leave out any direction that the shot does not specify. Keep one panel with no labels, shot numbers, red borders, or decorative marks.

| Camera move | Red arrow notation |
| --- | --- |
| Pan / whip pan | Use a shallow leftward or rightward curve near the top or bottom edge. Record the whip speed in the shot text. |
| Tilt | Use a shallow upward or downward curve near a side edge. |
| Dolly in / out | Draw a single perspective arrow in open foreground space. An inward move points into depth. An outward move points toward the near edge. |
| Truck / tracking | Use a straight arrow near the frame edge along the camera's path. For a lead or follow move along the depth axis, show the actual path in perspective. |
| Pedestal / crane | Use a vertical straight arrow at the side for a pure rise or drop. Follow the actual path if a crane also travels forward or arcs. |
| Arc / orbit | Draw an arc around the subject in open space, pointing in the camera's direction of travel. |
| Roll | Draw a clockwise or counterclockwise arc near the edge to show the frame's rotation. A held Dutch angle has no arrow. |
| Optical zoom in / out | Use four corner arrows pointing inward for zoom in or outward for zoom out. |
| Handheld | Mark any specified camera travel using its actual path. Keep shake without directional travel in the shot text. |

For a compound move, mark the primary move first. If one bent arrow can clearly show two successive moves, draw the segments in time order. Keep the full cue, pace, and closing frame in the shot text.

Example. “Locked camera, a character walks down the corridor from left to right” gets pencil line art only. “The camera trucks right to reveal the envelope behind the door” gets a single straight red arrow along the lower edge pointing right.

The shapes draw on conventions for directional, perspective, and zoom arrows. Red is the project's Sketch-mode convention. [Skills Canada storyboard symbols](https://www.skillscompetencescanada.com/wp-content/uploads/2022/10/SCNC23_87-88S_Competitors-Handbook_EN.pdf) · [Goldman et al., Schematic Storyboarding](https://grail.cs.washington.edu/wp-content/uploads/2015/08/goldman-2006-ss.pdf#page=3) · [StudioBinder storyboard arrows](https://www.studiobinder.com/blog/storyboard-arrows-meaning/)
