import {
  attachPersistence,
  createHttpWorkspaceStore,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { registerStageSourceWorkspace } from './fixtures/stage-fixtures'

const apiBase = 'http://127.0.0.1:8787/api'
const workspaceId = 'workspace_dreamloom'

export default async function globalSetup() {
  await registerStageSourceWorkspace()
  const store = createHttpWorkspaceStore(apiBase, workspaceId, fetch)
  const session = createWorkspaceSession({ ...seedFeatureFilm(), workspaceId })
  await attachPersistence(session, store).flush()

  const entities = seedFeatureFilmEntities()
  for (const [kind, values] of [
    ['characters', Object.values(entities.characters)],
    ['locations', Object.values(entities.locations)],
  ] as const) {
    for (const value of values) {
      const response = await fetch(`${apiBase}/workspaces/${workspaceId}/${kind}/${value.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(value),
      })
      if (!response.ok) throw new Error(`E2E seed failed for ${kind}/${value.id}: ${response.status}`)
    }
  }
}
