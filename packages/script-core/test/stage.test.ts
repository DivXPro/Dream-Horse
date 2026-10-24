import { describe, expect, test } from 'vitest'
import {
  collectStageLibraryReferences,
  remapStageLibraryReferences,
} from '../src/stage.js'

describe('stage library references', () => {
  test('finds exact IDs in persisted objects and keyframe values', () => {
    const state = {
      sheets: { Scene: { staticOverrides: { animation: 'model_old' } } },
      tracks: [{ value: 'anim_old' }, { value: 'prefix_model_old' }],
      placements: '[{"libraryEntryId":"model_old"}]',
      pose: '{"kind":"lib","id":"anim_old"}',
    }
    expect([...collectStageLibraryReferences(state, ['model_old', 'anim_old'])].sort())
      .toEqual(['anim_old', 'model_old'])
  })

  test('remaps objects and JSON-encoded registry/pose strings without partial replacement', () => {
    const original = {
      nested: ['model_old', 'prefix_model_old', 4],
      placements: '[{"libraryEntryId":"model_old"}]',
    }
    const next = remapStageLibraryReferences(original, new Map([['model_old', 'model_new']]))
    expect(next).toEqual({
      nested: ['model_new', 'prefix_model_old', 4],
      placements: '[{"libraryEntryId":"model_new"}]',
    })
    expect(next).not.toBe(original)
    expect(original.nested[0]).toBe('model_old')
  })
})
