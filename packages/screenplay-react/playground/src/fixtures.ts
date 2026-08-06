import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/screenplay-core'
import type { WorkspaceSnapshot, WorkspaceSession } from '@dreamloom/screenplay-core'

/** Fixed feature-film fixture shared with unit tests and the Web app. */
export function createFixtureSession(): WorkspaceSession {
  return createWorkspaceSession(seedFeatureFilm())
}

/** Feature-film fixture bound to a named workspace (e.g. for persistence). */
export function createNamedFixtureSession(workspaceId: string): WorkspaceSession {
  return createWorkspaceSession({ ...seedFeatureFilm(), workspaceId })
}

/** A blank workspace with one empty action block to type into. */
export function createBlankSnapshot(): WorkspaceSnapshot {
  return {
    workspaceId: 'workspace_blank',
    episodes: {
      episode_001: {
        episodeId: 'episode_001',
        title: '空白剧本',
        blocks: [{ type: 'action', blockId: 'block_001', text: '' }],
      },
    },
    entities: { characters: {}, locations: {}, props: {} },
  }
}
