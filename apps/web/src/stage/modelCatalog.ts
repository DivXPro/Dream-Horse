import type { ModelEntry } from '@dreamerbird/camera-studio'
import { registerMessages, translate } from '@dreamerbird/studio/i18n'
import { modelNamesJa } from './modelNamesJa.js'
import { builtinMannequins } from './builtinMannequins.js'
import { getI18n } from '@/i18n'
import { modelCatalogName } from '@camera-sdk/assetLibrary/modelPickerEntries'

registerMessages('ja', modelNamesJa)

export const modelFolders = [
  'characters', 'buildings', 'buildingBlocks', 'sceneBlocks', 'props', 'vehicles', 'nature', 'imported',
] as const

export type ModelFolder = (typeof modelFolders)[number]

function catalogFolder(pack: string, asset: string): ModelFolder {
  if (pack === 'LowPoly Modular') return 'sceneBlocks'
  if (pack === 'ModKit Building' || pack === 'MangaKa Building blocks' || asset.startsWith('M_R_Window_')) {
    return 'buildingBlocks'
  }
  if (/^(F_S_ScifiBuilding|M_R_City_Building|PF_MedieHouses)_/.test(asset)) return 'buildings'
  if (/^M_R_(Bicycles|Bikes)_/.test(asset)) return 'vehicles'
  if (/^N_[CR]_Veg_/.test(asset)) return 'nature'
  return 'props'
}

function dimensions(value: string): string {
  return value.replace(/^_/, '0_').replaceAll('_', '.').replaceAll('x', '×')
}

function catalogNameParts(pack: string, asset: string, locale: string): [name: string, detail?: string] {
  if (pack === 'LowPoly Modular') {
    const box = /^Box_([\dx]+)_-_(Base|Half)(_Bevel)?(?:_(\d+))?$/.exec(asset)
    if (box) {
      const [, size, height, bevel = '', bevelSize] = box
      const detail = [dimensions(size!), bevelSize].filter(Boolean).join(' · ')
      return [`Box_${height}${bevel}`, detail]
    }
    const wall = /^Wall_(\d+)(?:_(.+))?$/.exec(asset.replace(/_+$/, ''))
    if (wall) return [wall[2] ? `Wall_${wall[2]}` : 'Wall', wall[1]!]

    const modular = /^(.*?)_([\dx_]+)$/.exec(asset)
    return modular ? [modular[1]!, dimensions(modular[2]!)] : [asset]
  }
  if (pack.startsWith('MangaKa ')) {
    const variant = /^(.+?)_?(\d+)$/.exec(asset)
    return variant ? [variant[1]!, variant[2]!] : [asset]
  }
  const measured = /^(.+) (\d+)m$/.exec(asset)
  return measured
    ? [measured[1]!, translate('pg.modelName.meters', { value: measured[2]! }, locale)]
    : [asset]
}

export function describeModel(entry: ModelEntry, locale: string): { folder: ModelFolder; label: string } {
  if (builtinMannequins.some((model) => model.id === entry.id)) return { folder: 'characters', label: entry.name }
  const catalogName = modelCatalogName(entry)
  if (catalogName === 'Female' && entry.name === catalogName) return { folder: 'characters', label: getI18n().getFixedT(locale)('stage.modelPicker.femaleModel') }
  if (catalogName === 'Male' && entry.name === catalogName) return { folder: 'characters', label: getI18n().getFixedT(locale)('stage.modelPicker.maleModel') }
  if (!entry.blobId.startsWith('catalog:models/')) return { folder: 'imported', label: entry.name }

  const name = entry.name.replace(/\.(glb|gltf|fbx)$/i, '')
  if (/^[xy] bot$/i.test(name)) return { folder: 'characters', label: name }

  const [pack, asset] = name.split(' - ', 2)
  if (!pack || !asset) return { folder: 'props', label: name }
  const [term, detail] = catalogNameParts(pack, asset, locale)
  const key = `pg.modelName.${term}`
  const shortName = translate(key, undefined, locale)
  let label = asset.replace(/_+/g, ' ')
  if (shortName !== key) {
    label = detail ? translate('pg.modelName.withDetail', { name: shortName, detail }, locale) : shortName
  }
  return { folder: catalogFolder(pack, asset), label }
}
