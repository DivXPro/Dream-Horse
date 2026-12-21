// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { glbSlots } from '@camera-sdk/materials/glbSlots'
import { mannequinCatalog } from '../../server/src/stage/authority/mannequins'
import { builtinMannequins, legacyMannequins, mannequinBlobUrl } from '../src/stage/builtinMannequins'

test.each([...builtinMannequins, ...legacyMannequins])('authority slots match $id GLB', model => {
  const bytes = readFileSync('public' + mannequinBlobUrl(model.blobId))
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
  expect(mannequinCatalog.find(([id]) => id === model.id)).toEqual([model.id, model.rig, ...glbSlots(doc)])
})
