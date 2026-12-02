import { indexChoiceGroups, isInteractiveBlock } from './choice-groups.js'
import type { BlockId, EpisodeId, SceneId, ScriptNode } from './schema.js'

export type ScriptBlockLocation = { episodeId: EpisodeId; blockId: BlockId }
export type ScreenplaySelection = { groupId: BlockId; choiceId: BlockId; visit: number }

export type ScreenplayIssue = {
  code:
    | 'invalidChoiceStructure'
    | 'duplicateBlockId'
    | 'duplicateSceneId'
    | 'missingJumpTarget'
    | 'noAvailableChoice'
    | 'automaticLoop'
    | 'automaticStepLimit'
    | 'changedChoiceGroup'
    | 'missingChoice'
    | 'unavailableChoice'
    | 'earlyEnd'
  source?: ScriptBlockLocation
}

export type ScreenplayLine =
  | { kind: 'text'; source: ScriptBlockLocation; block: ScriptNode }
  | { kind: 'group' | 'end'; source: ScriptBlockLocation; text: string }
  | { kind: 'choice'; source: ScriptBlockLocation; text: string; automatic: boolean }

export type ScreenplayChoice = { source: ScriptBlockLocation; text: string }

type ChoiceStop = { kind: 'choice'; source: ScriptBlockLocation; visit: number; choices: readonly ScreenplayChoice[] }
type ScreenplayStop =
  | (ChoiceStop & { issue?: ScreenplayIssue })
  | { kind: 'end'; issue?: ScreenplayIssue }
  | { kind: 'error'; issue: ScreenplayIssue }

export type ScreenplayPlayback = {
  lines: readonly ScreenplayLine[]
  consumed: number
  stop: ScreenplayStop
}

type Option = {
  block: Extract<ScriptNode, { type: 'choiceOption' }>
  source: ScriptBlockLocation
  start: number
}

type Instruction = {
  block: ScriptNode
  source: ScriptBlockLocation
  options?: readonly Option[]
  target?: number
}

export type ScreenplayProgram = readonly Readonly<Instruction>[]

export type ScreenplayCompilation =
  | { ok: true; program: ScreenplayProgram; issues: readonly ScreenplayIssue[] }
  | { ok: false; issues: readonly ScreenplayIssue[] }

export function compileScreenplay(
  episodes: readonly { episodeId: EpisodeId; blocks: readonly ScriptNode[] }[],
): ScreenplayCompilation {
  const program: Instruction[] = []
  const issues: ScreenplayIssue[] = []
  const sceneStarts = new Map<SceneId, number | null>()
  const blockStarts = new Map<BlockId, number | null>()

  for (const { episodeId, blocks } of episodes) {
    const offset = program.length
    const { groups, invalid } = indexChoiceGroups(blocks)
    blocks.forEach((block, index) => {
      const source = { episodeId, blockId: block.blockId }
      const position = offset + index
      if (invalid.has(index)) issues.push({ code: 'invalidChoiceStructure', source })
      if (block.blockId) {
        if (blockStarts.has(block.blockId)) {
          blockStarts.set(block.blockId, null)
          issues.push({ code: 'duplicateBlockId', source })
        } else blockStarts.set(block.blockId, position)
      }
      if (block.type === 'sceneHeading' && block.sceneId) {
        if (sceneStarts.has(block.sceneId)) {
          sceneStarts.set(block.sceneId, null)
          issues.push({ code: 'duplicateSceneId', source })
        } else sceneStarts.set(block.sceneId, position)
      }

      const instruction: Instruction = { block, source }
      if (block.type === 'choiceGroup') {
        instruction.options = groups.get(block.blockId)?.options.map(({ blockId, start }) => ({
          block: blocks[start] as Option['block'],
          source: { episodeId, blockId },
          start: offset + start + 1,
        })) ?? []
      } else if (block.type === 'choiceOption') {
        const join = groups.get(block.groupId)?.join
        if (join !== undefined) instruction.target = offset + join
      }
      program.push(instruction)
    })
  }

  if (
    issues.some(({ code }) => code === 'invalidChoiceStructure') ||
    program.some(({ block }) => isInteractiveBlock(block.type) && blockStarts.get(block.blockId) === null)
  ) return { ok: false, issues }
  for (const instruction of program) {
    if (instruction.block.type !== 'jump') continue
    const target = instruction.block.target
    const position = target?.kind === 'scene'
      ? sceneStarts.get(target.id)
      : target && blockStarts.get(target.id)
    if (position == null || program[position]?.block.type === 'choiceOption') {
      issues.push({ code: 'missingJumpTarget', source: instruction.source })
    } else {
      instruction.target = position
    }
  }
  return { ok: true, program, issues }
}

