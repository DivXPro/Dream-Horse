import { describe, expect, test } from 'vitest'
import { createOpenAIImageProvider } from '../src/imagegen/providers/openai.js'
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
    prompt: '一只橘猫',
    mode: 'text_to_image',
    size: { width: 1024, height: 1024 },
    references: [],
    n: 1,
    options: {},
    ...overrides,
  }
}

describe('openai provider', () => {
  test('t2i posts exact JSON to /v1/images/generations', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [{ b64_json: Buffer.from('px').toString('base64') }] }))
    const p = createOpenAIImageProvider({ apiKey: 'k', fetchFn })
    const result = await p.generate(baseRequest({ size: { width: 1000, height: 562 } }))
    expect(result.kind).toBe('completed')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/images/generations')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toMatchObject({
      model: 'gpt-image-2.5-sunburst',
      prompt: '一只橘猫',
      n: 1,
    })
    // v2 arbitrary size: multiples of 16, ratio kept (1000x562 → 1008x560? round)
    expect(body.size).toMatch(/^\d+x\d+$/)
    const [w, h] = String(body.size).split('x').map(Number)
    expect(w! % 16).toBe(0)
    expect(h! % 16).toBe(0)
    expect(w! / h!).toBeCloseTo(1000 / 562, 1)
  })

  test('parses b64_json into bytes', async () => {
    const png = Buffer.from([1, 2, 3, 4])
    const { fetchFn } = fakeFetch(() => okJson({ data: [{ b64_json: png.toString('base64') }] }))
    const p = createOpenAIImageProvider({ apiKey: 'k', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.images[0]!.data).toEqual(png)
      expect(result.images[0]!.mimeType).toBe('image/png')
    }
  })

  test('accepts a relay base URL that already ends in /v1', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [{ b64_json: 'cHg=' }] }))
    const p = createOpenAIImageProvider({ apiKey: 'k', baseUrl: 'https://relay.example.com/v1', fetchFn })
    await p.generate(baseRequest())
    expect(calls[0]!.url).toBe('https://relay.example.com/v1/images/generations')
  })

  test('downloads URL responses from OpenAI-compatible relays', async () => {
    const png = Buffer.from([9, 8, 7])
    const { fetchFn, calls } = fakeFetch((url) => {
      if (url.endsWith('/images/generations')) {
        return okJson({ data: [{ url: 'https://cdn.example.com/out.png' }] })
      }
      return new Response(new Uint8Array(png), { status: 200, headers: { 'content-type': 'image/png' } })
    })
    const p = createOpenAIImageProvider({ apiKey: 'k', fetchFn })
    const result = await p.generate(baseRequest())
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.openai.com/v1/images/generations',
      'https://cdn.example.com/out.png',
    ])
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.images[0]!.data).toEqual(png)
      expect(result.images[0]!.mimeType).toBe('image/png')
    }
  })

  test('references route to /v1/images/edits as multipart', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [{ b64_json: Buffer.from('e').toString('base64') }] }))
    const p = createOpenAIImageProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        mode: 'image_to_image',
        references: [{ mimeType: 'image/png', data: Buffer.from('ref-bytes') }],
      }),
    )
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/images/edits')
    expect(calls[0]!.init.body).toBeInstanceOf(FormData)
    const form = calls[0]!.init.body as FormData
    expect(form.get('model')).toBe('gpt-image-2.5-sunburst')
    expect(form.get('prompt')).toBe('一只橘猫')
    expect(form.getAll('image[]')).toHaveLength(1)
  })

  test('edit includes the mask part', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [{ b64_json: 'e' }] }))
    const p = createOpenAIImageProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        mode: 'edit',
        references: [{ mimeType: 'image/png', data: Buffer.from('ref') }],
        mask: { mimeType: 'image/png', data: Buffer.from('mask') },
      }),
    )
    const form = calls[0]!.init.body as FormData
    expect(form.get('mask')).toBeInstanceOf(Blob)
  })

  test('1.x models map size to the nearest fixed enum', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [] }))
    const p = createOpenAIImageProvider({ apiKey: 'k', defaultModel: 'gpt-image-1.5', fetchFn })
    await p.generate(baseRequest({ size: { width: 1500, height: 900 } }))
    expect(JSON.parse(String(calls[0]!.init.body)).size).toBe('1536x1024')
  })

  test('rejects unsupported negativePrompt and seed', async () => {
    const { fetchFn } = fakeFetch(() => okJson({}))
    const p = createOpenAIImageProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest({ negativePrompt: 'blurry' }))).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    await expect(p.generate(baseRequest({ seed: 42 }))).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  })

  test('provider 4xx becomes PROVIDER_ERROR', async () => {
    const { fetchFn } = fakeFetch(
      () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }),
    )
    const p = createOpenAIImageProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest())).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('bad key') })
  })

  test('n is clamped to 10', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: [] }))
    const p = createOpenAIImageProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ n: 50 }))
    expect(JSON.parse(String(calls[0]!.init.body)).n).toBe(10)
  })
})
