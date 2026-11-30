import { describe, expect, test } from 'vitest'
import { createKlingProvider } from '../src/imagegen/providers/kling.js'
import type { ImageGenRequest } from '../src/imagegen/types.js'

type Call = { url: string; init: RequestInit }

function fakeFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: Call[] = []
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    calls.push({ url: u, init: init ?? {} })
    return handler(u, init ?? {})
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

const okJson = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

function baseRequest(overrides: Partial<ImageGenRequest> = {}): ImageGenRequest {
  return {
    prompt: '雨夜码头',
    mode: 'text_to_image',
    size: { width: 1920, height: 1080 },
    references: [],
    n: 1,
    options: {},
    ...overrides,
  }
}

describe('kling official image provider', () => {
  test('submits an official omni-image task with bearer auth', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ code: 0, data: { task_id: 'task_abc' } }))
    const p = createKlingProvider({ apiKey: 'sk-x', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'task_abc' })
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/v1/images/omni-image')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer sk-x')
    expect(headers['x-dashscope-async']).toBeUndefined()
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toMatchObject({
      model_name: 'kling-v3-omni',
      prompt: '雨夜码头',
      resolution: '2k',
      aspect_ratio: '16:9',
      result_type: 'single',
      n: 1,
      watermark_info: { enabled: false },
    })
    expect(body.image_list).toBeUndefined()
  })

  test('prefers reference bytes to a configured asset URL', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ code: 0, data: { task_id: 't' } }))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        references: [{ mimeType: 'image/png', data: Buffer.from('r') }],
        referenceUrls: ['https://my.host/api/dramas/w1/assets/asset_1'],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.image_list).toEqual([{ image: Buffer.from('r').toString('base64') }])
  })

  test('series option maps to result_type/series_amount and drops n', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ code: 0, data: { task_id: 't' } }))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ options: { series: true }, n: 4 }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.result_type).toBe('series')
    expect(body.series_amount).toBe(4)
    expect(body.n).toBeUndefined()
  })

  test('submits a local reference without a public asset URL', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ code: 0, data: { task_id: 't' } }))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    const data = Buffer.from('local reference')
    await expect(
      p.generate(baseRequest({ mode: 'image_to_image', references: [{ mimeType: 'image/png', data }] })),
    ).resolves.toEqual({ kind: 'pending', providerTaskId: 't' })
    expect(JSON.parse(String(calls[0]!.init.body)).image_list).toEqual([{ image: data.toString('base64') }])
  })

  test('preserves explicit URL-only reference requests', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ code: 0, data: { task_id: 't' } }))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    const url = 'https://my.host/reference.png'
    await p.generate(baseRequest({ mode: 'image_to_image', referenceUrls: [url] }))
    expect(JSON.parse(String(calls[0]!.init.body)).image_list).toEqual([{ image: url }])
  })

  test('checkTask keeps processing status pending', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ code: 0, data: { task_status: 'processing' } }))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask!('task_abc')
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'task_abc' })
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/v1/images/omni-image/task_abc')
  })

  test('checkTask downloads images and series images on succeed', async () => {
    const img = Buffer.from([1, 2, 3])
    const { fetchFn } = fakeFetch((url) => {
      if (url.includes('/v1/images/omni-image/')) {
        return okJson({
          code: 0,
          data: {
            task_status: 'succeed',
            task_result: {
              images: [{ index: 0, url: 'https://results.example/a.png' }],
              series_images: [{ index: 1, url: 'https://results.example/b.png' }],
            },
          },
        })
      }
      return new Response(new Uint8Array(img), { status: 200, headers: { 'content-type': 'image/png' } })
    })
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask!('task_abc')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.images).toHaveLength(2)
      expect(result.images[0]!.data).toEqual(img)
      expect(result.images[0]!.mimeType).toBe('image/png')
    }
  })

  test('checkTask throws PROVIDER_ERROR on failed', async () => {
    const { fetchFn } = fakeFetch(() =>
      okJson({ code: 0, data: { task_status: 'failed', task_status_msg: 'content blocked' } }),
    )
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    await expect(p.checkTask!('t')).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('content blocked'),
    })
  })

  test('submit non-zero code is a provider error', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ code: 1201, message: 'invalid key' }))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest())).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('invalid key'),
    })
  })
})
