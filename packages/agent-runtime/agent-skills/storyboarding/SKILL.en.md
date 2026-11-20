---
name: storyboarding
description: Use when 用户要求自动分镜、设计或修改剧作场次镜头、管理制片胶片分镜、撰写或润色制片分镜提示词、场间转场、评审镜头语言，或准备镜头级分镜图。 / Use for automatic storyboarding, screenplay shot design or revision, production roll shot management, production storyboard prompt writing or refinement, transitions, shot review, or shot-level storyboard images.
metadata:
  version: "1.7.0"
---

# Automatic Storyboarding

## Overview

Turn screenplay scenes into shootable, continuous, story-serving shots. Understand the screenplay and the directorial intent first, then write within the system's constraints; never fabricate screenplay content, and never mix in the production roll shot lists. Intelligent storyboarding for production rolls references both the screenplay text and the scene's existing screenplay storyboard, with the existing storyboard taking priority as the breakdown baseline.

## Workflow

1. Before designing, revising, or reviewing shots, read [Storyboard Theory and Creative Principles](references/theory.en.md).
2. Start automatic storyboarding with `read_script`. For production, also read the scene’s existing screenplay storyboard as the baseline with `get_shots_by_scene` and inspect the target roll’s current shots and budget with `get_production_rolls_by_scene`. Then determine emotion, perspective, and pacing, and divide narrative beats by objective changes, power reversals, or emotional turns.
3. Map beats to shots: determine framing, angle, movement, lens, image, and duration; check the axis, eyelines, camera-angle separation, and character positions; at scene joints, choose the transition method per theory (hard cut by default; at most one memorable transition per scene). Dialogue ownership comes first: keep one character's dialogue intact within a single roll whenever possible, never cutting a line at a roll boundary; when a single line exceeds the duration constraint, split it into two segments within the same roll (at a tonal turn or action beat), never across rolls.
4. Before querying, creating, revising, or deleting shots, or generating shot images, you must read [Storyboard System Operations Guide](references/system-operation.en.md); its field mappings and tool constraints are authoritative.
5. Use the guidance below when writing a production shot's `description` for a performance or delivering its prompt as text. When the performance is central to the shot, first read [Writing Performances for Production Storyboards](references/acting-performance.en.md), especially for subtext, line delivery, reactions, silent acting, and action carried across a cut.
6. After writing, verify results against the tool responses; preserve the user's existing substantive shots unless the user explicitly asks for a full-scene re-breakdown.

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
| Designing scene transitions or shot join methods | Transition chapter of `references/theory.en.md` + "Writing Transitions" in `references/system-operation.en.md` |
| Automatically splitting shots for a whole scene or part of one | `references/theory.en.md` + `references/system-operation.en.md` |
| Writing or refining performance-led production storyboard prompts | `references/acting-performance.en.md` |
| Modifying, deleting, or querying shots | `references/system-operation.en.md`; consult theory for creative judgment as well |
| Generating shot-level storyboard images | `references/theory.en.md` + `references/system-operation.en.md` |

## Common Mistakes

- Executing writes after reading only theory: you must read the system operations guide first.
- Treating theory abbreviations as the system vocabulary: map per the operations guide.
- Writing shots and only then reading the screenplay: the order is reversed; read the screenplay first.
- Re-splitting production intelligent storyboarding purely from text, ignoring the existing screenplay storyboard: call `get_shots_by_scene` first and map against existing shots as the baseline.
- Cutting a character's dialogue at a roll boundary: either keep the whole line in this roll, or leave it entirely to the next roll; an overlong line splits into two segments within the same roll.
- Exceeding the system's shot-count constraint to achieve theoretical coverage: merge information points; do not break the operations guide's limits.
- Stacking transition effects on every shot: the hard cut is the default, with at most one memorable transition per scene, and every transition term must land as a concrete, shootable/editable image.
- Repeating in a shot's `description` a transition already expressed by a screenplay `transition` block: storyboards only add sound bridges, matches, and sound design.
