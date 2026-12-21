import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { buildHash, dramaIdFromHash, parseHash, useHashRoute } from './router.js'

const WS = 'script_abc'

beforeEach(() => {
  location.hash = ''
})

describe('旧路径迁移', () => {
  test('旧布景路径改写为 sets 并保留查询串', () => {
    location.hash = '#/dramas/dreamloom/locations?focus=set_1'
    const { result } = renderHook(() => useHashRoute())
    expect(location.hash).toBe('#/dramas/dreamloom/sets?focus=set_1')
    expect(result.current.route).toEqual({ name: 'sets', dramaId: 'dreamloom' })
  })

  test('旧 #/scripts 路径就地改写为 #/dramas,并保留子路径与查询串', () => {
    location.hash = `#/scripts/${WS}/storyboard/episode_001/board`
    const { result } = renderHook(() => useHashRoute())
    expect(location.hash).toBe(`#/dramas/${WS}/storyboard/episode_001/board`)
    expect(result.current.route).toEqual({
      name: 'storyboard',
      dramaId: WS,
      episodeId: 'episode_001',
      tab: 'board',
    })
  })

  test('旧目录路径与旧查询串同样迁移,dramaIdFromHash 接受旧路径', () => {
    location.hash = '#/scripts?view=paged'
    renderHook(() => useHashRoute())
    expect(location.hash).toBe('#/dramas?view=paged')
    expect(dramaIdFromHash(`#/scripts/${WS}/props`)).toBe(WS)
    expect(dramaIdFromHash(`#/dramas/${WS}/props`)).toBe(WS)
  })

  test('旧 3D 场景入口 #/workspaces/:id/stage 迁移到 #/dramas/:id/stage', () => {
    location.hash = `#/workspaces/${WS}/stage`
    const { result } = renderHook(() => useHashRoute())
    expect(location.hash).toBe(`#/dramas/${WS}/stage`)
    expect(result.current.route).toEqual({ name: 'stageDrama', dramaId: WS })
  })
})

describe('useHashRoute', () => {
  test('画布目录、文件与场景台路由保留各自的标识', () => {
    const canvasId = `canvas-${'a'.repeat(64)}`
    const sceneId = '雪山/日落'
    expect(parseHash('#/canvas')).toEqual({ name: 'canvas' })
    expect(parseHash(`#/canvas/${canvasId}`)).toEqual({ name: 'canvas', canvasId })
    expect(dramaIdFromHash(`#/canvas/${canvasId}`)).toBeNull()
    const stage = { name: 'stageEditor', canvasOrigin: true, canvasId, sceneId } as const
    expect(parseHash(buildHash(stage))).toEqual(stage)
    expect(parseHash('#/canvas/stage/legacy')).toEqual({ name: 'stageEditor', sceneId: 'legacy', canvasOrigin: true })
  })
  test.each([
    { section: 'plugins', extensionId: 'sample' },
    { section: 'skills', extensionId: 'screenwriting' },
  ])('opens $extensionId from a $section detail URL', ({ section, extensionId }) => {
    const hash = `#/customize/${section}/${extensionId}`
    const route = parseHash(hash)
    expect(route).toEqual({ name: 'customize', section, extensionId })
    expect(buildHash(route)).toBe(hash)
    expect(dramaIdFromHash(hash)).toBeNull()
  })

  test('opens an exact component version outside the drama workspace', () => {
    const hash = '#/interaction-workshop/incoming-call-3d/1.1.0'
    const route = parseHash(hash)
    expect(route).toEqual({ name: 'interactionWorkshop', component: { id: 'incoming-call-3d', version: '1.1.0' } })
    expect(buildHash(route)).toBe(hash)
    expect(dramaIdFromHash(hash)).toBeNull()
  })

  test('root and all scripts are catalog routes without a Portal prefix', () => {
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'home' })
    act(() => result.current.navigate({ name: 'dramas' }))
    expect(location.hash).toBe('#/dramas')
    expect(result.current.route).toEqual({ name: 'dramas' })
  })

  test('drama editing routes include an explicit drama ID', () => {
    location.hash = `#/dramas/${WS}/episodes/episode_001/scene_003?view=paged`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'script',
      dramaId: WS,
      episodeId: 'episode_001',
      sceneId: 'scene_003',
      view: 'paged',
    })
    act(() => result.current.navigate({ name: 'characters' }))
    expect(location.hash).toBe(`#/dramas/${WS}/characters`)
  })

  test('script navigation stays an explicit drama route', () => {
    const { result } = renderHook(() => useHashRoute())
    act(() => result.current.navigate({ name: 'script' }))
    expect(location.hash).toBe('#/dramas')
    act(() => result.current.navigate({ name: 'script', dramaId: WS }))
    expect(location.hash).toBe(`#/dramas/${WS}/script`)
    expect(result.current.route).toEqual({ name: 'script', dramaId: WS })
  })

  test('a bare drama route opens the script workspace; start stays explicit', () => {
    location.hash = `#/dramas/${WS}`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'script', dramaId: WS })

    act(() => result.current.navigate({ name: 'start', dramaId: WS }))
    expect(location.hash).toBe(`#/dramas/${WS}/start`)
    expect(result.current.route).toEqual({ name: 'start', dramaId: WS })
  })
})

