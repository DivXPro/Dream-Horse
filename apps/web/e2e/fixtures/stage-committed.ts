// Loaded by Vite in the tested page. Read the Workbench project itself to
// distinguish a rendered editor update from a position form update alone.
import { getWorkbench } from '@workbench-runtime'
import type { ObjectAddressKey, ProjectId, SheetId } from '@dreamerbird/core'

export function boxPosition(id: string) {
  const state = getWorkbench()._store.getCommittedProjectState(`stage:${id}` as ProjectId)
  return state?.sheetsById['Scene' as SheetId]?.staticOverrides.byObject['Box' as ObjectAddressKey]?.position
}
