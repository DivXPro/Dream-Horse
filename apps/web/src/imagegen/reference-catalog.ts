import { composePromptLanguage, preferredCharacterCostume, resolveProductionShotImage, STORYBOARD_PROMPT_TEXT } from '@dreamloom/script-core'
import type {
  Character, DramaContentLanguage, DramaSession, EntityStore, ProductionImageNodeId, ProductionRollId, ReplaceEntityImageCommand, SceneId, Shot, ShotId,
} from '@dreamloom/script-core'
import type { TFunction } from 'i18next'
import { directoryName, scopedMediaAssetRef, type MediaDirectory, type MediaEntry, type MediaRole } from '../media-library/api.js'
import { imageNodeDisplayName, resolveNodeReferences } from '../production/node-references.js'
import { shotMentionedCharacters, shotPromptText } from './references.js'
import type { CharacterLookReference } from './api.js'

export type ReferenceSource = 'media' | 'storyboard' | 'character' | 'set' | 'prop' | 'production'
export type ReferenceFolder = { id: string; label: string }
export type ReferenceImage = {
  assetId: string
  title: string
  detail?: string
  promptLabel?: string
  source: ReferenceSource
  path: readonly ReferenceFolder[]
  productionNode?: { rollId: ProductionRollId; nodeId: ProductionImageNodeId }
}
export type ReferenceGroup = {
  id: string
  title: string
  items: readonly ReferenceImage[]
  source?: ReferenceSource
  path?: readonly ReferenceFolder[]
}

export type ImageReferenceTarget = { assetId: string } & (
  | { kind: 'canvas' }
  | { kind: 'library' }
  | { kind: 'storyboard'; shotId: ShotId }
  | { kind: 'character' | 'set' | 'prop'; entityId: string }
  | { kind: 'production'; rollId: ProductionRollId; nodeId: ProductionImageNodeId }
  | { kind: 'production-shot'; rollId: ProductionRollId; sceneId: SceneId; sourceShotId?: ShotId | undefined }
)

type CatalogOptions = {
  media?: { entries: MediaEntry[]; directories: MediaDirectory[] }
  recent?: readonly { assetId: string; title?: string }[]
  characterHistory?: readonly ReplaceEntityImageCommand[]
  characterLookReferences?: readonly CharacterLookReference[]
}

export function characterLookReferenceImage(
  character: Character, references: readonly CharacterLookReference[], contentLanguage: DramaContentLanguage | undefined, t: TFunction,
): ReferenceImage | undefined {
  const costumeAssetId = preferredCharacterCostume(character.look?.assets)?.assetId
  const reference = references.find((item) => item.characterId === character.id &&
    item.avatarAssetId === character.avatarAssetId && item.costumeAssetId === costumeAssetId)
  if (!reference) return undefined
  return {
    assetId: reference.assetId,
    title: t('imageReferences.catalog.lookComposite', { name: character.name }),
    promptLabel: STORYBOARD_PROMPT_TEXT[composePromptLanguage(contentLanguage)].lookComposite(character.name),
    source: 'character',
    path: [{ id: character.id, label: character.name }],
  }
}

function byScene<Value extends { sceneId: string }>(values: readonly Value[]) {
  const result = new Map<string, Value[]>()
  for (const value of values) {
    const items = result.get(value.sceneId) ?? []
    if (!result.has(value.sceneId)) result.set(value.sceneId, items)
    items.push(value)
  }
  return result
}

function addReason(image: ReferenceImage, reason: string): ReferenceImage {
  return { ...image, detail: image.detail ? `${reason} · ${image.detail}` : reason }
}

const shotsByDistance = (entries: readonly Shot[], index: number) =>
  entries.map((shot, position) => ({ shot, delta: position - index }))
    .filter(({ delta }) => delta !== 0)
    .sort((left, right) => Math.abs(left.delta) - Math.abs(right.delta) || left.delta - right.delta)

