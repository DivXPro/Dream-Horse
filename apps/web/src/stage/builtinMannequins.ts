import type { ModelEntry } from '@dreamerbird/camera-studio'

export const mannequinRig = 'rig-16a71e249f45355b'
export const legacyMannequinRig = 'rig-79f898d7e6778970'

export const builtinMannequins: ModelEntry[] = [
  {
    id: 'dreamhorse-mannequin-manny-mixamo', kind: 'model', name: 'Manny', rig: mannequinRig,
    blobId: 'dreamhorse-mannequin-manny-mixamo-glb', contentHash: 'bc73c9a8a38b2fab',
    boneCount: 65, vertexCount: 48705, createdAt: 0,
  },
  {
    id: 'dreamhorse-mannequin-quinn-mixamo', kind: 'model', name: 'Quinn', rig: mannequinRig,
    blobId: 'dreamhorse-mannequin-quinn-mixamo-glb', contentHash: 'b1bc2b9f229c30e9',
    boneCount: 65, vertexCount: 45993, createdAt: 0,
  },
]

export const legacyMannequins: ModelEntry[] = [
  {
    id: 'dreamhorse-mannequin-manny', kind: 'model', name: 'Manny', rig: legacyMannequinRig,
    blobId: 'dreamhorse-mannequin-manny-glb', contentHash: '1e16c9d4af58dbb2',
    boneCount: 88, vertexCount: 48705, createdAt: 0,
  },
  {
    id: 'dreamhorse-mannequin-quinn', kind: 'model', name: 'Quinn', rig: legacyMannequinRig,
    blobId: 'dreamhorse-mannequin-quinn-glb', contentHash: 'b13c8fb380fbb236',
    boneCount: 88, vertexCount: 45993, createdAt: 0,
  },
]

export function isRetiredBuiltinBot(entry: { kind: string; blobId?: string }): boolean {
  return entry.kind === 'model'
    && (entry.blobId === 'catalog:models/X Bot.glb' || entry.blobId === 'catalog:models/Y Bot.glb')
}

export function mannequinBlobUrl(blobId: string): string | undefined {
  const model = [...builtinMannequins, ...legacyMannequins].find((entry) => entry.blobId === blobId)
  return model ? `/mannequins/${model.name.toLowerCase()}${model.rig === mannequinRig ? '-mixamo' : ''}.glb` : undefined
}
