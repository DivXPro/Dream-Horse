---
name: storyboarding
description: Use when 用户要求自动分镜、设计或修改剧作场次镜头、管理制片胶片分镜、撰写或润色制片分镜提示词、设计分镜光影、动态运镜或场间转场、估算分镜时长、评审镜头语言，或准备镜头级分镜图。 / Use for automatic storyboarding, screenplay shot design or revision, production roll shot management, production storyboard prompt writing or refinement, lighting design for shots, camera movement design, transitions, shot duration estimates, shot review, or shot-level storyboard images.
metadata:
  version: "1.14.0"
---

# Automatic Storyboarding

## Overview

Turn screenplay scenes into shootable, continuous, story-serving shots. Understand the screenplay and the directorial intent first, then write within the system's constraints; never fabricate screenplay content, and never mix in the production roll shot lists. Intelligent storyboarding for production rolls references both the screenplay text and the scene's existing screenplay storyboard, with the existing storyboard taking priority as the breakdown baseline.

## Workflow

1. Before designing, revising, or reviewing shots, read [Storyboard Theory and Creative Principles](references/theory.en.md). For moving shots, read [Writing Camera Movement](references/camera-movement.en.md) and describe the opening frame, cue, path, pace, and closing frame in shootable terms.
2. Start automatic storyboarding with `read_script`. For production, also read the scene’s existing screenplay storyboard as the baseline with `get_shots_by_scene` and inspect the target roll’s current shots and budget with `get_production_rolls_by_scene`. Then determine emotion, perspective, and pacing, and divide narrative beats by objective changes, power reversals, or emotional turns.
   When establishing scene lighting, choosing a treatment for a genre or visual style, or revising a shot's light, read [Choosing Light for a Storyboard](references/lighting.en.md). Establish the source, the distribution of light, and what must stay readable across the scene. Refine by beat, framing, and style, and write the visible effect into the shot's `description`.
3. For automatic scene storyboarding, decide what viewers see and when. Hold when performance, blocking, camera movement, or a focus shift can deliver the information within the shot. Cut when it serves the story. Edit points determine the shot count, with no default count or per-scene cap. Alternate setups and multiple panels depicting the same shot do not add to the count. Choose framing by narrative function, then set the angle, movement, lens, and image. When estimating or adjusting durations, read [Estimating Shot Duration](references/shot-timing.en.md). Place actions, dialogue, pauses, and reactions on one timeline and use the picture cut points to set durations. Check the axis, eyelines, camera-angle separation, and character positions. Before writing, check the source position, blocking, facing, and lit side across each cut and correct any conflicts. Choose scene transitions per theory (hard cut by default, with at most one memorable transition per scene). For production rolls, budget for the whole line in one roll before choosing cuts within that roll.
4. Before querying, creating, revising, or deleting shots, or generating shot images, you must read [Storyboard System Operations Guide](references/system-operation.en.md); its field mappings and tool constraints are authoritative.
5. Use the guidance below when writing a production shot's `description` for a performance or delivering its prompt as text. When the performance is central to the shot, first read [Writing Performances for Production Storyboards](references/acting-performance.en.md), especially for subtext, line delivery, reactions, silent acting, and action carried across a cut.
6. Before writing scene shots, call `get_shots_by_scene`. Automatic scene storyboarding preserves the content and order of substantive shots present at the start of the turn. Append only missing shots. When the existing board already covers the scene, report the result without writing. Edit existing shots or replace the scene board only when the user explicitly requests an edit or a full breakdown. Verify writes against tool receipts.

## Acting in production storyboard prompts

- **Start with what the character wants to accomplish.** Use the screenplay, existing storyboard, and character notes to infer whom the character wants to affect, what's in their way, and what they try. Express subtext through behavior, preferably using an object or action already in the scene. If the motive is ambiguous, choose a restrained action consistent with the scene and preserve the ambiguity.
- **Name the target, trigger, and reaction.** Show who acts on whom and what the character sees or hears before their behavior changes. Keep actions in their assigned shots. Give listeners a beat too. An eyeline shift, an interrupted task, or silence can carry the reaction. Keep the original line and speaker and mark offscreen dialogue. Add a pause, change in volume, or change in pace only where it serves the performance.
- **Choose details the framing can show.** Aim for one main action or reaction and up to one or two supporting cues that fit the time. Use close-ups for eyelines, pauses, or small changes, medium shots for hands and props, and wide shots for positions and movement. Let the character and style determine the scale and speed of the action. Avoid stacking stock expressions.
- **Anchor the shot in one readable moment.** State a pose, eyeline, and relationship to relevant objects that a single frame can show. In shared shot text, add a short sequence only where it matters to the story. For image-only prompts, describe the selected moment. Check positions, eyelines, prop handling, and action progress across adjacent shots. Include those details in the visual description where the framing shows them.

Write the shootable description directly in the screenplay's language and use registered `@RealName` tags. For example, “Medium shot. At the sound of footsteps outside, @Lin stops wiping the table, fingertips still on the cloth, and looks toward the door.”

Adapted from the acting principles and performance grammar in `ai-acting-director` (CC BY 4.0).

## Quick Reference

| Task | Must read |
| --- | --- |
| Discussing shot language, reviewing or designing storyboards | `references/theory.en.md` |
| Designing, writing, or reviewing moving shots | `references/camera-movement.en.md` |
| Choosing scene lighting during a breakdown, revising or reviewing shot lighting | `references/lighting.en.md` |
| Designing scene transitions or shot join methods | Transition chapter of `references/theory.en.md` + "Writing Transitions" in `references/system-operation.en.md` |
| Automatically splitting shots for a whole scene or part of one | `references/theory.en.md` + `references/system-operation.en.md` + `references/shot-timing.en.md` |
| Estimating, adjusting, or reviewing shot durations | `references/shot-timing.en.md` |
| Writing or refining performance-led production storyboard prompts | `references/acting-performance.en.md` |
| Modifying, deleting, or querying shots | `references/system-operation.en.md`; consult theory for creative judgment as well |
| Generating shot-level storyboard images | `references/theory.en.md` + `references/system-operation.en.md` |

## Common Mistakes

- Executing writes after reading only theory: you must read the system operations guide first.
- Treating theory abbreviations as the system vocabulary: map per the operations guide.
- Writing shots and only then reading the screenplay: the order is reversed; read the screenplay first.
- Re-splitting production intelligent storyboarding purely from text, ignoring the existing screenplay storyboard: call `get_shots_by_scene` first and map against existing shots as the baseline.
- When a line would run past a roll boundary, check the remaining time and place the whole line in a single roll with enough budget.
- Creating separate cards for individual beats, alternate setups, or storyboard panels. Each scene shot card represents a continuous picture segment in the planned edit and can carry several beats.
- Stacking transition effects on every shot: the hard cut is the default, with at most one memorable transition per scene, and every transition term must land as a concrete, shootable/editable image.
- Repeating in a shot's `description` a transition already expressed by a screenplay `transition` block: storyboards only add sound bridges, matches, and sound design.
