import { describe, expect, test } from 'vitest'
import { selectSubjectImages } from '../src/videogen/subjects.js'

describe('selectSubjectImages', () => {
  test('uses the portrait as frontal and the three-view sheet as the only refer image', () => {
    expect(selectSubjectImages({
      avatarAssetId: 'avatar',
      lookAssets: [
        { assetId: 'legacy-styling', role: 'reference', sortOrder: 0 },
        { assetId: 'three-view', role: 'three_view', sortOrder: 1 },
      ],
    })).toEqual({
      ok: true,
      frontalAssetId: 'avatar',
      referAssetIds: ['three-view'],
    })
  })

  test('does not fall back to legacy styling images when the three-view sheet is missing', () => {
    expect(selectSubjectImages({
      avatarAssetId: 'avatar',
      lookAssets: [{ assetId: 'legacy-styling', role: 'reference', sortOrder: 0 }],
    })).toEqual({ ok: false, reason: 'needs_two_images' })
  })

  test('requires both the portrait and the three-view sheet', () => {
    expect(selectSubjectImages({
      lookAssets: [{ assetId: 'three-view', role: 'three_view', sortOrder: 0 }],
    })).toEqual({ ok: false, reason: 'needs_two_images' })
  })

  test('reports no_images only when neither required source exists', () => {
    expect(selectSubjectImages({
      lookAssets: [{ assetId: 'frontal-only', role: 'frontal', sortOrder: 0 }],
    })).toEqual({ ok: false, reason: 'no_images' })
  })
})
