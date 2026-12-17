---
name: production-shot-craft
description: Use when designing shots with dialogue, sound or performance, combining several storyboard images into one uninterrupted take, or estimating how much screen time an action or spoken line needs.
metadata:
  version: "1.5.0"
---

# Sound, Picture, and Performance

Dialogue and its delivery matter as much as action and expression. Decide what the audience needs to see or hear before choosing the picture cut.

- [Writing performances](references/acting-performance.md)
- [Estimating shot duration](references/shot-timing.md)

## Turn Screenplay Rhythm into Shots

- **Story purpose.** Identify what changes in the segment, such as evidence forcing someone to move from denial to concession. Choose action and cuts that make that change readable.
- **What the audience learns.** Give the reveal a precise beat and a visible detail or audible cue. Let the audience read the evidence before cutting to the character’s reaction. A quiet hold can carry a reveal or reversal.
- **Time for dialogue and reactions.** Keep the original line and allow time to finish it, breathe, and react. Beats that occur together share time. Write the essential hold or the action that must happen before the cut into the shot description. If the budget is tight, remove incidental setup or waiting first, then flag any remaining shortfall.
- **Visible end state.** State what the audience can see at the cut, such as a character’s position, the progress of an action, or who holds a prop. Carry the relevant state into the opening of a shot that continues the same action.

For example, “Focus lands on the cancellation stamp on the back of the badge. She says, ‘They only cancelled it yesterday.’ Hold for one second after the line as the other person slowly withdraws their hand. At the cut the badge is still in her left palm, stamp up.”

## Inherit the Camera Plan from Screenplay Panels

When generating production shots from the screenplay storyboard, never inherit the image while dropping the camera plan. Every production shot description must state the applicable framing, camera position and angle, lens, and camera movement. State “locked camera” explicitly for a static shot.

- Treat the screenplay panel's main move as a main-move label and expand it with its shot description into an executable opening frame, path, pace, and closing frame. Put specific rack-focus, zoom, vertical, arc, or lateral directions in the production prompt.
- When one screenplay panel becomes several production shots, assign a camera setup and movement that fit each new shot's picture task; do not copy one move mechanically across all of them.
- When several screenplay panels become one uninterrupted take, connect their compositions with a feasible camera path or describe the blocking within a locked frame. Keep separate shots at intended cuts.
- Give reactions and inserts a complete camera setup too. If the source has no camera configuration or it conflicts with the story and composition, complete or adjust it from the scene's space and narrative needs, then state the final camera plan explicitly. Never omit it silently.

## One Uninterrupted Take with Multiple Storyboard References

An uninterrupted take is one recording through continuous time and space. Multiple storyboard references mark key moments within that take.

- Organize the take as opening → necessary intermediate states → closing. Choose moments that show material changes in subject position, framing, occlusion, or stage of an action. Adjacent states must connect continuously within the same take.
- Write the prompt as one continuous passage and state “same shot, no cuts.” Describe how the camera or performers reach each state in time order. For a locked camera, describe how the action progresses in frame.
- Select references at change points, not near-duplicate compositions. Keep the opening, one or two intermediate states, and the closing; do not let adjacent images cover the same action twice.
- Every reference must be one full-frame image. Grids, split screens, collages, annotated diagrams, and multiple moments overlaid in one image cannot serve as keyframes; obtain the corresponding single frame first.
- Keep identity, wardrobe, light direction, and spatial landmarks consistent across the take. Show the action that changes a state, such as a prop changing hands.
- When a model supports only first and last frames, use those to lock the opening and closing and turn intermediate nodes into action and timing anchors in the prompt. Never invent unavailable middle-frame inputs.

Example. “One uninterrupted shot. The camera pushes slowly in from a wide view of the pier. As it approaches the two people, the traveler extends the ticket. The attendant grips its corner and the traveler lets go. The camera keeps advancing and tilts down slightly, settling on a close-up of the attendant's hands holding the ticket.”

## Carry the Scene's Seating and Visible Range

Keep the seating, landmarks, and facing established by the screenplay panels' reference wide shot. Use the screenplay and available set references to fill any gaps in the layout. Each shot description gives the camera direction, visible landmarks, seat order from near to far, each person's visibility, and the current action. Derive reverse angles, split shots, and reaction shots from the same physical layout and carry forward any scripted changes in position. Before batch generation, review the reference wide shot and a reverse angle.

## Match the End and Start of Adjacent Rolls

- Establish the edit first. For continuous action, take the closing state from the previous roll: positions, facing and eyelines, how far the action has progressed, which hand or location holds a key prop, wardrobe, light, and continuing sound. Derive screen direction for a reverse from the same physical layout. For a time jump or intentional cut, establish the new opening with a time, action, or audiovisual cue supported by the screenplay.
- Make the next opening shot usable in an independent generation. Write the starting state as visible facts from its camera position, for example, “At the opening, @Lin holds the torn envelope in his right hand. Its spot on the table is empty.” Then describe what happens in this shot. Carry forward background details that affect this shot and describe offscreen information through sounds the audience can hear.
- When the next roll’s opening is already set, compare it with this roll’s closing state. Resolve mismatches within the requested scope. When a sketch or the shot descriptions leave a detail uncertain, check the facts that can be established and flag what needs verification.

## Describe Motion When a Shot Image Exists

When a shot already has a shot image, sketch, or visual reference, use the reference for the composition, space, costume, light, and appearance it establishes. Focus the shot description on how the frame changes over time, the exact dialogue heard, and its delivery.

When an opening frame and an appearance photo are confirmed to show the same physical prop, identify the particular object in the shot description. State its opening position or holder, visible condition, and the number of objects the shot requires. Show later movement or a handoff in the action. For example, “One cracked-screen phone sits on the vanity’s right side. The prop photo supplies the crack pattern on that phone. She picks up that phone with her right hand, leaving the original spot empty.” Use the story and the supplied evidence to distinguish objects that share a name or model.

- Organize the description as state → trigger → action or expression change → resting point. Add static detail only to lock continuity, explain occlusion, or record a change made in this beat.
- Give important characters a detailed action chain: object, direction, size, speed, and follow-through. Describe expression through observable parts and their progression, such as eyeline, eyelids, brows, jaw, mouth corners, breath, and tension in the hands. Avoid conclusion words such as “angry” or “sad.”
- Time dialogue against picture beats. State when the line enters and how key delivery changes line up with the speaker's actions or expressions or the listener's reaction. Specify delivery for offscreen lines too. When dialogue crosses a cut, include the portion heard in each shot.
- Give secondary characters and extras only the one or two actions that move the shot; reserve detail for important characters.
- Choose one or two main channels per shot. Wide shots favor distance, facing, and blocking; medium shots favor hands, props, and weight; close-ups favor eyelines and small expression changes. Avoid stacking a long walk, a large turn, precise prop handling, and a full line in one shot.
- For a single shot image, choose the most readable instant. For video or motion prompts, write the full change and leave time for its onset and settle.
- Keep the camera setup explicit, but compress it to framing, position, lens, and movement; do not repeat art details already visible in the reference.


## Acting in Production Shot Prompts

For performance-led shots, read [Writing Performances for Production Shots](references/acting-performance.md). Describe whom the character wants to affect, what they do, what triggers it, and how the other person reacts. Keep the original wording and speaker, and mark pauses, delivery, and action timing when relevant. Anchor each shot in a readable pose or reaction and choose details the framing can show. For an image-only prompt, choose one visible moment.

Adapted from the acting principles and performance grammar in `ai-acting-director` (CC BY 4.0).
