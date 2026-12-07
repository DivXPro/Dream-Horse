import { describe, expect, test } from 'vitest'
import { createGoogleImageProvider } from '../src/imagegen/providers/imagen.js'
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
    prompt: 'a rainy neon alley',
    mode: 'text_to_image',
    size: { width: 1024, height: 1024 },
    references: [],
    n: 1,
    options: {},
    ...overrides,
  }
}

describe('google (nano banana) provider', () => {
  test('posts interactions with response_format aspect_ratio/image_size', async () => {
    const { fetchFn, calls } = fakeFetch(() =>
      okJson({ output_image: { data: Buffer.from('g').toString('base64'), mime_type: 'image/png' } }),
    )
    const p = createGoogleImageProvider({ apiKey: 'gk', fetchFn })
    await p.generate(baseRequest({ size: { width: 1920, height: 1080 } }))
    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['x-goog-api-key']).toBe('gk')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.model).toBe('gemini-nano-banana-2.1')
    expect(body.response_format).toMatchObject({ type: 'image', aspect_ratio: '16:9', image_size: '1K' })
    expect(body.input[0]).toEqual({ type: 'text', text: 'a rainy neon alley' })
  })

  test('sizes ≥2048 request 2K', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output_image: { data: 'e' } }))
    const p = createGoogleImageProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ size: { width: 2048, height: 2048 } }))
    expect(JSON.parse(String(calls[0]!.init.body)).response_format.image_size).toBe('2K')
  })

  test.each([
    ['gemini-3-pro-image', '4K', 14],
    ['gemini-3.1-flash-lite-image', '1K', 1],
  ])('%s maps large requests to its supported image size and exposes its reference limit', async (model, size, maxReferences) => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output_image: { data: 'ZQ==' } }))
    const provider = createGoogleImageProvider({ apiKey: 'k', fetchFn })
    expect(provider.capabilitiesFor?.(model).maxReferences).toBe(maxReferences)
    await provider.generate(baseRequest({ model, size: { width: 4096, height: 2160 } }))
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      model,
      response_format: { image_size: size },
    })
  })

  test('references are sent as image input blocks (base64)', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output_image: { data: 'e' } }))
    const p = createGoogleImageProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({ mode: 'image_to_image', references: [{ mimeType: 'image/png', data: Buffer.from('ref') }] }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.input[1]).toMatchObject({ type: 'image', mime_type: 'image/png' })
  })

  test('parses output_image.data into bytes', async () => {
    const bytes = Buffer.from([5, 6, 7, 8])
    const { fetchFn } = fakeFetch(() =>
      okJson({ output_image: { data: bytes.toString('base64'), mime_type: 'image/png' } }),
    )
    const p = createGoogleImageProvider({ apiKey: 'k', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') expect(result.images[0]!.data).toEqual(bytes)
  })

  test('falls back to interleaved step blocks when output_image is absent', async () => {
    const bytes = Buffer.from([1, 1, 1])
    const { fetchFn } = fakeFetch(() =>
      okJson({
        steps: [{ type: 'model_output', content: [{ type: 'image', data: bytes.toString('base64'), mime_type: 'image/png' }] }],
      }),
    )
    const p = createGoogleImageProvider({ apiKey: 'k', fetchFn })
    const result = await p.generate(baseRequest())
    if (result.kind === 'completed') expect(result.images).toHaveLength(1)
  })

  test('mask is rejected with a helpful message', async () => {
    const { fetchFn } = fakeFetch(() => okJson({}))
    const p = createGoogleImageProvider({ apiKey: 'k', fetchFn })
    await expect(
      p.generate(baseRequest({ mask: { mimeType: 'image/png', data: Buffer.from('m') } })),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  })
})
