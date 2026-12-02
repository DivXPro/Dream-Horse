# Estimating Production Shot Duration

Decide what the audience needs to see or hear, then choose the cut point and duration. Karen Pearlman's *Cutting Rhythms* discusses how picture, sound, and performance shape editing rhythm. This guide applies those ideas to storyboarding. The durations in the examples are provisional estimates for the worked calculations. [Editing timing and pacing](https://www.oreilly.com/library/view/cutting-rhythms-2nd/9781317516422/xhtml/Ch03.xhtml) · [Emotional rhythm and performance](https://www.oreilly.com/library/view/cutting-rhythms-2nd/9781317516422/xhtml/Ch07.xhtml)

## Identify What to Time

| Element | How to estimate it |
| --- | --- |
| **Action** | Rehearse or estimate it at the intended scale, with the blocking and props in mind. Mark preparation, the action, and its result. Choose how far the action has progressed when the picture cuts in and what the audience needs to see before it cuts out. When the next shot continues the action, count only the part before the picture cut in this shot. For a moving camera, mark when it starts, arrives, and gives the audience a clear view of the final composition. |
| **Dialogue** | Use the actual phrasing and breaths of the approved track when one exists. When a read-through is possible, read the complete line in the script's language and the character's intended delivery. With text alone, estimate by phrase and intended delivery, then check with a read-through when available. Keep the original wording and mark speech, breaths, and their endpoints. |
| **Pauses** | Tie a pause to a beat, such as hearing a name or waiting for someone to look up. If the recorded read already contains it, mark it and count it once. With text alone, give it an interval and specify what starts and ends it. |
| **Reactions** | Choose the change the audience needs to read, such as a hand stopping or a prop being pushed back. Mark the word or action that triggers it and when the reaction becomes readable. A reaction that starts during dialogue can overlap it. When the listener's shot reveals the reaction, give that shot the picture time it needs. |

## Calculate Duration on One Timeline

1. Set the picture in point to `0` and mark the start and end of each action, line, pause, reaction, and camera move. Concurrent beats share time. Beats that depend on one another go in sequence. Shot duration is the difference between the picture in and out points, including any deliberate wait, pause, or hold for reading the image.
2. When dialogue or sound crosses a cut, place the continuous audio first and allocate each shot's duration by its picture cut points. When the end of a line continues into the next shot, mark offscreen dialogue and the portion heard there. The whole line occupies its actual playback time once within the roll.
3. When a read-through or footage is available, time storyboard frames and sound together in an animatic. Check that actions read, speech fits, and reactions are visible long enough. For a provisional estimate, state any consequential assumptions about slow delivery, hesitation, or blocking. The system's ranges by shot type are starting estimates. Convert the final picture duration to integer milliseconds, for example `3.6 seconds → durationMs: 3600`.

## Production Roll Budget

- Use `get_production_rolls_by_scene` to read the target roll's budget and existing shots. Subtract the existing shots' durations from the roll budget to find the time available. The creation tool reuses a roll's sole initial empty placeholder, which counts as `0` when calculating the remaining budget. Each newly created production shot accepts `1000–15000` milliseconds and must fit within the target roll's remaining budget.
- Allow space for the whole line in one roll, then choose any picture cuts at a change in delivery, an action, or a reaction. Cutting within the roll changes the picture cut points while the performance keeps its original running time. When a line would run past the roll boundary, adjust optional lead-in or tail time or reorder where appropriate. Place the intact line in a roll with enough space when the task permits it. If the intact dialogue exceeds even the maximum roll duration, preserve its wording and report the shortfall.

## Worked Examples

Times are measured from the picture in point. The two-shot example uses a shared timeline.

| Shot | Timeline and cut point | Duration to write |
| --- | --- | --- |
| **Action only.** @林晚 opens a drawer and finds it empty. | `0.0–0.4 s` to reach the handle with her right hand, `0.4–1.3 s` to open the drawer, `1.3–1.8 s` to reveal and read the empty compartment. Cut once the empty drawer is clear. | **1.8 s**, `1800` |
| **Action, dialogue, and dolly in overlap.** @周岚 sets down the keys and says, “钥匙在这儿。你自己决定。” The camera moves in on the keys. | `0.0–0.4 s` to look up, `0.4–3.1 s` speech, `0.8–2.6 s` to place the keys on the table, `1.9–3.3 s` dolly in. She lets go at the end of the line. `3.3–3.6 s` for the settled frame to show the keys and the hand drawing back. | **3.6 s**, `3600` |
| **Pause within the line, then a reaction.** @周岚 says, “我昨天来过。门是开着的。” The listener stops turning a page. | `0.0–1.1 s` first phrase, `1.1–1.7 s` pause after looking at the listener, `1.7–3.2 s` second phrase. `3.2–4.2 s` the listener stops the half-turned page with a fingertip. Cut as the listener looks up. | **4.2 s**, `4200` |
| **Cut to the listener while the voice continues.** @周岚 says, “我等到关门，他也没来。” Cut to @林晚. | The line runs from `0.4 s` to `3.6 s`. At `2.3 s`, cut to the listener and carry the rest of the line offscreen. At `3.6–4.4 s`, @林晚 closes her notebook. Shot 01 covers `0.0–2.3 s`, and shot 02 covers `2.3–4.4 s`. | **2.3 + 2.1 = 4.4 s**, write `2300` and `2100` |
| **Too little room at the end of the roll.** The complete test read, pause included, runs `4.3 s`. The roll has `4.0 s` left. | At least `0.3 s` more is needed. Place the intact line in a roll with enough time, then decide whether to cut to the listener partway through it. | At least **4.3 s** for the dialogue, plus any picture time needed before or after it. |
