---
name: storyboarding
description: Use when 用户要求自动分镜、设计或修改剧作场次镜头、场间转场、评审镜头语言，或准备镜头级分镜图。 / Use when the user asks for automatic storyboarding, shot design or revision for screenplay scenes, scene transitions, shot-language review, or shot-level storyboard images.
metadata:
  version: "1.4.0"
---

# Automatic Storyboarding

## Overview

Turn screenplay scenes into shootable, continuous, story-serving shots. Understand the screenplay and the directorial intent first, then write within the system's constraints; never fabricate screenplay content, and never mix in the production roll shot lists. Intelligent storyboarding for production rolls references both the screenplay text and the scene's existing screenplay storyboard, with the existing storyboard taking priority as the breakdown baseline.

## Workflow

1. Before designing, revising, or reviewing shots, read [Storyboard Theory and Creative Principles](references/theory.en.md).
2. Automatic storyboarding must start with `read_script`; when splitting into production rolls, also call `get_shots_by_scene` to read the scene's existing screenplay storyboard as the baseline (existing shots take priority for order and setting mapping; fill gaps from the screenplay). Then determine emotion, perspective, and pacing in turn, and divide narrative beats by objective changes, power reversals, or emotional turns.
3. Map beats to shots: determine framing, angle, movement, lens, image, and duration; check the axis, eyelines, camera-angle separation, and character positions; at scene joints, choose the transition method per theory (hard cut by default; at most one memorable transition per scene). Dialogue ownership comes first: keep one character's dialogue intact within a single roll whenever possible, never cutting a line at a roll boundary; when a single line exceeds the duration constraint, split it into two segments within the same roll (at a tonal turn or action beat), never across rolls.
4. Before querying, creating, revising, or deleting shots, or generating shot images, you must read [Storyboard System Operations Guide](references/system-operation.en.md); its field mappings and tool constraints are authoritative.
5. After writing, verify results against the tool responses; preserve the user's existing substantive shots unless the user explicitly asks for a full-scene re-breakdown.

## Quick Reference

| Task | Must read |
| --- | --- |
| Discussing shot language, reviewing or designing storyboards | `references/theory.en.md` |
| Designing scene transitions or shot join methods | Transition chapter of `references/theory.en.md` + "Writing Transitions" in `references/system-operation.en.md` |
| Automatically splitting shots for a whole scene or part of one | Both references |
| Modifying, deleting, or querying shots | `references/system-operation.en.md`; consult theory for creative judgment as well |
| Generating shot-level storyboard images | Both references |

## Common Mistakes

- Executing writes after reading only theory: you must read the system operations guide first.
- Treating theory abbreviations as the system vocabulary: map per the operations guide.
- Writing shots and only then reading the screenplay: the order is reversed; read the screenplay first.
- Re-splitting production intelligent storyboarding purely from text, ignoring the existing screenplay storyboard: call `get_shots_by_scene` first and map against existing shots as the baseline.
- Cutting a character's dialogue at a roll boundary: either keep the whole line in this roll, or leave it entirely to the next roll; an overlong line splits into two segments within the same roll.
- Exceeding the system's shot-count constraint to achieve theoretical coverage: merge information points; do not break the operations guide's limits.
- Stacking transition effects on every shot: the hard cut is the default, with at most one memorable transition per scene, and every transition term must land as a concrete, shootable/editable image.
- Repeating in a shot's `description` a transition already expressed by a screenplay `transition` block: storyboards only add sound bridges, matches, and sound design.