function hasPlayableText(block: ScriptNode): boolean {
  if (block.type === 'note') return false
  if (block.text.trim()) return true
  if ('mentions' in block && block.mentions?.length) return true
  if (block.type === 'sceneHeading') return Boolean(block.setId || block.timeOfDay || block.omitted)
  if (block.type === 'transition') return Boolean(block.kind)
  return block.type === 'characterCue' && Boolean(block.characterId)
}

export function playScreenplay(
  program: ScreenplayProgram,
  selections: readonly ScreenplaySelection[] = [],
): ScreenplayPlayback {
  const lines: ScreenplayLine[] = []
  const usedOnceOptions = new Set<BlockId>()
  const flags = new Set<string>()
  const groupVisits = new Map<BlockId, number>()
  const automaticJumpStates = new Set<string>()
  const stepLimit = Math.max(10_000, program.length * 4)
  let consumed = 0
  let steps = 0
  let pointer = 0
  let lastJump: ScriptBlockLocation | undefined
  let checkpoint: { stop: ChoiceStop; length: number; consumed: number } | undefined

  const result = (stop: ScreenplayStop): ScreenplayPlayback => ({ stop, lines, consumed })

  const finish = (source?: ScriptBlockLocation) =>
    result(consumed < selections.length
      ? { kind: 'end', issue: { code: 'earlyEnd', ...(source ? { source } : {}) } }
      : { kind: 'end' })

  function isAvailable({ block }: Option): boolean {
    return !usedOnceOptions.has(block.blockId) &&
      Object.entries(block.conditions).every(([flag, required]) => flags.has(flag) === required)
  }

  function takeOption({ block, source, start }: Option): void {
    if (block.once) usedOnceOptions.add(block.blockId)
    for (const [flag, enabled] of Object.entries(block.effects)) {
      if (enabled) flags.add(flag)
      else flags.delete(flag)
    }
    lines.push({ kind: 'choice', source, text: block.text, automatic: block.fallback })
    pointer = start
  }

  while (pointer < program.length) {
    const instruction = program[pointer]!
    const { block, source, options, target } = instruction
    steps += 1
    if (steps > stepLimit) {
      return result({ kind: 'error', issue: { code: 'automaticStepLimit', source: lastJump ?? source } })
    }
    pointer += 1

    switch (block.type) {
      case 'choiceGroup': {
        const visit = (groupVisits.get(block.blockId) ?? 0) + 1
        groupVisits.set(block.blockId, visit)
        lines.push({ kind: 'group', source, text: block.text })
        const available = (options ?? []).filter(isAvailable)
        const manual = available.filter((option) => !option.block.fallback)
        const fallback = available.find((option) => option.block.fallback)
        const stop: ChoiceStop = {
          kind: 'choice',
          source,
          visit,
          choices: manual.map(({ block: option, source: origin }) => ({ text: option.text, source: origin })),
        }
        const saved = selections[consumed]
        if (saved?.groupId === block.blockId && saved.visit === visit) {
          const chosen = manual.find((option) => option.block.blockId === saved.choiceId)
          if (!chosen) {
            const previous = options?.find((option) => option.block.blockId === saved.choiceId)
            const issue: ScreenplayIssue = previous
              ? { code: 'unavailableChoice', source: previous.source }
              : { code: 'missingChoice', source }
            return result({ ...stop, issue })
          }
          checkpoint = { stop, length: lines.length, consumed }
          consumed += 1
          steps = 0
          lastJump = undefined
          automaticJumpStates.clear()
          takeOption(chosen)
          break
        }
        if (manual.length > 0) {
          return result(saved ? { ...stop, issue: { code: 'changedChoiceGroup', source } } : stop)
        }
        if (!fallback) return result({ ...stop, issue: { code: 'noAvailableChoice', source } })
        takeOption(fallback)
        break
      }
      case 'choiceOption':
        pointer = target!
        break
      case 'choiceJoin':
        break
      case 'jump': {
        if (target !== undefined) {
          if (target < pointer) {
            const state = JSON.stringify([target, usedOnceOptions.size, [...flags].sort()])
            if (automaticJumpStates.has(state)) {
              return result({ kind: 'error', issue: { code: 'automaticLoop', source } })
            }
            automaticJumpStates.add(state)
          }
          lastJump = source
          pointer = target
          break
        }
        const issue: ScreenplayIssue = { code: 'missingJumpTarget', source }
        if (!checkpoint) return result({ kind: 'error', issue })
        lines.length = checkpoint.length
        consumed = checkpoint.consumed
        return result({ ...checkpoint.stop, issue })
      }
      case 'interactiveEnd':
        lines.push({ kind: 'end', source, text: block.text })
        return finish(source)
      default:
        if (hasPlayableText(block)) lines.push({ kind: 'text', source, block })
    }
  }
  return finish(lines.at(-1)?.source)
}
