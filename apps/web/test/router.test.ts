import '@testing-library/jest-dom/vitest'
import { beforeEach, expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useHashRoute } from '../src/router.js'

beforeEach(() => {
  location.hash = ''
})

test('a script route is scoped by an explicit workspace ID', () => {
  location.hash = '#/scripts/workspace_abc/episodes/episode_001?view=paged'
  const { result } = renderHook(() => useHashRoute())
  expect(result.current.route).toEqual({
    name: 'script',
    workspaceId: 'workspace_abc',
    episodeId: 'episode_001',
    view: 'paged',
  })
  act(() => result.current.navigate({ name: 'script', episodeId: 'episode_001', view: 'paged' }))
  expect(location.hash).toBe('#/scripts/workspace_abc/episodes/episode_001?view=paged')
})

test('an unscoped script navigation falls back to the all scripts catalog', () => {
  const { result } = renderHook(() => useHashRoute())
  act(() => result.current.navigate({ name: 'script', view: 'paged' }))
  expect(location.hash).toBe('#/scripts')
})

test('an unscoped worldview navigation falls back to the catalog', () => {
  const { result } = renderHook(() => useHashRoute())
  act(() => result.current.navigate({ name: 'worldview' }))
  expect(location.hash).toBe('#/scripts')
})
