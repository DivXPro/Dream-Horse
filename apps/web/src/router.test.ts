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
    act(() =>
      result.current.navigate({ name: 'script', episodeId: 'episode_abc', sceneId: 'scene_xyz' }),
    )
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
    act(() => result.current.navigate({ name: 'script', episodeId: 'episode_abc' }))
    expect(location.hash).toBe('#/script/episode_abc')
    expect(result.current.route).toEqual({ name: 'script', episodeId: 'episode_abc' })
  })

  test('navigate with an episodeId writes the parameterized hash', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate({ name: 'script', episodeId: 'episode_abc' }))
    expect(location.hash).toBe('#/script/episode_abc')
    expect(result.current.route).toEqual({ name: 'script', episodeId: 'episode_abc' })
  })

  test('navigate without an episodeId writes the bare hash', () => {
    location.hash = '#/script/episode_abc'
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate({ name: 'characters' }))
    expect(location.hash).toBe('#/characters')
  })
})

describe('storyboard routes', () => {
  test('#/storyboard/<id> defaults to the board tab', () => {
    location.hash = '#/storyboard/episode_001'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'storyboard',
      episodeId: 'episode_001',
      tab: 'board',
    })
  })

  test('#/storyboard/<id>/table parses the tab', () => {
    location.hash = '#/storyboard/episode_001/table'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'storyboard',
      episodeId: 'episode_001',
      tab: 'table',
    })
  })

  test('#/storyboard/<id>/canvas/<sceneId> parses tab and scene', () => {
    location.hash = '#/storyboard/episode_001/canvas/scene_002'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'storyboard',
      episodeId: 'episode_001',
      tab: 'canvas',
      sceneId: 'scene_002',
    })
  })

  test('an unknown tab segment falls back to board', () => {
    location.hash = '#/storyboard/episode_001/xyz'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'storyboard',
      episodeId: 'episode_001',
      tab: 'board',
    })
  })

  test('a scene segment is only kept for the canvas tab', () => {
    location.hash = '#/storyboard/episode_001/table/scene_002'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'storyboard',
      episodeId: 'episode_001',
      tab: 'table',
    })
  })

  test('navigate to a storyboard tab writes the parameterized hash', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate({ name: 'storyboard', episodeId: 'episode_abc', tab: 'table' }))
    expect(location.hash).toBe('#/storyboard/episode_abc/table')
    expect(result.current.route).toEqual({
      name: 'storyboard',
      episodeId: 'episode_abc',
      tab: 'table',
    })
  })

  test('navigate to the canvas with a scene writes the three-segment hash', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() =>
      result.current.navigate({
        name: 'storyboard',
        episodeId: 'episode_abc',
        tab: 'canvas',
        sceneId: 'scene_xyz',
      }),
    )
    expect(location.hash).toBe('#/storyboard/episode_abc/canvas/scene_xyz')
  })

  test('navigate to a non-canvas tab drops the scene segment', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() =>
      result.current.navigate({
        name: 'storyboard',
        episodeId: 'episode_abc',
        tab: 'board',
        sceneId: 'scene_xyz',
      }),
    )
    expect(location.hash).toBe('#/storyboard/episode_abc/board')
  })

  test('navigate to storyboard without a tab defaults to board', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate({ name: 'storyboard', episodeId: 'episode_abc' }))
    expect(location.hash).toBe('#/storyboard/episode_abc/board')
  })

  test('navigate to storyboard without an episodeId writes the bare hash', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate({ name: 'storyboard' }))
    expect(location.hash).toBe('#/storyboard')
  })
})

describe('production routes', () => {
  test('#/production/<episodeId> parses without a sceneId', () => {
    location.hash = '#/production/episode_001'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'production', episodeId: 'episode_001' })
  })

  test('#/production/<episodeId>/<sceneId> parses both segments', () => {
    location.hash = '#/production/episode_001/scene_002'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'production',
      episodeId: 'episode_001',
      sceneId: 'scene_002',
    })
  })

  test('navigate with a sceneId writes the two-segment hash', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() =>
      result.current.navigate({
        name: 'production',
        episodeId: 'episode_abc',
        sceneId: 'scene_xyz',
      }),
    )
    expect(location.hash).toBe('#/production/episode_abc/scene_xyz')
  })

  test('navigate without a sceneId drops the scene segment', () => {
    location.hash = '#/production/episode_abc/scene_xyz'
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate({ name: 'production', episodeId: 'episode_abc' }))
    expect(location.hash).toBe('#/production/episode_abc')
  })
})
