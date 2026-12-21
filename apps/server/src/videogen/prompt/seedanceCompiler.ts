import { VideoGenError } from '../errors.js'
import type { VideoGenCompiledPrompt, VideoGenRequest } from '../types.js'

export type SeedanceReferenceGroupKind = 'character' | 'set' | 'prop' | 'storyboard' | 'style' | 'other'

const REFERENCE_MAPPING_HEADER = '【参考素材映射】'

export type SeedanceReferenceGroup = {
  kind: SeedanceReferenceGroupKind
  name: string
  imageIndexes: number[]
  videoIndexes: number[]
  audioIndexes: number[]
}

type Owner = { kind: 'character' | 'set' | 'prop'; name: string }

const OWNER_PATTERNS: { kind: Owner['kind']; pattern: RegExp }[] = [
  { kind: 'character', pattern: /角色「([^」]+)」/g },
  { kind: 'character', pattern: /音色「([^」]+)」/g },
  { kind: 'set', pattern: /布景「([^」]+)」/g },
  { kind: 'set', pattern: /场地「([^」]+)」/g },
  { kind: 'prop', pattern: /道具「([^」]+)」/g },
]

function ownersOf(label: string | undefined): Owner[] {
  if (!label) return []
  const owners: Owner[] = []
  const seen = new Set<string>()
  for (const { kind, pattern } of OWNER_PATTERNS) {
    for (const match of label.matchAll(pattern)) {
      const name = match[1]?.trim()
      if (!name) continue
      const key = `${kind}:${name}`
      if (seen.has(key)) continue
      seen.add(key)
      owners.push({ kind, name })
    }
  }
  return owners
}

/**
 * Group reference materials by the entity encoded in their labels. The
 * service builds labels deterministically (`角色「…」`, `布景「…」`, …), so
 * this keeps prompt numbering in lockstep with the content array.
 */
export function groupSeedanceReferences(input: {
  imageLabels?: string[]
  imageUsages?: VideoGenRequest['referenceImageUsages']
  videoLabels?: string[]
  audioLabels?: string[]
}): SeedanceReferenceGroup[] {
  const groups = new Map<string, SeedanceReferenceGroup>()
  const firstSeen = new Map<string, number>()
  let order = 0

  const groupFor = (kind: SeedanceReferenceGroupKind, name: string) => {
    const key = `${kind}:${name}`
    let group = groups.get(key)
    if (!group) {
      group = { kind, name, imageIndexes: [], videoIndexes: [], audioIndexes: [] }
      groups.set(key, group)
      firstSeen.set(key, order)
    }
    order += 1
    return { key, group }
  }

  const add = (kind: SeedanceReferenceGroupKind, name: string, field: 'imageIndexes' | 'videoIndexes' | 'audioIndexes', index: number) => {
    const { group } = groupFor(kind, name)
    if (!group[field].includes(index)) group[field].push(index)
  }

  const addLabel = (
    label: string | undefined,
    field: 'imageIndexes' | 'videoIndexes' | 'audioIndexes',
    index: number,
  ) => {
    const owners = ownersOf(label)
    if (owners.length === 0) {
      add('other', '其他参考素材', field, index)
      return
    }
    for (const owner of owners) add(owner.kind, owner.name, field, index)
  }

  input.imageLabels?.forEach((label, index) => {
    const usage = input.imageUsages?.[index]
    if (usage?.kind) add(usage.kind, usage.purpose, 'imageIndexes', index)
    else addLabel(label, 'imageIndexes', index)
  })
  input.videoLabels?.forEach((label, index) => addLabel(label, 'videoIndexes', index))
  input.audioLabels?.forEach((label, index) => addLabel(label, 'audioIndexes', index))

  const kindRank: Record<SeedanceReferenceGroupKind, number> = {
    character: 0,
    set: 1,
    prop: 2,
    storyboard: 3,
    style: 4,
    other: 5,
  }
  return [...groups.entries()]
    .sort(([leftKey, left], [rightKey, right]) => {
      const rank = kindRank[left.kind] - kindRank[right.kind]
      if (rank !== 0) return rank
      return (firstSeen.get(leftKey) ?? 0) - (firstSeen.get(rightKey) ?? 0)
    })
    .map(([, group]) => group)
}

/** Compact 1-based index runs: [0,1,3] → "1-2、4". */
export function formatReferenceIndexes(indexes: number[]): string {
  const sorted = [...new Set(indexes)].sort((left, right) => left - right)
  if (sorted.length === 0) return ''
  const parts: string[] = []
  let start = sorted[0]!
  let previous = start
  for (let cursor = 1; cursor <= sorted.length; cursor += 1) {
    const current = sorted[cursor]
    if (current === previous + 1) {
      previous = current
      continue
    }
    parts.push(start === previous ? `${start + 1}` : `${start + 1}-${previous + 1}`)
    if (current !== undefined) {
      start = current
      previous = current
    }
  }
  return parts.join('、')
}

function groupLabel(group: SeedanceReferenceGroup): string {
  switch (group.kind) {
    case 'character':
      return `角色「${group.name}」`
    case 'set':
      return `布景「${group.name}」`
    case 'prop':
      return `道具「${group.name}」`
    case 'storyboard':
      return '分镜参考图'
    case 'style':
      return '画面风格'
    case 'other':
      return '其他参考素材'
  }
}

