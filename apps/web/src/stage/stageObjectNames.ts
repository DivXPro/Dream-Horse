import { onChange, types, type IProject, type ISheet } from '@dreamerbird/core'
import { getStudio } from '@dreamerbird/studio/camera-studio'
import { useEffect } from 'react'

const registryKey = 'DreamLoom/Object Names'

function sceneSheet(project: IProject): ISheet {
  return project.sheet('Scene')
}

function nameRegistry(sheet: ISheet) {
  return sheet.object(registryKey, { names: types.string('{}') }, { hideFromOutline: true })
}

function parseNames(value: string): Map<string, string> {
  try {
    const names: unknown = JSON.parse(value)
    if (names && typeof names === 'object' && !Array.isArray(names)) {
      return new Map(Object.entries(names).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    }
  } catch {
    // A malformed name registry behaves like an empty one.
  }
  return new Map()
}

function addressKey(sheet: ISheet, objectKey: string) {
  const { projectId, sheetId, sheetInstanceId } = sheet.address
  return JSON.stringify({ projectId, sheetId, sheetInstanceId, objectKey })
}

export function readStageObjectNames(project: IProject | undefined) {
  return project ? parseNames(nameRegistry(sceneSheet(project)).value.names) : new Map<string, string>()
}

export function setStageObjectName(project: IProject, objectKey: string, name: string) {
  const sheet = sceneSheet(project)
  const registry = nameRegistry(sheet)
  const names = parseNames(registry.value.names)
  names.set(objectKey, name)
  // Use the same display-name editor as the outline. The hidden registry also saves the names with the scene.
  getStudio().transaction(({ set, stateEditors }) => {
    stateEditors.studio.historic.projects.stateByProjectId.outline.setObjectDisplayName({
      projectId: sheet.address.projectId, addressKey: addressKey(sheet, objectKey), name,
    })
    set(registry.props.names, JSON.stringify(Object.fromEntries(names)))
  })
}

function bindStageObjectNames(project: IProject) {
  const sheet = sceneSheet(project)
  const registry = nameRegistry(sheet)
  const names = parseNames(registry.value.names)
  const { projectId, sheetId, sheetInstanceId } = sheet.address
  const studio = getStudio()
  if (names.size > 0) {
    studio.transaction(({ stateEditors }) => {
      const outline = stateEditors.studio.historic.projects.stateByProjectId.outline
      for (const [objectKey, name] of names) {
        outline.setObjectDisplayName({ projectId, addressKey: addressKey(sheet, objectKey), name })
      }
    }, false)
  }

  // The version-matched Studio adapter exposes the full native store at runtime.
  type NamePointer = Parameters<typeof onChange>[0]
  const { atomP } = studio as typeof studio & { atomP: { historic: { projects: {
    stateByProjectId: Record<string, { outlineNamesByObjectAddress: NamePointer }>
  } } } }
  return onChange(atomP.historic.projects.stateByProjectId[projectId]!.outlineNamesByObjectAddress, (value) => {
    const entries = value && typeof value === 'object' ? Object.entries(value) : []
    const current = new Map<string, string>()
    for (const [key, name] of entries) {
      const address = JSON.parse(key) as { projectId: string; sheetId: string; sheetInstanceId: string; objectKey: string }
      if (address.projectId === projectId && address.sheetId === sheetId && address.sheetInstanceId === sheetInstanceId && typeof name === 'string') {
        current.set(address.objectKey, name)
      }
    }
    const saved = parseNames(registry.value.names)
    if (current.size === saved.size && [...current].every(([key, name]) => saved.get(key) === name)) return
    studio.transaction(({ set }) => set(registry.props.names, JSON.stringify(Object.fromEntries(current))), false)
  })
}

export function useStageObjectNames(project: IProject | undefined) {
  useEffect(() => project ? bindStageObjectNames(project) : undefined, [project])
}
