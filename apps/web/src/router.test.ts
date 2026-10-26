import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useHashRoute, workspaceIdFromHash } from './router.js'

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

  test('props parses and keeps workspace ID when navigating from another module', () => {
    location.hash = `#/scripts/${WS}/props`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'props', workspaceId: WS })
    act(() => result.current.navigate({ name: 'characters' }))
    expect(location.hash).toBe(`#/scripts/${WS}/characters`)
    act(() => result.current.navigate({ name: 'props' }))
    expect(location.hash).toBe(`#/scripts/${WS}/props`)
    expect(result.current.route).toEqual({ name: 'props', workspaceId: WS })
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

describe('stage routes', () => {
  test('stage routes preserve exact public URLs', () => {
    location.hash = '#/stage/scene_123'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'stageEditor', sceneId: 'scene_123' })
    act(() => result.current.navigate({ name: 'stageWorkspace', workspaceId: 'w1' }))
    expect(location.hash).toBe('#/workspaces/w1/stage')
    expect(result.current.route).toEqual({ name: 'stageWorkspace', workspaceId: 'w1' })
    act(() => result.current.navigate({ name: 'stageEditor', sceneId: 'scene_123' }))
    expect(location.hash).toBe('#/stage/scene_123')
    act(() => result.current.navigate({ name: 'stageGlobal' }))
    expect(location.hash).toBe('#/stage')
    expect(result.current.route).toEqual({ name: 'stageGlobal' })
  })

  test('stage workspace URLs supply the application workspace and decode IDs', () => {
    expect(workspaceIdFromHash('#/workspaces/workspace%20one/stage')).toBe('workspace one')
    expect(workspaceIdFromHash('#/stage/scene_123')).toBeNull()
    expect(workspaceIdFromHash('#/stage')).toBeNull()
  })
})
