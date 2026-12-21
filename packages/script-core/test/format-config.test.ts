import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FORMAT_CONFIG,
  createDramaSession,
  seedFeatureFilm,
} from '../src/index.js'

describe('format config', () => {
  it('defaults to scene numbers on, decimal style, start 1', () => {
    const session = createDramaSession(seedFeatureFilm())
    expect(session.getFormatConfig()).toEqual(DEFAULT_FORMAT_CONFIG)
  })

  it('persists a custom config without touching the semantic episodes', () => {
    const session = createDramaSession(seedFeatureFilm())
    const before = session.exportSnapshot().episodes

    session.setFormatConfig({
      showSceneNumbers: false,
      numberingStyle: 'asian',
      startSceneNumber: 3,
      skipIO: true,
      sceneNumberPosition: 'right',
      omittedText: '删节',
      minimal: true,
    })

    expect(session.getFormatConfig()).toEqual({
      showSceneNumbers: false,
      numberingStyle: 'asian',
      startSceneNumber: 3,
      skipIO: true,
      sceneNumberPosition: 'right',
      omittedText: '删节',
      minimal: true,
    })
    expect(session.exportSnapshot().episodes).toEqual(before)
  })

  it('round-trips through export/import updates', () => {
    const source = createDramaSession(seedFeatureFilm())
    source.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, minimal: true })
    const replica = createDramaSession(seedFeatureFilm())
    replica.importUpdate(source.exportUpdate())
    expect(replica.getFormatConfig().minimal).toBe(true)
  })
})
