import { describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/screenplay-core'
import {
  DEFAULT_FORMAT_CONFIG,
  deriveSceneNumber,
  renderEpisodeText,
  renderSceneHeading,
  useScriptFormatConfig,
} from '../index.js'
import type { SceneHeadingAttrs } from '@dreamloom/screenplay-core'

const heading = (overrides: Partial<SceneHeadingAttrs> = {}): SceneHeadingAttrs => ({
  blockId: 'block_001',
  sceneId: 'scene_001',
  intExt: 'INT',
  locationId: 'location_001',
  timeOfDay: '夜',
  status: 'draft',
  ...overrides,
})

describe('deriveSceneNumber', () => {
  it('numbers scenes sequentially from the start number', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, startSceneNumber: 3 }
    expect(deriveSceneNumber(null, { intExt: 'INT', locationId: 'location_001' }, 0, config)).toBe(3)
    expect(
      deriveSceneNumber(
        { intExt: 'INT', locationId: 'location_001' },
        { intExt: 'EXT', locationId: 'location_002' },
        1,
        config,
      ),
    ).toBe(4)
  })

  it('returns null for a continuous scene when skipIO is on', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, skipIO: true }
    const previous = { intExt: 'INT' as const, locationId: 'location_001' }
    expect(deriveSceneNumber(previous, previous, 1, config)).toBeNull()
  })

  it('ignores skipIO when the I/O or location changes', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, skipIO: true }
    const previous = { intExt: 'INT' as const, locationId: 'location_001' }
    expect(
      deriveSceneNumber(previous, { intExt: 'EXT', locationId: 'location_001' }, 1, config),
    ).toBe(2)
  })
})

describe('renderSceneHeading', () => {
  it('renders decimal numbers for hollywood', () => {
    expect(renderSceneHeading(heading(), 'hollywood', DEFAULT_FORMAT_CONFIG, 1)).toBe(
      '1. INT. location_001 - 夜',
    )
  })

  it('renders asian numbering style', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, numberingStyle: 'asian' as const }
    expect(renderSceneHeading(heading(), 'hollywood', config, 2)).toBe('第2场 INT. location_001 - 夜')
  })

  it('places the number on the right when configured', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, sceneNumberPosition: 'right' as const }
    expect(renderSceneHeading(heading(), 'asian', config, 1)).toBe('内景. location_001 - 夜 1.')
  })

  it('omits the number when null and shows omittedText for omitted scenes', () => {
    expect(renderSceneHeading(heading(), 'hollywood', DEFAULT_FORMAT_CONFIG, null)).toBe(
      'INT. location_001 - 夜',
    )
    expect(
      renderSceneHeading(heading({ status: 'omitted' }), 'hollywood', DEFAULT_FORMAT_CONFIG, 1),
    ).toBe('OMITTED')
  })

  it('hides the number when showSceneNumbers is false', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, showSceneNumbers: false }
    expect(renderSceneHeading(heading(), 'hollywood', config, 1)).toBe('INT. location_001 - 夜')
  })

  it('hides the number in minimal mode', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, minimal: true }
    expect(renderSceneHeading(heading(), 'hollywood', config, 1)).toBe('INT. location_001 - 夜')
  })
})

describe('renderEpisodeText', () => {
  it('renders a plain-text screenplay with numbered headings', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const episode = session.exportSnapshot().episodes.episode_001!
    const text = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG)
    expect(text).toContain('1. INT. location_001 - 夜')
    expect(text).toContain('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')
  })
})

describe('useScriptFormatConfig', () => {
  it('returns the session config', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const { result } = renderHook(() => useScriptFormatConfig(session))
    expect(result.current).toEqual(DEFAULT_FORMAT_CONFIG)
  })
})