const characterHistoryRoles: Partial<Record<ReplaceEntityImageCommand['slot'], MediaRole>> = {
  character_avatar: 'frontal', character_styling: 'reference', character_three_view: 'three_view',
}
const nodeReferenceSources = { character: 'character', image: 'production', set: 'set', prop: 'prop', text: undefined } as const

export function buildReferenceCatalog(
  { session, entityStore, dramaId }: { session: DramaSession; entityStore: EntityStore; dramaId: string },
  target: ImageReferenceTarget,
  t: TFunction,
  options: CatalogOptions = {},
) {
  const label = (key: string, index?: number) => t(`imageReferences.catalog.${key}`, index === undefined ? {} : { index })
  const roleName = (role: MediaRole) => t(`media.library.roles.${role}`)
  const images: ReferenceImage[] = []
  const add = (source: ReferenceSource, path: readonly ReferenceFolder[], assetId: string | undefined, title: string, detail?: string): ReferenceImage | undefined => {
    if (!assetId) return
    const image = { assetId, title, source, path, ...(detail ? { detail } : {}) }
    images.push(image)
    return image
  }
  const defaultPaths: Partial<Record<ReferenceSource, readonly ReferenceFolder[]>> = {}
  const nearby: ReferenceGroup[] = []
  const recommended = new Set([target.assetId])
  const group = (
    id: string, candidates: readonly (ReferenceImage | undefined)[], source?: ReferenceSource, path?: readonly ReferenceFolder[],
  ) => {
    const items: ReferenceImage[] = []
    for (const image of candidates) {
      if (!image || recommended.has(image.assetId)) continue
      recommended.add(image.assetId)
      items.push(image)
      if (items.length === 3) break
    }
    if (items.length) nearby.push({ id, title: id === 'canvas' ? t('canvas.title') : label(id), items, ...(source ? { source } : {}), ...(path ? { path } : {}) })
  }

  const snapshot = session.exportSnapshot()
  const order = <Value extends { order?: number }>(left: Value, right: Value) => (left.order ?? 0) - (right.order ?? 0)
  const shotsByScene = byScene(Object.values(snapshot.shots ?? {}).sort(order))
  const rollsByScene = byScene(Object.values(snapshot.productionRolls ?? {}).sort(order))
  const productionShotsByScene = byScene(Object.values(snapshot.productionShots ?? {}).sort(order))
  const scenePaths = new Map<string, readonly ReferenceFolder[]>()
  const shotImages = new Map<string, ReferenceImage>()
  const rollPaths = new Map<string, readonly ReferenceFolder[]>()
  const productionShotImages = new Map<string, ReferenceImage>()
  const rollHistory = new Map<string, ReferenceImage[]>()
  let targetImage: ReferenceImage | undefined
  const episodes = session.getEpisodeIds()
  for (const [episodeIndex, episodeId] of episodes.entries()) {
    const episode = session.getEpisodeProjection(entityStore, episodeId)
    const episodeFolder = { id: episodeId, label: episode.title || label('episode', episodeIndex + 1) }
    for (const [sceneIndex, scene] of episode.scenes.entries()) {
      const scenePath = [episodeFolder, {
        id: scene.sceneId, label: [label('scene', sceneIndex + 1), scene.headingText].filter(Boolean).join(' · '),
      }]
      scenePaths.set(scene.sceneId, scenePath)
      for (const [index, shot] of (shotsByScene.get(scene.sceneId) ?? []).entries()) {
        const image = add('storyboard', scenePath, shot.assetId, label('shot', index + 1), shotPromptText(shot, entityStore))
        if (image) shotImages.set(shot.id, image)
      }
      for (const [rollIndex, roll] of (rollsByScene.get(scene.sceneId) ?? []).entries()) {
        const rollPath = [...scenePath, { id: roll.id, label: roll.name?.trim() || label('roll', rollIndex + 1) }]
        rollPaths.set(roll.id, rollPath)
        const nodes = roll.imageNodes ?? []
        const productionShots = (productionShotsByScene.get(scene.sceneId) ?? []).filter((shot) => shot.rollId === roll.id)
        for (const [index, shot] of productionShots.entries()) {
          const { assetId } = resolveProductionShotImage(shot, nodes, session)
          const image = add('production', rollPath, assetId, label('productionShot', index + 1), shot.text)
          if (image) productionShotImages.set(shot.id, image)
        }
        for (const node of nodes) {
          const name = imageNodeDisplayName(nodes, node, t)
          const image = add('production', rollPath, node.imageAssetId, name, node.prompt)
          if (image) image.productionNode = { rollId: roll.id, nodeId: node.id }
          if (target.kind === 'production' && target.rollId === roll.id && target.nodeId === node.id) targetImage = image
          const versionIds = node.imageVersionAssetIds ?? []
          const versionPath = [...rollPath, { id: `versions:${node.id}`, label: `${name} · ${label('history')}` }]
          const versions = versionIds.flatMap((assetId, index) => {
            if (assetId === node.imageAssetId) return []
            const version = add('production', versionPath, assetId, `${name} · ${label('version', index + 1)}`)
            return version ? [version] : []
          })
          rollHistory.set(node.id, versions.reverse())
        }
      }
    }
  }

  const characterImages = new Map<string, ReferenceImage[]>()
  const characterLookImages = new Map<string, ReferenceImage>()
  const contentLanguage = session.getContentLanguage()
  for (const character of entityStore.getCharacters()) {
    const path = [{ id: character.id, label: character.name }]
    const start = images.length
    const composite = options.characterLookReferences && characterLookReferenceImage(character, options.characterLookReferences, contentLanguage, t)
    if (composite) {
      characterLookImages.set(character.id, composite)
      images.push(composite)
    }
    add('character', path, character.avatarAssetId, character.name, roleName('frontal'))
    const look = character.look
    if (look) {
      const lookPath = [...path, { id: look.id, label: look.name }]
      for (const asset of [...look.assets].sort((left, right) => left.sortOrder - right.sortOrder)) {
        add('character', lookPath, asset.assetId, character.name, roleName(asset.role))
      }
    }
    characterImages.set(character.id, images.slice(start))
    const history = options.characterHistory?.filter(({ entityId, assetId }) =>
      entityId === character.id && !characterImages.get(character.id)?.some((image) => image.assetId === assetId)) ?? []
    for (const row of history) {
      const role = characterHistoryRoles[row.slot]
      if (!role) continue
      const rolePath = role !== 'frontal' && look ? [...path, { id: look.id, label: look.name }] : path
      add('character', [...rolePath, { id: 'history', label: label('history') }], row.assetId, character.name, roleName(role))
    }
  }
  const setImages = new Map<string, ReferenceImage[]>()
  for (const set of entityStore.getSets()) {
    const path = set.groupName ? [{ id: `group:${set.groupName}`, label: set.groupName }] : []
    path.push({ id: set.id, label: set.name })
    const start = images.length
    add('set', path, set.imageAssetId, set.name, roleName('main'))
    add('set', path, set.multiViewAssetId, set.name, roleName('multi_view'))
    add('set', path, set.topViewAssetId, set.name, roleName('top_view'))
    setImages.set(set.id, images.slice(start))
  }
  const propImages = new Map<string, ReferenceImage>()
  for (const prop of entityStore.getProps()) {
    const path = prop.category ? [{ id: `category:${prop.category}`, label: prop.category }] : []
    const image = add('prop', path, prop.imageAssetId, prop.name, prop.description)
    if (image) propImages.set(prop.id, image)
  }
  const directories = new Map(options.media?.directories.map((directory) => [directory.id, directoryName(directory, t)]))
  const allMedia = [{ id: 'all', label: label('allMedia') }]
  for (const entry of options.media?.entries ?? []) {
    const shared = entry.dramaId !== dramaId
    if (shared && target.kind !== 'library') continue
    const paths = [allMedia, ...entry.directoryIds.flatMap((id) => {
      const name = directories.get(id)
      return name ? [[{ id: `directory:${id}`, label: name }]] : []
    })]
    for (const path of paths) {
      const entryPath = entry.members.length > 1 ? [...path, { id: `collection:${entry.id}`, label: entry.title }] : path
      for (const [index, item] of entry.members.entries()) {
        const assetId = shared ? scopedMediaAssetRef(entry.dramaId, item.assetId) : item.assetId
        const role = item.role ? roleName(item.role) : entry.members.length > 1
          ? t('media.library.imageNumber', { number: index + 1 }) : undefined
        add('media', entryPath, assetId, entry.title, shared ? [entry.dramaName, role].filter(Boolean).join(' · ') : role)
      }
    }
  }

  if (target.kind === 'storyboard') {
    const shot = snapshot.shots?.[target.shotId]
    if (shot) {
      targetImage = shotImages.get(shot.id)
      const siblings = shotsByScene.get(shot.sceneId) ?? []
      const path = scenePaths.get(shot.sceneId)
      if (path) defaultPaths.storyboard = path
      const index = siblings.findIndex((item) => item.id === shot.id)
      if (index >= 0) group('adjacentShots', shotsByDistance(siblings, index).map(({ shot: sibling, delta }) => {
        const image = shotImages.get(sibling.id)
        return image && addReason(image, label(delta === -1 ? 'previousShot' : delta === 1 ? 'nextShot' : 'sameScene'))
      }), 'storyboard', path)
      const cast = shotMentionedCharacters(shot, entityStore).map((character) => {
        const choices = characterImages.get(character.id) ?? []
        const lookReference = preferredCharacterCostume(character.look?.assets)?.assetId
        const composite = characterLookImages.get(character.id)
        const image = composite ?? choices.find(({ assetId }) => assetId === lookReference) ?? choices[0]
        return image && addReason(image, label(composite || image.assetId === lookReference ? 'currentLook' : 'cast'))
      }).filter((image) => image !== undefined)
      const setId = session.getScene(shot.sceneId)?.setId
      const set = setId ? setImages.get(setId)?.[0] : undefined
      group('shotEntities', set
        ? [...cast.slice(0, 2), addReason(set, label('currentSet')), ...cast.slice(2)]
        : cast, 'character', [])
    }
  } else if (target.kind === 'production-shot') {
    const scenePath = scenePaths.get(target.sceneId)
    const rollPath = rollPaths.get(target.rollId)
    if (scenePath) defaultPaths.storyboard = scenePath
    if (rollPath) defaultPaths.production = rollPath
    const related = target.sourceShotId ? shotImages.get(target.sourceShotId) : undefined
    group('relatedShot', [related], 'storyboard', related?.path)
    const siblings = shotsByScene.get(target.sceneId) ?? []
    group('sameScene', siblings.map((shot) => shotImages.get(shot.id)), 'storyboard', scenePath)
    group('productionImages', images.filter((image) => image.productionNode?.rollId === target.rollId), 'production', rollPath)
  } else if (target.kind === 'character') {
    const current = characterImages.get(target.entityId) ?? []
    targetImage = current.find(({ assetId }) => assetId === target.assetId)
    const path = current[0]?.path.slice(0, 1)
    if (path) defaultPaths.character = path
    group('characterImages', [...current].sort((left, right) => right.path.length - left.path.length)
      .map((image) => image.path.length > 1 ? addReason(image, label('currentLook')) : image), 'character', path)
    const related = [...shotsByScene.values()].flat().flatMap((shot) => {
      const image = shotImages.get(shot.id)
      return image && shot.mentions?.some((mention) => 'characterId' in mention && mention.characterId === target.entityId)
        ? [addReason(image, label('relatedShot'))] : []
    })
    group('characterShots', related, 'storyboard', related[0]?.path)
  } else if (target.kind === 'production') {
    const roll = snapshot.productionRolls?.[target.rollId]
    const nodes = roll?.imageNodes ?? []
    const node = nodes.find((item) => item.id === target.nodeId)
    const path = rollPaths.get(target.rollId)
    if (path) defaultPaths.production = path
    const indexed = new Map<string, ReferenceImage>()
    for (const image of images) if (!indexed.has(image.assetId)) indexed.set(image.assetId, image)
    const linked = resolveNodeReferences(node?.referenceNodeIds ?? [], nodes, roll?.textNodes ?? [], entityStore, t)
      .flatMap(({ assetIds, kind }) => assetIds.flatMap((assetId) => {
        const source = nodeReferenceSources[kind]
        const image = images.find((item) => item.assetId === assetId && item.source === source) ?? indexed.get(assetId)
        return image ? [addReason(image, label('linked'))] : []
      }))
    const explicit = (node?.referenceAssetIds ?? []).flatMap((assetId) => {
      const image = indexed.get(assetId)
      return image ? [addReason(image, label('linked'))] : []
    })
    const history = (rollHistory.get(target.nodeId) ?? []).map((image) => addReason(image, label('history')))
    group('productionImages', [...linked, ...explicit, ...history], 'production', path)
    if (roll && node) {
      const shots = (productionShotsByScene.get(roll.sceneId) ?? []).filter((shot) => shot.rollId === roll.id)
      const adjacent = shots.flatMap((shot) => {
        if (!shot.referenceNodeIds?.includes(`image:${node.id}`)) return []
        const production = productionShotImages.get(shot.id)
        const script = shot.sourceShotId ? shotImages.get(shot.sourceShotId) : undefined
        return [
          production && addReason(production, label('sameRoll')),
          script && addReason(script, label('relatedShot')),
        ]
      })
      const settingId = session.getScene(roll.sceneId)?.setId
      const setting = settingId && (linked.length || explicit.length || adjacent.some(Boolean) || node.sourceStageId)
        ? setImages.get(settingId)?.[0] : undefined
      group('productionContext', [...adjacent, setting && addReason(setting, label('currentSet'))], 'production', path)
    }
  } else if (target.kind === 'set') {
    const current = setImages.get(target.entityId) ?? []
    targetImage = current.find(({ assetId }) => assetId === target.assetId)
    group('setImages', current, 'set', [])
  } else if (target.kind === 'prop') {
    const current = propImages.get(target.entityId)
    if (current?.assetId === target.assetId) targetImage = current
    group('propImages', [current], 'prop', [])
  } else if (target.kind === 'canvas') {
    const path = [{ id: dramaId, label: t('canvas.title') }]
    const cards = Object.values(snapshot.canvasCards ?? {}).filter((card) =>
      card.kind === 'image' || card.kind === 'imageGen' || card.kind === 'imageEdit')
    const items = cards.map((card) => add('media', path, card.assetId, card.name || t(`canvas.${card.kind}`)))
    targetImage = items.find((item) => item?.assetId === target.assetId)
    group('canvas', items, 'media', path)
  } else if (target.kind === 'library') {
    targetImage = images.find(({ assetId }) => assetId === target.assetId)
  }

  if (!nearby.length && options.recent?.length) {
    const indexed = new Map<string, ReferenceImage>()
    for (const image of images) if (!indexed.has(image.assetId)) indexed.set(image.assetId, image)
    const recentPath = [{ id: 'recent', label: label('recent') }]
    group('recent', options.recent.filter(({ assetId }) => assetId !== target.assetId).map(({ assetId, title }) =>
      indexed.get(assetId) ?? add('media', recentPath, assetId, title || t('production.nodes.referenceImage'))), 'media', [])
  }

  const contextLabel = targetImage
    ? [...targetImage.path.map(({ label }) => label), targetImage.detail && targetImage.source === 'character'
      ? targetImage.detail : targetImage.title].filter(Boolean).join(' / ')
    : ''
  return { images, nearby, defaultPaths, contextLabel }
}
