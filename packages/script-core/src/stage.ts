import { z } from 'zod'

const sceneName = z.string().trim().min(1).max(120)
const sceneTarget = z.object({
  expectedName: sceneName,
  expectedRevision: z.number().int().positive(),
}).strict()

export const stageCatalogChange = z.discriminatedUnion('action', [
  sceneTarget.extend({ action: z.literal('rename'), name: sceneName }),
  sceneTarget.extend({ action: z.literal('delete') }),
])
export type StageCatalogChange = z.infer<typeof stageCatalogChange>

export const STAGE_STATE_VERSION = 1 as const
export type StageScope = 'drama' | 'global'
export type StageSceneSummary = {
  id: string
  dramaId: string
  name: string
  scope: StageScope
  sourceSceneId?: string
  coverVersion?: string
  coverLocked?: boolean
  revision: number
  createdAt: number
  updatedAt: number
}
export type StageSceneDocument = StageSceneSummary & {
  state: unknown | null
  stateVersion: typeof STAGE_STATE_VERSION
  libraryEntryIds: string[]
}
export type StageLibraryEntry = {
  id: string
  kind: 'model' | 'pose' | 'animation'
  name: string
  [key: string]: unknown
}
export type StageBlobRef = {
  blobId: string
  role: 'model' | 'animation' | 'thumbnail' | 'texture'
}

function parseJsonContainer(value: string): unknown | undefined {
  const trimmed = value.trim()
  const isArray = trimmed.startsWith('[') && trimmed.endsWith(']')
  const isObject = trimmed.startsWith('{') && trimmed.endsWith('}')
  if (!isArray && !isObject) return undefined
  try {
    return JSON.parse(value) as unknown
  } catch {
    return undefined
  }
}

export function collectStageLibraryReferences(
  value: unknown,
  candidateIds: readonly string[],
): Set<string> {
  const candidates = new Set(candidateIds)
  const found = new Set<string>()
  const visit = (node: unknown): void => {
    if (typeof node === 'string') {
      if (candidates.has(node)) found.add(node)
      const parsed = parseJsonContainer(node)
      if (parsed !== undefined) visit(parsed)
      return
    }
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if (node !== null && typeof node === 'object') {
      Object.values(node).forEach(visit)
    }
  }
  visit(value)
  return found
}

export function remapStageLibraryReferences<T>(
  value: T,
  idMap: ReadonlyMap<string, string>,
): T {
  if (typeof value === 'string') {
    const mapped = idMap.get(value)
    if (mapped !== undefined) return mapped as T
    const parsed = parseJsonContainer(value)
    return (parsed === undefined
      ? value
      : JSON.stringify(remapStageLibraryReferences(parsed, idMap))) as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapStageLibraryReferences(item, idMap)) as T
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        remapStageLibraryReferences(child, idMap),
      ]),
    ) as T
  }
  return value
}
