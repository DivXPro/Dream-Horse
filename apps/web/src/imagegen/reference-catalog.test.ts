import { describe, expect, test } from 'vitest'
import {
  createDramaSession, createMemoryEntityStore, seedFeatureFilm, seedFeatureFilmEntities,
  type ProductionImageNode, type ProductionRoll, type Shot,
} from '@dreamloom/script-core'
import { getI18n } from '@/i18n'
import { buildReferenceCatalog } from './reference-catalog.js'

const translate = getI18n().getFixedT('zh-CN')

function makeWorld() {
  const session = createDramaSession({ ...seedFeatureFilm(), dramaId: 'drama_test' })
  const entityStore = createMemoryEntityStore(seedFeatureFilmEntities())
  const episodeId = session.getEpisodeIds()[0]!
  const sceneId = session.getEpisodeProjection(entityStore, episodeId).scenes[0]!.sceneId
  const shots = [1, 2, 3, 4, 5, 6].map((number): Shot => ({
    id: `reference-test-shot-${number}` as Shot['id'],
    episodeId, sceneId, order: number, description: `Test shot ${number}`, createdAt: 1,
    ...(number === 3 ? {} : { assetId: `asset-${number}` }),
  }))
  for (const shot of session.getShotsByScene(sceneId)) session.deleteShot(shot.id)
  for (const shot of shots) session.upsertShot(shot)
  return { session, entityStore, dramaId: 'drama_test', shots, episodeId, sceneId }
}

describe('image edit reference catalog', () => {
  test('catalogs sets and props independently across the drama', () => {
    const world = makeWorld()
    world.entityStore.upsertSet({ id: 'set_first', name: '旧站台', imageAssetId: 'scout', createdAt: 1 })
    world.entityStore.upsertSet({ id: 'set_second', name: '钟楼', groupName: '外景', topViewAssetId: 'top', createdAt: 2 })
    world.entityStore.upsertProp({ id: 'prop_first', name: '怀表', imageAssetId: 'watch', createdAt: 1 })
    world.entityStore.upsertProp({ id: 'prop_second', name: '钥匙', category: '随身用品', imageAssetId: 'key', createdAt: 2 })

    const catalog = buildReferenceCatalog(world, { kind: 'set', entityId: 'set_first', assetId: '' }, translate)
    expect(catalog.images.filter(({ source }) => source === 'set').map(({ assetId }) => assetId)).toEqual(['scout', 'top'])
    expect(catalog.images.filter(({ source }) => source === 'prop').map(({ assetId }) => assetId)).toEqual(['watch', 'key'])
    expect(catalog.defaultPaths.set).toBeUndefined()
    expect(catalog.defaultPaths.prop).toBeUndefined()
    expect(catalog.nearby[0]).toMatchObject({ title: '布景图片', source: 'set' })

    const propCatalog = buildReferenceCatalog(world, { kind: 'prop', entityId: 'prop_second', assetId: '' }, translate)
    expect(propCatalog.nearby[0]).toMatchObject({ title: '道具图片', source: 'prop' })
  })

  test('includes scoped shared-library images for draw artwork while keeping edit references local', () => {
    const world = makeWorld()
    const media = { directories: [], entries: [
      { id: 'local', dramaId: world.dramaId, dramaName: 'Here', title: 'Local artwork', directoryIds: [], members: [{ assetId: 'front' }] },
      { id: 'shared', dramaId: 'another drama', dramaName: 'Shared', title: 'Shared artwork', directoryIds: [], members: [{ assetId: 'front/1' }] },
    ] }
    const mediaIds = (catalog: ReturnType<typeof buildReferenceCatalog>) => catalog.images
      .filter(({ source }) => source === 'media').map(({ assetId }) => assetId)

    expect(mediaIds(buildReferenceCatalog(world, { kind: 'library', assetId: '' }, translate, { media })))
      .toEqual(['front', 'drama-asset:another%20drama/front%2F1'])
    expect(mediaIds(buildReferenceCatalog(world, {
      kind: 'storyboard', shotId: world.shots[0]!.id, assetId: 'asset-1',
    }, translate, { media }))).toEqual(['front'])
  })

  test('ranks adjacent shots by script order while keeping distances across missing images', () => {
    const world = makeWorld()
    const catalog = buildReferenceCatalog(world, { kind: 'storyboard', shotId: world.shots[3]!.id, assetId: 'asset-4' }, translate)
    expect(catalog.nearby[0]?.items.map(({ assetId, detail }) => [assetId, detail])).toEqual([
      ['asset-5', expect.stringContaining('下一镜')],
      ['asset-2', expect.stringContaining('同场镜头')],
      ['asset-6', expect.stringContaining('同场镜头')],
    ])
    expect(catalog.defaultPaths.storyboard).toHaveLength(2)
  })

  test('puts linked images before versions and deduplicates recent references', () => {
    const world = makeWorld()
    const node = (id: string, imageAssetId: string): ProductionImageNode => ({
      id: id as ProductionImageNode['id'], prompt: '', imageAssetId, createdAt: 1, updatedAt: 1,
    })
    const source = {
      ...node('original', 'current'), referenceNodeIds: ['image:linked'],
      imageVersionAssetIds: ['old', 'linked-asset', 'current'],
    }
    const unlinked = node('standalone', 'no-relationship')
    const roll: ProductionRoll = {
      id: 'reference-roll' as ProductionRoll['id'], episodeId: world.episodeId,
      sceneId: world.sceneId, order: 0, createdAt: 1, imageNodes: [source, node('linked', 'linked-asset'), unlinked],
    }
    world.session.upsertProductionRoll(roll)
    const catalog = buildReferenceCatalog(world, { kind: 'production', rollId: roll.id, nodeId: source.id, assetId: 'current' }, translate)
    expect(catalog.nearby[0]?.items.map(({ assetId }) => assetId)).toEqual(['linked-asset', 'old'])

    const recent = buildReferenceCatalog(world, {
      kind: 'production', rollId: roll.id, nodeId: unlinked.id, assetId: 'no-relationship',
    }, translate, {
      recent: [{ assetId: 'asset-2' }, { assetId: 'uncollected', title: 'Local file' }, { assetId: 'asset-2' }],
    })
    expect(recent.nearby[0]?.items.map(({ assetId, source }) => [assetId, source])).toEqual([
      ['asset-2', 'storyboard'], ['uncollected', 'media'],
    ])
  })
})
