import { parseDramaResourceRefPart } from '@dreamloom/script-core'
import type { DramaResourceRef, DramaResourceRefPart } from '@dreamloom/script-core'
import type { ProductionRoll, ProductionShot, Shot } from '@dreamloom/script-core'
import type { TFunction } from 'i18next'
import type { UIMessage } from 'ai'
import type { AppRuntime } from '../runtime.js'
import { resolveDramaResourceRef } from './resource-resolution.js'
import { toolHasFailed, toolNameOf } from './tool-presentation.js'
import type { ToolPart } from './tool-presentation.js'

/**
 * Tool-result primary-resource adapter. A successful whitelisted write tool
 * produces exactly one `data-resource-ref` result part whose `groupId` is
 * `tool-result:<toolCallId>`. The label is resolved live against the session
 * (Task 2) immediately after the operation, never guessed from server text.
 */

function inputOf(part: ToolPart): Record<string, unknown> | undefined {
  const input = part.input
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : undefined
}

function outputOf(part: ToolPart): Record<string, unknown> | undefined {
  const output = part.output
  return output && typeof output === 'object' && !Array.isArray(output)
    ? (output as Record<string, unknown>)
    : undefined
}

function requiredString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function storyboardRef(part: ToolPart): DramaResourceRef | null {
  const input = inputOf(part)
  const episodeId = requiredString(input?.episodeId)
  const sceneId = requiredString(input?.sceneId)
  if (!episodeId || !sceneId) return null
  return { v: 1, kind: 'storyboard', id: sceneId, episodeId, sceneId, snapshot: { label: '' } }
}

function sceneRef(part: ToolPart): DramaResourceRef | null {
  const input = inputOf(part)
  const output = outputOf(part)
  const episodeId = requiredString(input?.episodeId)
  const sceneId = requiredString(output?.sceneId)
  if (!episodeId || !sceneId) return null
  return { v: 1, kind: 'scene', id: sceneId, episodeId, sceneId, snapshot: { label: '' } }
}

function productionRollRef(part: ToolPart, runtime: AppRuntime): DramaResourceRef | null {
  const input = inputOf(part)
  const rollId = requiredString(input?.rollId)
  if (!rollId) return null
  const roll = runtime.session.getProductionRoll(rollId as ProductionRoll['id'])
  if (!roll) return null
  return {
    v: 1,
    kind: 'production-roll',
    id: rollId,
    episodeId: roll.episodeId,
    sceneId: roll.sceneId,
    snapshot: { label: '' },
  }
}

function updatedShotRef(part: ToolPart, runtime: AppRuntime): DramaResourceRef | null {
  const output = outputOf(part)
  const shotId = requiredString(output?.shotId)
  if (!shotId) return null
  const shot = runtime.session.getShot(shotId as Shot['id'])
  if (shot) {
    return {
      v: 1,
      kind: 'shot',
      id: shotId,
      episodeId: shot.episodeId,
      sceneId: shot.sceneId,
      snapshot: { label: '' },
    }
  }
  const productionShot = runtime.session.getProductionShot(shotId as ProductionShot['id'])
  if (!productionShot?.rollId) return null
  return {
    v: 1,
    kind: 'production-shot',
    id: shotId,
    episodeId: productionShot.episodeId,
    sceneId: productionShot.sceneId,
    rollId: productionShot.rollId,
    snapshot: { label: '' },
  }
}

function entityRef(
  part: ToolPart,
  kind: 'character' | 'set' | 'prop' | 'worldbuilding-setting',
  outputKey: string,
): DramaResourceRef | null {
  const output = outputOf(part)
  const entity = output?.[outputKey]
  const id =
    entity && typeof entity === 'object' && !Array.isArray(entity)
      ? (entity as { id?: unknown }).id
      : undefined
  const entityId = requiredString(id)
  if (!entityId) return null
  return { v: 1, kind, id: entityId, snapshot: { label: '' } }
}

type ResultRefBuilder = (part: ToolPart, runtime: AppRuntime) => DramaResourceRef | null

const derivedMessageCache = new WeakMap<UIMessage, { runtime: AppRuntime; t: TFunction; scriptRevision: number; value: UIMessage }>()

