import { isInteractiveSceneNode, type DramaSession, type InteractiveNode, type SceneId } from '@dreamloom/script-core'
import { loadMediaLibrary } from '../media-library/api.js'
import type { RollVideoPreview } from '../videogen/api.js'

export type SelectedInteractiveVideo = NonNullable<NonNullable<InteractiveNode['media']>['selectedVideo']>

export type InteractiveVideoOption = {
  selection: SelectedInteractiveVideo & { title: string }
  detail: string
}

export function projectVideoOptions(
  session: DramaSession,
  sceneId: SceneId,
  rollLabel: (number: number) => string,
  previews: readonly RollVideoPreview[],
): InteractiveVideoOption[] {
  const sceneNames = new Map(session.getInteractiveProject()?.flows.flatMap(({ nodes }) =>
    nodes.filter(isInteractiveSceneNode).map((node) => [node.sceneId, node.name] as const)))
  const rolls = Object.values(session.exportSnapshot().productionRolls ?? {}).sort((left, right) =>
    Number(right.sceneId === sceneId) - Number(left.sceneId === sceneId)
    || left.sceneId.localeCompare(right.sceneId) || left.order - right.order || left.id.localeCompare(right.id))
  const firstRollByScene = new Map<string, string>()
  for (const roll of rolls) {
    if (!firstRollByScene.has(roll.sceneId)) firstRollByScene.set(roll.sceneId, roll.id)
  }
  const generatedByRoll = new Map<string, RollVideoPreview[]>()
  for (const preview of previews) {
    const rollId = 'rollId' in preview ? preview.rollId : firstRollByScene.get(preview.sceneId)
    if (!rollId) continue
    const versions = generatedByRoll.get(rollId)
    if (versions) versions.push(preview)
    else generatedByRoll.set(rollId, [preview])
  }
  const options = new Map<string, InteractiveVideoOption>()
  for (const roll of rolls) {
    const rollName = roll.name?.trim() || rollLabel(roll.order + 1)
    const detail = [sceneNames.get(roll.sceneId), rollName].filter(Boolean).join(' · ')
    const add = (assetId: string, title: string) => {
      if (assetId && !options.has(assetId)) options.set(assetId, { selection: { assetId, title }, detail })
    }
    for (const video of roll.videoNodes ?? []) add(video.assetId, video.name.trim() || rollName)
    const versions = generatedByRoll.get(roll.id) ?? []
    versions.forEach(({ videoAssetId }, index) => add(videoAssetId, `${rollName} · V${versions.length - index}`))
    if (roll.videoSelectedAssetId) add(roll.videoSelectedAssetId, rollName)
  }
  return Array.from(options.values())
}

export async function loadLibraryVideoOptions(
  dramaId: string,
  signal: AbortSignal,
): Promise<InteractiveVideoOption[]> {
  const { entries } = await loadMediaLibrary(signal, 'video')
  const candidates = new Map<string, InteractiveVideoOption>()
  for (const entry of entries) {
    const assetId = entry.kind === 'video' && entry.members[0]?.assetId
    if (!assetId) continue
    const key = JSON.stringify([entry.dramaId, assetId])
    if (!candidates.has(key)) candidates.set(key, {
      selection: { assetId, title: entry.title, ...(entry.dramaId !== dramaId && { dramaId: entry.dramaId }) },
      detail: entry.dramaName,
    })
  }
  return [...candidates.values()]
}
