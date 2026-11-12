import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { clearDiffRequest, requestDiff, subscribeDiffRequest, useDiffRequest } from './diff-request.js'

afterEach(() => clearDiffRequest())

test('requestDiff notifies every subscriber until it unsubscribes', () => {
  const listener = vi.fn()
  const unsubscribe = subscribeDiffRequest(listener)

  requestDiff('batch_1')
  expect(listener).toHaveBeenCalledTimes(1)

  unsubscribe()
  requestDiff('batch_2')
  expect(listener).toHaveBeenCalledTimes(1)
})

test('useDiffRequest reads the pending batch and follows the store', () => {
  const { result } = renderHook(() => useDiffRequest())
  expect(result.current).toBeNull()

  act(() => requestDiff('batch_1'))
  expect(result.current).toBe('batch_1')

  act(() => clearDiffRequest())
  expect(result.current).toBeNull()
})

test('a consumed batch can be requested again', () => {
  const { result } = renderHook(() => useDiffRequest())

  // 加载并清空后再次点同一张卡:值回到同一个 id 也必须重新通知,
  // 否则第二次点「在剧本中查看」会静默无反应。
  act(() => requestDiff('batch_1'))
  expect(result.current).toBe('batch_1')
  act(() => clearDiffRequest())
  act(() => requestDiff('batch_1'))
  expect(result.current).toBe('batch_1')
})
