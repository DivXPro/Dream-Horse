---
name: post-production-sound
description: Use when planning post-production sound for a rough cut, finished cut, screenplay, or storyboard, including score, ambience, Foley, dialogue ducking, silence, or a timecoded Cue Sheet.
metadata:
  version: "1.0.0"
---

# Post-production Sound Design

Plan the interaction of dialogue, ambience, Foley, score, and silence across the cut. Identify reveals, essential reactions, transitions, and dialogue the audience must hear before placing cues. Existing clip audio informs the handoff. The cue sheet describes editorial and mixing work.

## Cue Sheet from Actual Timecode

1. Use a supplied rough-cut timeline, edit list, timed transcript, or readable edit notes. Identify the source cut/version, timeline origin, and known range. Preserve the original timecode format and frame rate when known. Keep supplied frame markers as written if the frame rate is unknown.
2. Spot against actual cuts, dialogue in/out points, visible actions, or sound events. If only an in point is known, mark the out as “check against cut” and give an observable condition for ending it. Separate confirmed timecodes from cues still to be spotted. A timed transcript confirms dialogue anchors, with other events requiring their own evidence.
3. Deliver a chronological Markdown table. Layers may overlap. Make space for dialogue with fades, music ducking, or sparse ambience. For deliberate silence, specify any bed that continues and what ends the silence. Treat gain settings as suggestions. Claims about loudness, peaks, or intelligibility require listening or measurement as appropriate.

| Cue | In | Out | Picture or dialogue anchor | Layer and purpose | Edit / mix notes |
| --- | --- | --- | --- | --- | --- |
| 01 | 00:00:05 | 00:00:09 | Confirmed dialogue range | Foreground dialogue | Bring the music down and keep a thin ambience bed |
| 02 | 00:00:12 | Check against cut | First key impact | Metal impact and tail | Sync to contact and check the decay against dialogue |

## Provisional Plan from a Screenplay or Storyboard

Label it a provisional sound plan and use scene, shot, or story-beat anchors, such as cutting the score when the empty list is revealed or returning ambience after the line finishes. Give each cue’s layer, story purpose, start/end conditions, and what to verify against the cut. For an early layout, label relative durations as estimates. Planned shot lengths, total runtime, asset filenames, and media URLs cannot establish event timecodes. If the cut itself cannot be inspected, deliver only the supported provisional cues and list the actual timing notes needed to finalize them.
