---
name: production-shot-craft
description: Use when designing shots with dialogue, sound or performance, or estimating how much screen time an action or spoken line needs.
metadata:
  version: "1.1.0"
---

# Sound, Picture, and Performance

Dialogue and its delivery matter as much as action and expression. Decide what the audience needs to see or hear before choosing the picture cut.

- [Writing performances](references/acting-performance.md)
- [Estimating shot duration](references/shot-timing.md)

## Inherit the Camera Plan from Screenplay Panels

When generating production shots from the screenplay storyboard, never inherit the image while dropping the camera plan. Every production shot shot description must state the applicable framing, camera position and angle, lens, and camera movement. State “locked camera” explicitly for a static shot.

- Treat the screenplay panel's main move as a main-move label and expand it with its shot description into an executable opening frame, path, pace, and closing frame. Put specific rack-focus, zoom, vertical, arc, or lateral directions in the production prompt.
- When one screenplay panel becomes several production shots, assign a camera setup and movement that fit each new shot's picture task; do not copy one move mechanically across all of them.
- When several screenplay panels become one production shot, merge only if their camera moves can continue naturally. Otherwise keep a cut, or specify the trigger and completion of the in-shot repositioning, zoom, or focus change.
- Give reactions and inserts a complete camera setup too. If the source has no camera configuration or it conflicts with the story and composition, complete or adjust it from the scene's space and narrative needs, then state the final camera plan explicitly. Never omit it silently.


## Carry the Scene's Seating and Visible Range

Keep the seating, landmarks, and facing established by the screenplay panels' reference wide shot. Use the screenplay and available set references to fill any gaps in the layout. Each shot description gives the camera direction, visible landmarks, seat order from near to far, each person's visibility, and the current action. Derive reverse angles, split shots, and reaction shots from the same physical layout and carry forward any scripted changes in position. Before batch generation, review the reference wide shot and a reverse angle.

## Match the End and Start of Adjacent Rolls

- Establish the edit first. For continuous action, take the closing state from the previous roll: positions, facing and eyelines, how far the action has progressed, which hand or location holds a key prop, wardrobe, light, and continuing sound. Derive screen direction for a reverse from the same physical layout. For a time jump or intentional cut, establish the new opening with a time, action, or audiovisual cue supported by the screenplay.
- Make the next opening shot usable in an independent generation. Write the starting state as visible facts from its camera position, for example, “At the opening, @Lin holds the torn envelope in his right hand. Its spot on the table is empty.” Then describe what happens in this shot. Carry forward background details that affect this shot and describe offscreen information through sounds the audience can hear.
- When the next roll’s opening is already set, compare it with this roll’s closing state. Resolve mismatches within the requested scope. When a sketch or the shot descriptions leave a detail uncertain, check the facts that can be established and flag what needs verification.

## Describe Motion When a Storyboard Image Exists

When a shot already has a storyboard image, sketch, or visual reference, use the reference for the composition, space, costume, light, and appearance it establishes. Focus the shot description on how the frame changes over time, the exact dialogue heard, and its delivery.

- Organize the description as state → trigger → action or expression change → resting point. Add static detail only to lock continuity, explain occlusion, or record a change made in this beat.
- Give important characters a detailed action chain: object, direction, size, speed, and follow-through. Describe expression through observable parts and their progression, such as eyeline, eyelids, brows, jaw, mouth corners, breath, and tension in the hands. Avoid conclusion words such as “angry” or “sad.”
- Time dialogue against picture beats. State when the line enters and how key delivery changes line up with the speaker's actions or expressions or the listener's reaction. Specify delivery for offscreen lines too. When dialogue crosses a cut, include the portion heard in each shot.
- Give secondary characters and extras only the one or two actions that move the shot; reserve detail for important characters.
- Choose one or two main channels per shot. Wide shots favor distance, facing, and blocking; medium shots favor hands, props, and weight; close-ups favor eyelines and small expression changes. Avoid stacking a long walk, a large turn, precise prop handling, and a full line in one shot.
- For a single storyboard frame, choose the most readable instant. For video or motion prompts, write the full change and leave time for its onset and settle.
- Keep the camera setup explicit, but compress it to framing, position, lens, and movement; do not repeat art details already visible in the reference.


## Acting in Production Storyboard Prompts

For performance-led shots, read [Writing Performances for Production Storyboards](references/acting-performance.md). Describe whom the character wants to affect, what they do, what triggers it, and how the other person reacts. Keep the original wording and speaker, and mark pauses, delivery, and action timing when relevant. Anchor each shot in a readable pose or reaction and choose details the framing can show. For an image-only prompt, choose one visible moment.

Adapted from the acting principles and performance grammar in `ai-acting-director` (CC BY 4.0).
