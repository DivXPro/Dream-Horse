import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useHashRoute } from './router.js'

const WS = 'script_abc'

beforeEach(() => {
  location.hash = ''
})

describe('useHashRoute', () => {
  test('root and all scripts are catalog routes without a Portal prefix', () => {
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'home' })
    act(() => result.current.navigate({ name: 'scripts' }))
    expect(location.hash).toBe('#/scripts')
    expect(result.current.route).toEqual({ name: 'scripts' })
  })

  test('workspace editing routes include an explicit workspace ID', () => {
    location.hash = `#/scripts/${WS}/episodes/episode_001/scene_003?view=paged`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'script',
      workspaceId: WS,
      episodeId: 'episode_001',
      sceneId: 'scene_003',
      view: 'paged',
    })
    act(() => result.current.navigate({ name: 'characters' }))
    expect(location.hash).toBe(`#/scripts/${WS}/characters`)
  })

  test('a workspace root is an explicit writing route; missing IDs go to the catalog', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate({ name: 'script' }))
    expect(location.hash).toBe('#/scripts')
    act(() => result.current.navigate({ name: 'script', workspaceId: WS }))
    expect(location.hash).toBe(`#/scripts/${WS}`)
    expect(result.current.route).toEqual({ name: 'script', workspaceId: WS })
  })
})

describe('workspace module routes', () => {
  test('storyboard and production keep the workspace ID', () => {
    location.hash = `#/scripts/${WS}/storyboard/episode_001/canvas/scene_001`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'storyboard',
      workspaceId: WS,
      episodeId: 'episode_001',
      tab: 'canvas',
      sceneId: 'scene_001',
    })
    act(() => result.current.navigate({ name: 'production', episodeId: 'episode_001' }))
    expect(location.hash).toBe(`#/scripts/${WS}/production/episode_001`)
  })

  test('worldview parses and keeps workspace ID when navigating from another module', () => {
    location.hash = `#/scripts/${WS}/worldview`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'worldview', workspaceId: WS })
    act(() => result.current.navigate({ name: 'characters' }))
    expect(location.hash).toBe(`#/scripts/${WS}/characters`)
    act(() => result.current.navigate({ name: 'worldview' }))
    expect(location.hash).toBe(`#/scripts/${WS}/worldview`)
  })
})
