import { expect, test, vi } from 'vitest'
import { waitForImageJob } from './waitForImageJob.js'
import type { ImageGenJobDto } from './api.js'

const job = (status: ImageGenJobDto['status']): ImageGenJobDto => ({
  id: 'job_top',
  dramaId: 'dreamloom',
  provider: 'mock',
  model: null,
  status,
  request: {
    prompt: '俯视布局',
    mode: 'image_to_image',
    size: { width: 1024, height: 1024 },
    targetAssetType: 'location_image',
    referenceAssetIds: ['asset_main'],
    n: 1,
    options: {},
  },
  assetIds: status === 'succeeded' ? ['asset_top'] : null,
  error: status === 'failed' ? { code: 'GENERATION_FAILED', message: '俯视布局失败' } : null,
  createdAt: 1,
  updatedAt: 1,
})

const response = (value: ImageGenJobDto) =>
  new Response(JSON.stringify({ job: value }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

test('waitForImageJob 轮询运行中任务直到成功并返回资产', async () => {
  const fetchFn = vi.fn()
  fetchFn.mockResolvedValueOnce(response(job('running')))
  fetchFn.mockResolvedValueOnce(response(job('succeeded')))

  const result = await waitForImageJob(
    { baseUrl: '/api', dramaId: 'dreamloom', fetchFn: fetchFn as unknown as typeof fetch },
    job('running'),
    0,
  )

  expect(result.status).toBe('succeeded')
  expect(result.assetIds).toEqual(['asset_top'])
  expect(fetchFn).toHaveBeenCalledTimes(2)
  expect(String(fetchFn.mock.calls[0]?.[0])).toContain('/image-gen/jobs/job_top')
})

test('waitForImageJob 在任务失败时抛出服务端错误', async () => {
  await expect(
    waitForImageJob({ baseUrl: '/api', dramaId: 'dreamloom' }, job('failed'), 0),
  ).rejects.toThrow('俯视布局失败')
})
