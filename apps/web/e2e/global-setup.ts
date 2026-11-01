import {
  attachPersistence,
  createHttpDramaStore,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { registerStageSourceDrama } from './fixtures/stage-fixtures'

const apiBase = 'http://127.0.0.1:8787/api'
const dramaId = 'dreamloom'

export default async function globalSetup() {
  await registerStageSourceDrama()
  const store = createHttpDramaStore(apiBase, dramaId, fetch)
  const session = createDramaSession({ ...seedFeatureFilm(), dramaId })
  await attachPersistence(session, store).flush()

  const entities = seedFeatureFilmEntities()
  for (const [kind, values] of [
    ['characters', Object.values(entities.characters)],
    ['locations', Object.values(entities.locations)],
  ] as const) {
    for (const value of values) {
      const response = await fetch(`${apiBase}/dramas/${dramaId}/${kind}/${value.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(value),
      })
      if (!response.ok) throw new Error(`E2E seed failed for ${kind}/${value.id}: ${response.status}`)
    }
  }
}
