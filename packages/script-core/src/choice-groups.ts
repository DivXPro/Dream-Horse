import { INTERACTIVE_BLOCK_TYPES } from './schema.js'
import type { BlockId, InteractiveBlockType } from './schema.js'

type ChoiceBoundary = 'choiceGroup' | 'choiceOption' | 'choiceJoin'

export function isInteractiveBlock(type: string): type is InteractiveBlockType {
  return (INTERACTIVE_BLOCK_TYPES as readonly string[]).includes(type)
}

export function isChoiceBoundary(type: string): type is ChoiceBoundary {
  return type === 'choiceGroup' || type === 'choiceOption' || type === 'choiceJoin'
}

type Block = {
  type: string
  blockId: BlockId | null
  groupId?: BlockId | null
  parentOptionId?: BlockId | null | undefined
}

export type ChoiceOptionRange = {
  blockId: BlockId
  groupId: BlockId
  start: number
  end: number
}

export type ChoiceGroupRange = {
  blockId: BlockId
  parentOptionId: BlockId | null
  start: number
  join: number
  options: ChoiceOptionRange[]
}

type OpenGroup = {
  blockId: BlockId
  parentOptionId: BlockId | null
  start: number
  options: ChoiceOptionRange[]
}

export function indexChoiceGroups(
  blocks: readonly Block[],
  { allowEmptyGroups = false }: { allowEmptyGroups?: boolean } = {},
) {
  const groups = new Map<BlockId, ChoiceGroupRange>()
  const options = new Map<BlockId, ChoiceOptionRange>()
  const invalid = new Set<number>()
  const stack: OpenGroup[] = []
  const seen = new Set<BlockId>()
  const depth = blocks.map((block, index) => {
    const { blockId, type, groupId } = block
    if (isInteractiveBlock(type) && (!blockId || seen.has(blockId))) invalid.add(index)
    if (blockId) seen.add(blockId)
    if (type === 'sceneHeading') {
      for (const group of stack) invalid.add(group.start)
      stack.length = 0
      return 0
    }

    const current = stack.at(-1)
    const level = stack.length * 2
    if (isChoiceBoundary(type) && type !== 'choiceGroup') {
      if (!current || groupId !== current.blockId || !blockId) {
        invalid.add(index)
        return level
      }
      const option = current.options.at(-1)
      if (option) option.end = index
      if (type === 'choiceOption') {
        current.options.push({ blockId, groupId, start: index, end: index + 1 })
        return level - 1
      }
      stack.pop()
      if (current.options.length === 0 && (!allowEmptyGroups || index !== current.start + 1)) {
        invalid.add(current.start)
      }
      groups.set(current.blockId, { ...current, join: index })
      for (const range of current.options) options.set(range.blockId, range)
      return level - 2
    }

    if (current?.options.length === 0) invalid.add(current.start)
    if (type === 'choiceGroup' && blockId) {
      const parentOptionId = current?.options.at(-1)?.blockId ?? null
      if (block.parentOptionId != null && block.parentOptionId !== parentOptionId) invalid.add(index)
      stack.push({ blockId, parentOptionId, start: index, options: [] })
    }
    return level
  })
  for (const group of stack) invalid.add(group.start)
  return { groups, options, depth, invalid }
}
