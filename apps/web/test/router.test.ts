import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useHashRoute } from '../src/router.js'

test('script route round-trips the paged view flag', () => {
  location.hash = '#/script/episode_001?view=paged'
  const { result } = renderHook(() => useHashRoute())
  expect(result.current.route).toEqual({ name: 'script', episodeId: 'episode_001', view: 'paged' })

  act(() => {
    result.current.navigate({ name: 'script', episodeId: 'episode_001', view: 'paged' })
  })
  expect(location.hash).toBe('#/script/episode_001?view=paged')
})

test('script route keeps sceneId alongside the paged query', () => {
  location.hash = '#/script/episode_001/scene_002?view=paged'
  const { result } = renderHook(() => useHashRoute())
  expect(result.current.route).toEqual({
    name: 'script',
    episodeId: 'episode_001',
    sceneId: 'scene_002',
    view: 'paged',
  })
})

test('episode-less script route round-trips the paged view flag', () => {
  location.hash = '#/script?view=paged'
  const { result } = renderHook(() => useHashRoute())
  expect(result.current.route).toEqual({ name: 'script', view: 'paged' })

  act(() => {
    result.current.navigate({ name: 'script', view: 'paged' })
  })
  expect(location.hash).toBe('#/script?view=paged')
})
