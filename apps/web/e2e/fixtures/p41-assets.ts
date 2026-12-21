import { expect, type Page } from '@playwright/test'
import { largeGlb } from '../../../server/test/fixtures/large-glb.js'
import type { GestureHarness } from './stage-gestures.js'

export async function checkAgentAssets({ page, observer, send, edit, read, reopen }: GestureHarness) {
  const [, dramaId, sceneId] = /\/dramas\/([^/]+)\/stage\/([^/?]+)/.exec(new URL(page.url()).hash) ?? []
  if (!dramaId || !sceneId) throw new Error('缺少剧目或摄影棚 ID')

  async function importModel(name: string, size: number) {
    const { glb, vertexCount } = largeGlb(size)
    const uploaded = await page.request.post(`/api/dramas/${dramaId}/stage-library/blobs`, {
      multipart: { file: { name: name + '.glb', mimeType: 'model/gltf-binary', buffer: glb } },
    })
    await expect(uploaded).toBeOK()
    const { blobId } = await uploaded.json()
    const imported = await edit({ type: 'importModel', name, blobId, rig: 'static', boneCount: 0, vertexCount })
    expect(imported.operation.assetId).toBe('model-' + blobId)
    return imported.operation.assetId as string
  }

  const original = await importModel('Original', 2048)
  const listAssets = () => send({ type: 'listResources', kind: 'sceneAssets' })
  const { storedRevision: revision } = (await listAssets()).directory
  expect(revision).toBeGreaterThan(0)
  const replacement = await importModel('Replacement', 4096)
  const directory = await listAssets()
  expect(directory.entries).toEqual(expect.arrayContaining([
    { id: original, label: 'Original', details: { assetKind: 'model', rig: 'static' } },
    { id: replacement, label: 'Replacement', details: { assetKind: 'model', rig: 'static' } },
  ]))
  expect(directory.directory.revision).toBe((await send({ type: 'inspect' })).revision)
  const repair = { type: 'repairAsset', assetId: original, action: 'history', revision }
  await send({ type: 'editStage', expectedRevision: directory.directory.revision,
    operation: { ...repair, revision: revision + 1000 } }, 'INVALID_STAGE_EDIT')
  await edit(repair)
  expect((await read()).assetRepairs[original]).toMatchObject({ action: 'history', revision, attempt: 1 })
  const position = { x: 1, y: 0, z: 0 }
  const name = 'Replaceable'
  const placed = await edit({ type: 'placeModel', assetId: original, position, name })
  const objectId = placed.operation.objectId
  const changed = await edit({ type: 'replaceModel', objectId, assetId: replacement })
  expect(changed.operation).toMatchObject({ objectId, assetId: replacement })

  const placement = (client: Page) => client.getByRole('region', { name: '场景对象', exact: true })
    .getByRole('listitem').filter({ hasText: new RegExp(`^${name}$`) })
  for (const client of [page, observer]) await expect(placement(client)).toBeVisible()
  const placements = async () => JSON.parse((await read()).sheetsById.Scene.staticOverrides.byObject.Placements.list)
  expect(await placements()).toEqual([expect.objectContaining({ key: name, libraryEntryId: replacement, position })])
  const remove = { type: 'deleteSceneAsset', assetId: replacement, confirmAssetId: replacement, confirm: 'delete-unused-asset' }
  await send({ type: 'editStage', expectedRevision: changed.revision, operation: remove }, 'INVALID_STAGE_EDIT')
  expect((await listAssets()).directory.revision).toBe(changed.revision)

  await edit({ type: 'clearScene', confirmSceneId: sceneId, confirm: 'clear-scene-and-history' })
  for (const client of [page, observer]) await expect(placement(client)).toHaveCount(0)
  expect(await placements()).toEqual([])
  const removed = await edit(remove)
  await reopen()
  expect(await placements()).toEqual([])
  expect(await listAssets()).toMatchObject({
    directory: { revision: removed.revision }, entries: [{ id: original, label: 'Original' }],
  })
}
