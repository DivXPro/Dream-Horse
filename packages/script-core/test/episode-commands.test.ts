import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import {
  CommandError,
  createEpisode,
  createMemoryEntityDictionary,
  createWorkspaceSession,
  deleteEpisode,
  exportWorkspaceSnapshot,
  renameEpisode,
  seedFeatureFilm,
} from '../src/index.js'
import type { EpisodeId } from '../src/index.js'

describe('episode commands', () => {
  it('creates an episode with one blank scene and one blank action block', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const episodeId = createEpisode(session, { title: '第 2 集' })

    expect(session.getEpisodeIds()).toContain(episodeId)
    expect(session.getEpisodeTitle(episodeId)).toBe('第 2 集')

    const blocks = session.getEpisodeBlocks(episodeId)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toMatchObject({
      type: 'sceneHeading',
      intExt: 'INT',
      locationId: null,
      timeOfDay: '',
      status: 'draft',
      text: '',
    })
    expect(blocks[1]).toMatchObject({ type: 'action', text: '' })

    // 投影合法：恰好 1 个空场。
    const dictionary = createMemoryEntityDictionary()
    const projection = session.getEpisodeProjection(dictionary, episodeId)
    expect(projection.scenes).toHaveLength(1)
  })

  it('rejects a blank title on create', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    expect(() => createEpisode(session, { title: '  ' })).toThrowError(CommandError)
    expect(session.getEpisodeIds()).toHaveLength(1)
  })

  it('getEpisodeIds returns ids in sorted order regardless of Loro key order', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    createEpisode(session, { title: '第 2 集' })
    const ids = session.getEpisodeIds()
    expect(ids).toEqual([...ids].sort())
    expect(ids[0]).toBe('episode_001' as EpisodeId)
  })

  it('renames an episode', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    renameEpisode(session, { episodeId: 'episode_001' as EpisodeId, title: '暗河·上' })
    expect(session.getEpisodeTitle('episode_001' as EpisodeId)).toBe('暗河·上')
  })

  it('rejects renaming a missing episode or a blank title', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    expect(() =>
      renameEpisode(session, { episodeId: 'episode_404' as EpisodeId, title: 'x' }),
    ).toThrowError(CommandError)
    expect(() =>
      renameEpisode(session, { episodeId: 'episode_001' as EpisodeId, title: '' }),
    ).toThrowError(CommandError)
  })

  it('deletes an episode with its blocks; snapshot no longer contains it', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const doomed = createEpisode(session, { title: '第 2 集' })
    expect(session.getEpisodeIds()).toHaveLength(2)

    deleteEpisode(session, { episodeId: doomed })
    expect(session.getEpisodeIds()).toEqual(['episode_001'])
    expect(session.getEpisodeBlocks(doomed)).toEqual([])
    const snapshot = exportWorkspaceSnapshot(session)
    expect(Object.keys(snapshot.episodes)).toEqual(['episode_001'])
  })

  it('rejects deleting a missing episode and the last episode', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    expect(() => deleteEpisode(session, { episodeId: 'episode_404' as EpisodeId })).toThrowError(
      CommandError,
    )
    expect(() =>
      deleteEpisode(session, { episodeId: 'episode_001' as EpisodeId }),
    ).toThrowError(/last episode/)
    expect(session.getEpisodeIds()).toEqual(['episode_001'])
  })

  it('a created episode survives a snapshot export/re-seed roundtrip', () => {
    const original = createWorkspaceSession(seedFeatureFilm())
    const episodeId = createEpisode(original, { title: '第 2 集' })
    const restored = createWorkspaceSession(exportWorkspaceSnapshot(original))
    expect(restored.getEpisodeTitle(episodeId)).toBe('第 2 集')
    expect(restored.getEpisodeBlocks(episodeId)).toHaveLength(2)
  })
})
