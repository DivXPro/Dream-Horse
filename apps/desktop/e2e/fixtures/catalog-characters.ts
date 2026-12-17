import { createRequire } from 'node:module'

const requireFromWeb = createRequire(new URL('../../../web/package.json', import.meta.url))
const { seedAssetsManifest } = requireFromWeb('@dreamerbird/workbench/asset-manifest') as {
  seedAssetsManifest: { models: { name: string; entryId?: string; contentHash: string; file: string }[] }
}

function character(name: string) {
  const model = seedAssetsManifest.models.find((entry) => entry.name === name)
  if (!model) throw new Error(`Missing catalog character: ${name}`)
  return { name, id: model.entryId ?? `seed-model-${model.contentHash}`, file: model.file }
}

export const maleModel = character('Male')
export const femaleModel = character('Female')
