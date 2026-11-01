import {
  createMemoryEntityDictionary,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type {
  EntityDictionary,
  DramaSnapshot,
  DramaSession,
} from '@dreamloom/script-core'

/** Fixed feature-film fixture shared with unit tests and the Web app. */
export function createFixtureSession(): DramaSession {
  return createDramaSession(seedFeatureFilm())
}

/** Feature-film fixture bound to a named drama (e.g. for persistence). */
export function createNamedFixtureSession(dramaId: string): DramaSession {
  return createDramaSession({ ...seedFeatureFilm(), dramaId })
}

/** A blank drama with one empty action block to type into. */
export function createBlankSnapshot(): DramaSnapshot {
  return {
    dramaId: 'drama_blank',
    episodes: {
      episode_001: {
        episodeId: 'episode_001',
        title: '空白剧本',
        blocks: [{ type: 'action', blockId: 'block_001', text: '' }],
      },
    },
  }
}

/** Feature-film entity dictionary backing the fixture scenarios. */
export function createFixtureDictionary(): EntityDictionary {
  const seed = seedFeatureFilmEntities()
  // Enriched profile so the hover character card has something to show.
  seed.characters['character_001'] = {
    ...seed.characters['character_001']!,
    bio: '旧货码头的线人，身手利落，话不多。',
    age: 27,
    gender: 'male',
    occupation: '线人',
  }
  return createMemoryEntityDictionary(seed)
}

/** Empty entity dictionary for blank scenarios. */
export function createBlankDictionary(): EntityDictionary {
  return createMemoryEntityDictionary()
}
