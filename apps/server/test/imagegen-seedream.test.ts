import { describe, expect, test } from 'vitest'
import { createSeedreamProvider } from '../src/imagegen/providers/seedream.js'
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
    prompt: '海边日落',
    mode: 'text_to_image',
    size: { width: 1024, height: 1024 },
    references: [],
    n: 1,
    options: {},
    ...overrides,
  }
}

describe('seedream provider', () => {
  test('posts the OpenAI-compatible JSON body to the ark endpoint', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [{ b64_json: Buffer.from('j').toString('base64') }] }))
    const p = createSeedreamProvider({ apiKey: 'ark-key', fetchFn })
    await p.generate(baseRequest())
    expect(calls[0]!.url).toBe('https://ark.cn-beijing.volces.com/api/v3/images/generations')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer ark-key')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toMatchObject({
      model: 'doubao-seedream-4-0-250828',
      prompt: '海边日落',
      response_format: 'b64_json',
      watermark: false,
    })
  })

  test('maps size to explicit WxH with clamping', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [] }))
    const p = createSeedreamProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ size: { width: 8192, height: 2048 } }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.size).toBe('4096x1024')
  })

  test('references go as base64 data URIs', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [] }))
    const p = createSeedreamProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({ references: [{ mimeType: 'image/png', data: Buffer.from('ref-bytes') }] }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.image).toHaveLength(1)
    expect(body.image[0]).toMatch(/^data:image\/png;base64,/)
  })

  test('watermark option passes through', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [] }))
    const p = createSeedreamProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ options: { watermark: true } }))
    expect(JSON.parse(String(calls[0]!.init.body)).watermark).toBe(true)
  })

  test('parses b64_json as jpeg bytes', async () => {
    const bytes = Buffer.from([9, 8, 7])
    const { fetchFn } = fakeFetch(() => okJson({ data: [{ b64_json: bytes.toString('base64') }] }))
    const p = createSeedreamProvider({ apiKey: 'k', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.images[0]!.data).toEqual(bytes)
      expect(result.images[0]!.mimeType).toBe('image/jpeg')
    }
  })

  test('mask is rejected', async () => {
    const { fetchFn } = fakeFetch(() => okJson({}))
    const p = createSeedreamProvider({ apiKey: 'k', fetchFn })
    await expect(
      p.generate(baseRequest({ mask: { mimeType: 'image/png', data: Buffer.from('m') } })),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  })

  test('provider error becomes PROVIDER_ERROR', async () => {
    const { fetchFn } = fakeFetch(
      () => new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), { status: 429 }),
    )
    const p = createSeedreamProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest())).rejects.toMatchObject({ code: 'PROVIDER_ERROR' })
  })
})
