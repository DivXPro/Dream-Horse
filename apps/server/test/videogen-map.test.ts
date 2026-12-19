import { describe, expect, test } from 'vitest'
import {
  clampDuration,
  HAPPYWAN_RESOLUTIONS,
  KLING_45_RESOLUTIONS,
  KLING_VIDEO_RESOLUTIONS,
  mapResolution,
  MINIMAX_VIDEO_RESOLUTIONS,
  nearestAspectRatio,
  PIXVERSE_RESOLUTIONS,
  SEEDANCE_26_RESOLUTIONS,
  SEEDANCE_DRAFT_RESOLUTIONS,
  SEEDANCE_RESOLUTIONS,
  nearestDuration,
} from '../src/videogen/map.js'

describe('clampDuration', () => {
  test('clamps into the inclusive range', () => {
    expect(clampDuration(1, [4, 15])).toBe(4)
    expect(clampDuration(30, [4, 15])).toBe(15)
    expect(clampDuration(7, [4, 15])).toBe(7)
  })

  test('rounds fractional seconds', () => {
    expect(clampDuration(5.6, [3, 15])).toBe(6)
  })
})

describe('nearestDuration', () => {
  test('snaps to a discrete set', () => {
    expect(nearestDuration(3, [4, 6, 8])).toBe(4)
    expect(nearestDuration(5, [4, 6, 8])).toBe(6)
    expect(nearestDuration(7, [4, 6, 8])).toBe(8) // tie → higher
    expect(nearestDuration(8, [4, 6, 8])).toBe(8)
    expect(nearestDuration(60, [4, 6, 8])).toBe(8)
  })
})

describe('nearestAspectRatio', () => {
  test('picks the closest allowed ratio by log distance', () => {
    expect(nearestAspectRatio('16:9', ['16:9', '9:16', '1:1'])).toBe('16:9')
    expect(nearestAspectRatio('21:9', ['16:9', '9:16', '1:1'])).toBe('16:9')
    expect(nearestAspectRatio('3:4', ['16:9', '9:16', '1:1'])).toBe('9:16')
    expect(nearestAspectRatio('1:1', ['16:9', '9:16', '1:1'])).toBe('1:1')
    expect(nearestAspectRatio('9:16', ['16:9', '9:16', '1:1'])).toBe('9:16')
  })
})

describe('resolution mapping', () => {
  test('kling 4.0 maps to 720p/1080p', () => {
    expect(mapResolution('480p', KLING_VIDEO_RESOLUTIONS)).toBe('720p')
    expect(mapResolution('720p', KLING_VIDEO_RESOLUTIONS)).toBe('720p')
    expect(mapResolution('1080p', KLING_VIDEO_RESOLUTIONS)).toBe('1080p')
    expect(mapResolution('4k', KLING_VIDEO_RESOLUTIONS)).toBe('1080p')
  })

  test('seedance 2.5 supports 4k', () => {
    expect(mapResolution('480p', SEEDANCE_RESOLUTIONS)).toBe('480p')
    expect(mapResolution('720p', SEEDANCE_RESOLUTIONS)).toBe('720p')
    expect(mapResolution('1080p', SEEDANCE_RESOLUTIONS)).toBe('1080p')
    expect(mapResolution('4k', SEEDANCE_RESOLUTIONS)).toBe('4k')
  })

  test('seedance 2.5 draft is fixed at 480p', () => {
    expect(mapResolution('480p', SEEDANCE_DRAFT_RESOLUTIONS)).toBe('480p')
    expect(mapResolution('720p', SEEDANCE_DRAFT_RESOLUTIONS)).toBe('480p')
    expect(mapResolution('1080p', SEEDANCE_DRAFT_RESOLUTIONS)).toBe('480p')
    expect(mapResolution('4k', SEEDANCE_DRAFT_RESOLUTIONS)).toBe('480p')
  })

  test('minimax maps 1080p/4k up to 2K', () => {
    expect(mapResolution('480p', MINIMAX_VIDEO_RESOLUTIONS)).toBe('480P')
    expect(mapResolution('720p', MINIMAX_VIDEO_RESOLUTIONS)).toBe('768P')
    expect(mapResolution('1080p', MINIMAX_VIDEO_RESOLUTIONS)).toBe('2K')
    expect(mapResolution('4k', MINIMAX_VIDEO_RESOLUTIONS)).toBe('2K')
  })

  test('unknown keys pass through unchanged', () => {
    expect(mapResolution('480p', {})).toBe('480p')
  })

  test('new providers map their resolution vocabularies', () => {
    expect(mapResolution('480p', SEEDANCE_26_RESOLUTIONS)).toBe('720p')
    expect(mapResolution('4k', SEEDANCE_26_RESOLUTIONS)).toBe('4k')
    expect(mapResolution('480p', KLING_45_RESOLUTIONS)).toBe('480p')
    expect(mapResolution('720p', KLING_45_RESOLUTIONS)).toBe('1080p')
    expect(mapResolution('768p', HAPPYWAN_RESOLUTIONS)).toBe('720P')
    expect(mapResolution('4k', HAPPYWAN_RESOLUTIONS)).toBe('4K')
    expect(mapResolution('768p', PIXVERSE_RESOLUTIONS)).toBe('720p')
    expect(mapResolution('4k', PIXVERSE_RESOLUTIONS)).toBe('2k')
  })
})