describe('drama module routes', () => {
  test('storyboard and production keep the drama ID', () => {
    location.hash = `#/dramas/${WS}/storyboard/episode_001/canvas/scene_001`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({
      name: 'storyboard',
      dramaId: WS,
      episodeId: 'episode_001',
      tab: 'canvas',
      sceneId: 'scene_001',
    })
    act(() => result.current.navigate({ name: 'production', episodeId: 'episode_001' }))
    expect(location.hash).toBe(`#/dramas/${WS}/production/episode_001`)
  })

  test('props parses and keeps drama ID when navigating from another module', () => {
    location.hash = `#/dramas/${WS}/props`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'props', dramaId: WS })
    act(() => result.current.navigate({ name: 'characters' }))
    expect(location.hash).toBe(`#/dramas/${WS}/characters`)
    act(() => result.current.navigate({ name: 'props' }))
    expect(location.hash).toBe(`#/dramas/${WS}/props`)
    expect(result.current.route).toEqual({ name: 'props', dramaId: WS })
  })

  test('worldbuilding parses and keeps drama ID when navigating from another module', () => {
    location.hash = `#/dramas/${WS}/worldbuilding`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'worldbuilding', dramaId: WS })
    act(() => result.current.navigate({ name: 'characters' }))
    expect(location.hash).toBe(`#/dramas/${WS}/characters`)
    act(() => result.current.navigate({ name: 'worldbuilding' }))
    expect(location.hash).toBe(`#/dramas/${WS}/worldbuilding`)
  })

  test('legacy worldview hashes resolve to worldbuilding', () => {
    location.hash = `#/dramas/${WS}/worldview`
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'worldbuilding', dramaId: WS })
    expect(location.hash).toBe(`#/dramas/${WS}/worldbuilding`)
  })
})

describe('interactive storyboard routes', () => {
  const nodeRef = { flowId: 'warehouse / night', nodeId: 'door?+1' }

  test('builds a node storyboard link that can be opened directly', () => {
    const hash = '#/dramas/film%20game/storyboard?flow=warehouse+%2F+night&node=door%3F%2B1'
    const route = { name: 'storyboard', dramaId: 'film game', nodeRef } as const
    expect(buildHash(route)).toBe(hash)
    expect(parseHash(hash)).toEqual(route)
    expect(dramaIdFromHash(hash)).toBe('film game')
  })

  test('round-trips the storyboard tab with the selected video node', () => {
    const route = { name: 'storyboard', dramaId: WS, nodeRef, tab: 'table' } as const
    const hash = `#/dramas/${WS}/storyboard?flow=warehouse+%2F+night&node=door%3F%2B1&tab=table`
    expect(buildHash(route)).toBe(hash)
    expect(parseHash(hash)).toEqual(route)
  })

  test('returns to the same flow and node in the script workspace', () => {
    location.hash = `#/dramas/${WS}/storyboard?flow=warehouse&node=door`
    const { result } = renderHook(() => useHashRoute())
    const route = result.current.route
    const nodeRef = route.name === 'storyboard' ? route.nodeRef : undefined
    if (!nodeRef) throw new Error('Expected a node storyboard route')
    act(() => result.current.navigate({ name: 'script', nodeRef }))
    expect(location.hash).toBe(`#/dramas/${WS}/script?flow=warehouse&node=door`)
    expect(parseHash(location.hash)).toEqual({
      name: 'script',
      dramaId: WS,
      nodeRef: { flowId: 'warehouse', nodeId: 'door' },
    })
  })

  test('keeps episode-scoped storyboard links independent of node selection', () => {
    const route = {
      name: 'storyboard',
      dramaId: WS,
      episodeId: 'episode_001',
      tab: 'canvas',
      sceneId: 'scene_001',
    } as const
    expect(buildHash(route)).toBe(`#/dramas/${WS}/storyboard/episode_001/canvas/scene_001`)
    expect(parseHash(`${buildHash(route)}?flow=warehouse&node=door`)).toEqual(route)
  })

  test('ignores incomplete node references and preserves script scene links', () => {
    expect(parseHash(`#/dramas/${WS}/storyboard?node=door`)).toEqual({
      name: 'storyboard', dramaId: WS, tab: 'board',
    })
    expect(parseHash(`#/dramas/${WS}/script?node=door&scene=scene_001&view=paged`)).toEqual({
      name: 'script', dramaId: WS, sceneId: 'scene_001', view: 'paged',
    })
  })
})

test.each(['outline', 'script', 'storyboard'] as const)('%s links can identify a flow without a node', (name) => {
  const route = { name, dramaId: WS, flowId: 'warehouse / night' }
  const hash = `#/dramas/${WS}/${name}?flow=warehouse+%2F+night`
  expect(buildHash(route)).toBe(hash)
  expect(parseHash(hash)).toEqual(name === 'storyboard' ? { ...route, tab: 'board' } : route)
})

describe('stage routes', () => {
  test('stage routes preserve exact public URLs', () => {
    location.hash = '#/stage/scene_123'
    const { result } = renderHook(() => useHashRoute())
    expect(result.current.route).toEqual({ name: 'stageEditor', sceneId: 'scene_123' })
    act(() => result.current.navigate({ name: 'stageDrama', dramaId: 'w1' }))
    expect(location.hash).toBe('#/dramas/w1/stage')
    expect(result.current.route).toEqual({ name: 'stageDrama', dramaId: 'w1' })
    act(() => result.current.navigate({ name: 'stageEditor', sceneId: 'scene_123' }))
    expect(location.hash).toBe('#/stage/scene_123')
    act(() => result.current.navigate({ name: 'stageGlobal' }))
    expect(location.hash).toBe('#/stage')
    expect(result.current.route).toEqual({ name: 'stageGlobal' })
  })

  test('stage drama URLs supply the application drama and decode IDs', () => {
    expect(dramaIdFromHash('#/dramas/drama%20one/stage')).toBe('drama one')
    expect(dramaIdFromHash('#/stage/scene_123')).toBeNull()
    expect(dramaIdFromHash('#/stage')).toBeNull()
  })
})