function mappingLine(group: SeedanceReferenceGroup): string | undefined {
  if (group.kind === 'storyboard' || group.kind === 'style') {
    return `${groupLabel(group)}：@图片${formatReferenceIndexes(group.imageIndexes)} ${group.name}`
  }
  const parts: string[] = []
  const imagePurpose =
    group.kind === 'character'
      ? '为外观'
      : group.kind === 'set'
        ? '为布景空间'
        : group.kind === 'prop'
          ? '为道具外观'
          : '为参考'
  const videoPurpose = group.kind === 'other' ? '为视频参考' : '为动作/运镜'
  const audioPurpose = group.kind === 'character' ? '为音色' : '为音频参考'
  if (group.imageIndexes.length > 0) {
    parts.push(`@图片${formatReferenceIndexes(group.imageIndexes)} ${imagePurpose}`)
  }
  if (group.videoIndexes.length > 0) {
    parts.push(`@视频${formatReferenceIndexes(group.videoIndexes)} ${videoPurpose}`)
  }
  if (group.audioIndexes.length > 0) {
    parts.push(`@音频${formatReferenceIndexes(group.audioIndexes)} ${audioPurpose}`)
  }
  return parts.length > 0 ? `${groupLabel(group)}：${parts.join('；')}。` : undefined
}

export function formatSeedanceReferenceMapping(groups: SeedanceReferenceGroup[]): string {
  const lines = [REFERENCE_MAPPING_HEADER]
  for (const group of groups) {
    const line = mappingLine(group)
    if (line) lines.push(line)
  }
  const audioOwners = new Map<number, string[]>()
  for (const group of groups) {
    for (const index of group.audioIndexes) {
      const owners = audioOwners.get(index) ?? []
      owners.push(groupLabel(group))
      audioOwners.set(index, owners)
    }
  }
  const shared = [...audioOwners.entries()]
    .filter(([, owners]) => owners.length > 1)
    .map(([index, owners]) => `@音频${index + 1} 同时用于${owners.join('、')}`)
  if (shared.length > 0) lines.push(`共用素材：${shared.join('；')}。`)
  lines.push('要求：每个角色只使用其对应的图片与音色，不得互换外观、服装或音色。')
  return lines.join('\n')
}

function validateReferenceTokens(prompt: string, counts: { images: number; videos: number; audios: number }): void {
  const kinds = [
    { token: '图片', count: counts.images },
    { token: '视频', count: counts.videos },
    { token: '音频', count: counts.audios },
  ]
  for (const { token, count } of kinds) {
    for (const match of prompt.matchAll(new RegExp(`@${token}\\s*(\\d+)`, 'g'))) {
      const index = Number(match[1])
      if (!Number.isInteger(index) || index < 1 || index > count) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `seedance prompt references @${token}${match[1]} but only ${count} ${token} reference(s) were submitted`,
        )
      }
    }
  }
}

/**
 * Deterministic Seedance 2.5 prompt compilation:
 *   user/agent narrative + immutable reference-mapping block.
 *
 * The agent may write the narrative, but numbering is derived from the actual
 * content order, never from model output.
 */
export function compileSeedancePrompt(input: {
  prompt: string
  imageLabels?: string[]
  imageUsages?: VideoGenRequest['referenceImageUsages']
  videoLabels?: string[]
  videoRoles?: ('feature' | 'edit')[]
  audioLabels?: string[]
  negativePrompt?: string
}): VideoGenCompiledPrompt {
  const imageLabels = input.imageLabels ?? []
  const videoLabels = input.videoLabels ?? []
  const audioLabels = input.audioLabels ?? []
  const groups = groupSeedanceReferences({ imageLabels, imageUsages: input.imageUsages, videoLabels, audioLabels })
  const hasReferences = imageLabels.length + videoLabels.length + audioLabels.length > 0

  let prompt = input.prompt.trim()
  if (prompt.length === 0) {
    throw new VideoGenError('INVALID_REQUEST', 'seedance prompt must not be empty')
  }
  if (hasReferences) {
    const usageLines = imageLabels.flatMap((_, index) => {
      const usage = input.imageUsages?.[index]
      if (!usage || usage.kind || (usage.purpose === '外观参考' && usage.scope === '全片')) return []
      return [`@图片${index + 1}：用途 ${usage.purpose}；作用范围 ${usage.scope}。`]
    })
    if (prompt.includes(REFERENCE_MAPPING_HEADER)) {
      const storyboardLines = groups
        .filter((group) => group.kind === 'storyboard')
        .map(mappingLine)
      const missingLines = [...storyboardLines, ...usageLines]
        .filter((line) => line !== undefined && !prompt.includes(line))
      if (missingLines.length > 0) {
        prompt = prompt.replace(REFERENCE_MAPPING_HEADER, () => [REFERENCE_MAPPING_HEADER, ...missingLines].join('\n'))
      }
    } else {
      const mapping = [formatSeedanceReferenceMapping(groups), ...usageLines].join('\n')
      prompt = `${prompt}\n\n${mapping}`
    }
  }
  const negative = input.negativePrompt?.trim()
  if (negative && !prompt.includes(`Avoid: ${negative}`)) prompt += `\n\nAvoid: ${negative}`

  validateReferenceTokens(prompt, {
    images: imageLabels.length,
    videos: videoLabels.length,
    audios: audioLabels.length,
  })

  return {
    prompt,
    elements: [],
    images: imageLabels.map((label, index) => ({
      index: index + 1,
      id: `image_${index + 1}`,
      label,
      purpose: input.imageUsages?.[index]?.purpose ?? '外观参考',
      scope: input.imageUsages?.[index]?.scope ?? '全片',
    })),
    videos: videoLabels.map((label, index) => ({
      index: index + 1,
      id: `video_${index + 1}`,
      label,
      role: input.videoRoles?.[index] ?? 'feature',
    })),
    voices: [],
    audios: audioLabels.map((label, index) => ({ index: index + 1, label })),
  }
}
