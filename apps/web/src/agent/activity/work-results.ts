import type { WorkActivity } from '../message-activity.js'
import { summarizeTool, toolHasFailed, toolNameOf, type LocalizedText, type ToolPart } from '../tool-presentation.js'

// read_script returns scenes nested in episodes. Re-reading a scene in the same
// objective must not inflate the count. Older unrecognised receipts fall back
// to a count of returned reads.
function readSceneIds(output: Record<string, unknown>): string[] | undefined {
  if (!Array.isArray(output.episodes)) return
  const ids: string[] = []
  for (const episode of output.episodes) {
    if (!Array.isArray(episode?.scenes)) return
    for (const scene of episode.scenes) {
      if (typeof scene?.sceneId !== 'string') return
      ids.push(scene.sceneId)
    }
  }
  return ids
}

export function workResults(group: WorkActivity, streaming: boolean) {
  let pending = false
  let denied = 0
  let failures = 0
  let readFailures = 0
  let writeFailures = 0
  let reads = 0
  let returned = 0
  let updates = 0
  let hasScenes = false
  const scenes = new Set<string>()
  let blocksWritten: number | undefined
  // Keep the latest specific receipt on the row. Earlier receipts are still
  // counted and can all be inspected in the disclosure.
  let latest: LocalizedText | null = null

  function count(part: ToolPart, impact: 'read' | 'write' | 'unknown') {
    if (part.state === 'output-denied') {
      denied++
      return
    }
    if (part.state !== 'output-error' && (part.state !== 'output-available' || part.preliminary)) {
      pending = true
      return
    }
    if (toolHasFailed(part)) {
      if (impact === 'read') readFailures++
      else if (impact === 'write') writeFailures++
      else failures++
      return
    }
    if (streaming && group.current) return
    const name = toolNameOf(part)
    const output = part.output && typeof part.output === 'object' ? part.output as Record<string, unknown> : {}
    if (name === 'read_script') {
      const ids = readSceneIds(output)
      if (ids) {
        hasScenes = true
        for (const id of ids) scenes.add(id)
        return
      }
    }
    if (impact === 'write' && output.updated === true) {
      updates++
      return
    }
    if (name === 'append_blocks' && Array.isArray(output.blockIds) && output.blockIds.every(id => typeof id === 'string')) {
      blocksWritten = (blocksWritten ?? 0) + output.blockIds.length
      return
    }
    // Only use summaries whose verbs match the operation. A single entity in
    // a get_* response has the same shape as a saved entity.
    const specific = name.startsWith('list_') || name.startsWith('upsert_') ||
      name.startsWith('delete_') || name === 'read_attachment' ||
      name === 'create_storyboard_shots' || name === 'create_production_shots' || name === 'get_job_status' ||
      name === 'create_video_job'
    let receipt: LocalizedText | null = null
    if (output.status === 'confirmation_required') receipt = { key: 'agent.change.imageReplacementPending' }
    else if (name.startsWith('export_camera_studio_') && output.status === 'canceled') receipt = { key: 'agent.change.cameraExportCanceled' }
    else if (specific) receipt = summarizeTool(part)
    if (receipt && receipt.key !== 'agent.toolSummary.done') {
      if (latest) returned++
      latest = receipt
    } else if (impact === 'read') reads++
    else returned++
  }

  for (const detail of group.details) {
    switch (detail.kind) {
      case 'reasoning':
      case 'resource-refs':
        break
      case 'unknown-tool':
        count(detail.part, 'unknown')
        break
      case 'write-tool':
        count(detail.part, 'write')
        break
      case 'read-tools':
        detail.parts.forEach(part => count(part, 'read'))
        break
      default:
        detail.parts.forEach(part => count(part, 'write'))
    }
  }
  const results: LocalizedText[] = []
  if (hasScenes) results.push({ key: 'agent.workResult.scenes', params: { count: scenes.size } })
  if (reads) results.push({ key: 'agent.workResult.reads', params: { count: reads } })
  if (updates) results.push({ key: 'agent.workResult.updates', params: { count: updates } })
  if (blocksWritten !== undefined) results.push({ key: 'agent.toolSummary.blocksWritten', params: { count: blocksWritten } })
  if (latest) results.push(latest)
  if (returned) results.push({ key: 'agent.workResult.returned', params: { count: returned } })
  if (denied) results.push({ key: 'agent.workResult.denied', params: { count: denied } })
  const errors: LocalizedText[] = []
  if (readFailures) errors.push({ key: 'agent.scriptTask.failedReads', params: { count: readFailures } })
  if (writeFailures) errors.push({ key: 'agent.scriptTask.failedWrites', params: { count: writeFailures } })
  if (failures) errors.push({ key: 'agent.readGroup.failed', params: { count: failures } })
  return { results, errors, pending }
}
