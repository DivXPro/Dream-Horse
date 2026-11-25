import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { PropsWithChildren } from 'react'
import { AppRuntimeContext } from '../src/runtime.js'
import { useEntityImageHistory } from '../src/imagegen/useEntityImageHistory.js'
import { createTestRuntime } from './helpers.js'

const currentImages = (item: { imageAssetId: string }) => ({ prop: item.imageAssetId })

test('loads slot versions once per image change, selects via server, and refreshes the entity', async () => {
  const runtime = createTestRuntime()
  const fetchFn = vi.fn<typeof fetch>(async (_url, init) => Response.json(init?.method === 'PUT' ? {} : {
    versions: [
      { entityId: 'prop_001', slot: 'prop', assetId: 'b' },
      { entityId: 'prop_001', slot: 'prop', assetId: 'a' },
    ],
  }))
  runtime.imageGen = { baseUrl: '/api', dramaId: runtime.dramaId, fetchFn }
  const refresh = vi.spyOn(runtime.entityStore, 'refresh')
  const wait = vi.fn(async () => {})
  runtime.entityStore.waitForImageEntityWrites = wait
  const wrapper = ({ children }: PropsWithChildren) => <AppRuntimeContext.Provider value={runtime}>{children}</AppRuntimeContext.Provider>
  const hook = renderHook(({ current }) => useEntityImageHistory('prop', [{ id: 'prop_001', imageAssetId: current }], currentImages),
    { wrapper, initialProps: { current: 'b' } })
  await waitFor(() => expect(hook.result.current.get('prop_001')?.prop?.versions.map(v => v.assetId)).toEqual(['b', 'a']))
  hook.rerender({ current: 'b' })
  expect(fetchFn).toHaveBeenCalledTimes(1)
  await act(async () => { await hook.result.current.get('prop_001')!.prop!.onSelect('a') })
  expect(fetchFn).toHaveBeenCalledWith('/api/dramas/dreamloom/image-gen/entity-image-history', expect.objectContaining({
    method: 'PUT', body: JSON.stringify({ entityId: 'prop_001', slot: 'prop', assetId: 'a' }),
  }))
  expect(wait).toHaveBeenCalledWith('prop', 'prop_001')
  expect(refresh).toHaveBeenCalledWith(['props'])
  hook.rerender({ current: 'a' })
  expect(hook.result.current.get('prop_001')?.prop?.currentAssetId).toBe('a')
})
