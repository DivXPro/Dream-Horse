import { createMemoryEntityDictionary } from '@dreamloom/script-core'
import { expect, test } from 'vitest'
import { getI18n } from '../i18n/index.js'
import { resolveNodeReferences } from './node-references.js'

test('keeps derived images available for generation when the primary preview is missing', () => {
  const entities = createMemoryEntityDictionary()
  entities.upsertSet({
    id: 'set_room', name: '客厅', createdAt: 0,
    multiViewAssetId: 'multi', topViewAssetId: 'top',
  })
  entities.upsertProp({ id: 'prop_key', name: '钥匙', createdAt: 0 })
  const references = resolveNodeReferences(
    ['set:set_room', 'character:character_deleted', 'prop:prop_key'],
    [], [], entities, getI18n().t,
  )

  expect(references.map(({ sourceId, primaryAssetId, assetIds }) => ({ sourceId, primaryAssetId, assetIds })))
    .toEqual([
      { sourceId: 'set:set_room', primaryAssetId: undefined, assetIds: ['multi', 'top'] },
      { sourceId: 'prop:prop_key', primaryAssetId: undefined, assetIds: [] },
    ])
})