const RESULT_REF_BUILDERS: Record<string, ResultRefBuilder> = {
  create_storyboard_shots: (part) => storyboardRef(part),
  create_production_shots: productionRollRef,
  import_production_sketches: productionRollRef,
  create_scene: (part) => sceneRef(part),
  upsert_character: (part) => entityRef(part, 'character', 'character'),
  upsert_set: (part) => entityRef(part, 'set', 'set'),
  upsert_location: (part) => entityRef(part, 'set', 'location') ?? entityRef(part, 'set', 'set'),
  upsert_prop: (part) => entityRef(part, 'prop', 'prop'),
  upsert_worldbuilding_setting: (part) => entityRef(part, 'worldbuilding-setting', 'worldbuildingSetting'),
  update_production_shot: updatedShotRef,
  update_storyboard_shot: updatedShotRef,
  move_storyboard_shot: updatedShotRef,
  move_production_shot: updatedShotRef,
}

export function resourceRefPartsForTool(
  part: ToolPart,
  runtime: AppRuntime,
  t: TFunction,
): DramaResourceRefPart[] {
  if (toolHasFailed(part)) return []
  if (part.state !== 'output-available') return []
  const builder = RESULT_REF_BUILDERS[toolNameOf(part)]
  if (!builder) return []
  const draft = builder(part, runtime)
  if (!draft) return []
  const label = resolveDramaResourceRef(draft, runtime, { entitiesReady: true, t }).label
  const ref: DramaResourceRef = { ...draft, snapshot: { label } }
  return [
    {
      type: 'data-resource-ref',
      data: { role: 'result', groupId: `tool-result:${part.toolCallId}`, ref },
    },
  ]
}

function isToolPart(part: UIMessage['parts'][number]): boolean {
  return part.type.startsWith('tool-') || part.type === 'dynamic-tool'
}

function resourceRefGroupIdOf(part: UIMessage['parts'][number]): string | null {
  if (part.type !== 'data-resource-ref') return null
  const data = (part as { data?: { groupId?: unknown } }).data
  return typeof data?.groupId === 'string' ? data.groupId : null
}

/**
 * Clone a message and insert derived result refs immediately after their
 * originating tool part, preserving part order. Existing result refs with the
 * same `groupId` are not duplicated, and the input message is never mutated.
 */
export function withToolResourceRefParts(
  message: UIMessage,
  runtime: AppRuntime,
  t: TFunction,
  scriptRevision = 0,
): UIMessage {
  if (message.role !== 'assistant') return message
  const cached = derivedMessageCache.get(message)
  if (cached?.runtime === runtime && cached.t === t && cached.scriptRevision === scriptRevision) return cached.value
  const existing = new Set<string>()
  for (const part of message.parts) {
    const groupId = resourceRefGroupIdOf(part)
    if (groupId) existing.add(groupId)
  }
  const parts: UIMessage['parts'] = []
  for (const part of message.parts) {
    parts.push(part)
    if (isToolPart(part)) {
      for (const refPart of resourceRefPartsForTool(part as unknown as ToolPart, runtime, t)) {
        if (!existing.has(refPart.data.groupId)) {
          parts.push(refPart)
          existing.add(refPart.data.groupId)
        }
      }
    }
  }
  const value = parts.length === message.parts.length ? message : { ...message, parts }
  derivedMessageCache.set(message, { runtime, t, scriptRevision, value })
  return value
}

export type DramaResourceRefGroup = {
  groupId: string
  role: DramaResourceRefPart['data']['role']
  parts: DramaResourceRefPart[]
}

/**
 * Split a mixed part list into runs of adjacent parsed `data-resource-ref`
 * parts that share the same `groupId + role`. Non-ref parts close the current
 * run and are not represented in the result. Groups keep first-occurrence
 * order; this helper never deduplicates within a run (rendering does that).
 */
export function groupDramaResourceRefParts(parts: readonly unknown[]): DramaResourceRefGroup[] {
  const groups: DramaResourceRefGroup[] = []
  let current: DramaResourceRefGroup | null = null
  for (const part of parts) {
    const parsed = parseDramaResourceRefPart(part)
    if (!parsed) {
      current = null
      continue
    }
    const { groupId, role } = parsed.data
    if (current && current.groupId === groupId && current.role === role) {
      current.parts.push(parsed)
    } else {
      current = { groupId, role, parts: [parsed] }
      groups.push(current)
    }
  }
  return groups
}
