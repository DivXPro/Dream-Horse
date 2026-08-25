import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, test } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useHashRoute } from './router.js'

beforeEach(() => {
  location.hash = ''
})

describe('useHashRoute', () => {
  test('bare #/script has no episodeId', () => {
    location.hash = '#/script'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'script' })
  })

  test('#/script/<id> parses the episodeId', () => {
    location.hash = '#/script/episode_001'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'script', episodeId: 'episode_001' })
  })

  test('#/script/<id>/<sceneId> parses both segments', () => {
    location.hash = '#/script/episode_001/scene_003'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'script',
      episodeId: 'episode_001',
      sceneId: 'scene_003',
    })
  })

  test('navigate with a sceneId writes the two-segment hash', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate('script', 'episode_abc', 'scene_xyz'))
    expect(location.hash).toBe('#/script/episode_abc/scene_xyz')
    expect(result.current.route).toEqual({
      name: 'script',
      episodeId: 'episode_abc',
      sceneId: 'scene_xyz',
    })
  })

  test('navigate without a sceneId drops the scene segment', () => {
    location.hash = '#/script/episode_abc/scene_xyz'
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate('script', 'episode_abc'))
    expect(location.hash).toBe('#/script/episode_abc')
    expect(result.current.route).toEqual({ name: 'script', episodeId: 'episode_abc' })
  })

  test('navigate with an episodeId writes the parameterized hash', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate('script', 'episode_abc'))
    expect(location.hash).toBe('#/script/episode_abc')
    expect(result.current.route).toEqual({ name: 'script', episodeId: 'episode_abc' })
  })

  test('navigate without an episodeId writes the bare hash', () => {
    location.hash = '#/script/episode_abc'
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate('characters'))
    expect(location.hash).toBe('#/characters')
  })
})
