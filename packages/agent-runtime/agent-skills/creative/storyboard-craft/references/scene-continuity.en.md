# Seating and Multi-Camera Continuity Within a Scene

When a scene is covered from several angles, choose one **reference frame that shows the full seating plan**. Use a composition that shows every seat and major landmark. Record facing, seat order, and each person's position relative to furniture and props. For text-only work, plan the reference frame's composition and describe its layout.

## 1. Lock Positions with Landmarks

- Use fixed landmarks to locate people and seats. When the camera changes, keep those physical relationships and work out screen sides, depth order, and occlusion from the new position.
- When the screenplay calls for a character to move, describe what prompts the movement and where the character ends up or faces. Carry that change into subsequent shots.

## 2. Fix People by Recognizability

- **Main character.** Keep the established appearance and the costume for the scene. When the character is in frame, write out their full name and use the same visible identifying features.
- **Recurring foreground guests.** Tie each person to a fixed seat, face, and costume. Reuse the same reference image when one is available.
- **Distant extras.** Keep counts, blocks of clothing color, and postures consistent by area. Preserve recognizable silhouettes.

## 3. State Camera, Seat Order, and Visible Range per Shot

Cover the following in the shot description as they apply to the framing.

1. **Camera and direction.** State where the camera is and where it looks.
2. **Landmarks and occlusion.** Place the visible landmarks and identify foreground obstructions.
3. **Seat order.** List the seats in frame from near to far or left to right as seen by this camera.
4. **Visible range.** State whose face is visible, who is shown only in part, and who stays offscreen.
5. **Action in this beat.** State who moves, how much, and in which direction. Choose one visible key moment for a single image.

## 4. Validate the Wide Shot and a Reverse Angle Before Batch Generation

1. Generate the reference wide shot first and check the landmarks, seat order, number of people, and their positions relative to the furniture.
2. Validate a reverse angle. Check the physical seating and confirm screen sides, depth order, and occlusion from that camera.
3. Once both pass, batch-generate the remaining shots.
4. Use the wide shot as a layout reference where the image workflow accepts it. Use character references for faces and costumes, and state the seat order and visibility in the prompt.
5. Review every image in order of **seat order → number of people in frame → facing and eyelines → expression and light**. Correct camera or blocking descriptions first if positions drift.
