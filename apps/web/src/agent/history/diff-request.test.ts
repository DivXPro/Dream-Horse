import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import {
  clearDiffRequest,
  requestDiff,
  requestHideDiff,
  setActiveDiffBatch,
  subscribeDiffRequest,
  useActiveDiffBatch,
  useDiffRequest,
} from './diff-request.js'

afterEach(() => {
  act(() => {
    clearDiffRequest()
    setActiveDiffBatch(null)
  })
})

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
  expect(result.current).toMatchObject({ batchId: 'batch_1', action: 'show' })

  act(() => clearDiffRequest())
  expect(result.current).toBeNull()
})

test('a consumed batch can be requested again', () => {
  const { result } = renderHook(() => useDiffRequest())

  // 加载并清空后再次点同一张卡:值回到同一个 id 也必须重新通知,
  // 否则第二次点「显示变更」会静默无反应。
  act(() => requestDiff('batch_1'))
  expect(result.current).toMatchObject({ batchId: 'batch_1', action: 'show' })
  act(() => clearDiffRequest())
  act(() => requestDiff('batch_1'))
  expect(result.current).toMatchObject({ batchId: 'batch_1', action: 'show' })
})

test('hide only targets the batch the editor is actually showing', () => {
  const { result } = renderHook(() => ({ request: useDiffRequest(), active: useActiveDiffBatch() }))

  act(() => setActiveDiffBatch('batch_1'))
  act(() => requestHideDiff('batch_2'))
  expect(result.current.active).toBe('batch_1')
  expect(result.current.request).toBeNull()

  act(() => requestHideDiff('batch_1'))
  expect(result.current.active).toBeNull()
  expect(result.current.request).toMatchObject({ batchId: 'batch_1', action: 'hide' })
})

test('a late clear cannot erase a newer request', () => {
  const { result } = renderHook(() => useDiffRequest())

  act(() => requestDiff('batch_1'))
  const first = result.current
  act(() => requestDiff('batch_2'))

  act(() => clearDiffRequest(first!))
  expect(result.current).toMatchObject({ batchId: 'batch_2', action: 'show' })
})
