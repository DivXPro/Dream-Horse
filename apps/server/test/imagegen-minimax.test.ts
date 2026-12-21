import { describe, expect, test } from 'vitest'
import { createMiniMaxProvider } from '../src/imagegen/providers/minimax.js'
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
    prompt: 'a cinematic panda',
    mode: 'text_to_image',
    size: { width: 1024, height: 1024 },
    references: [],
    n: 1,
    options: {},
    ...overrides,
  }
}

describe('minimax provider', () => {
  test('posts the image_generation body with base64 response', async () => {
    const { fetchFn, calls } = fakeFetch(() =>
      okJson({ data: { image_base64: [Buffer.from('m').toString('base64')] } }),
    )
    const p = createMiniMaxProvider({ apiKey: 'mm', fetchFn })
    await p.generate(baseRequest())
    expect(calls[0]!.url).toBe('https://api.minimax.io/v1/image_generation')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toMatchObject({
      model: 'image-01',
      prompt: 'a cinematic panda',
      n: 1,
      response_format: 'base64',
      width: 1024,
      height: 1024,
    })
    expect(body.aspect_ratio).toBeUndefined()
  })

  test('non-8-divisible sizes fall back to aspect_ratio enum', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: { image_base64: [] } }))
    const p = createMiniMaxProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ size: { width: 1000, height: 562 } }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.aspect_ratio).toBe('16:9')
    expect(body.width).toBeUndefined()
  })

  test('seed and prompt_optimizer pass through', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: { image_base64: [] } }))
    const p = createMiniMaxProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ seed: 42, options: { enhancePrompt: true } }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.seed).toBe(42)
    expect(body.prompt_optimizer).toBe(true)
  })

  test('subject_reference carries base64 data URIs', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: { image_base64: [] } }))
    const p = createMiniMaxProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({ references: [{ mimeType: 'image/png', data: Buffer.from('ref') }] }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.subject_reference).toHaveLength(1)
    expect(body.subject_reference[0].type).toBe('character')
    expect(body.subject_reference[0].image_file).toMatch(/^data:image\/png;base64,/)
  })

  test('只声明并发送一张主体参考图(MiniMax 多传会报 image_reference must be one)', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: { image_base64: [] } }))
    const p = createMiniMaxProvider({ apiKey: 'k', fetchFn })
    expect(p.capabilities.maxReferences).toBe(1)
    await p.generate(
      baseRequest({
        references: [
          { mimeType: 'image/png', data: Buffer.from('a') },
          { mimeType: 'image/png', data: Buffer.from('b') },
        ],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.subject_reference).toHaveLength(1)
  })

  test('prompt is truncated to 1500 chars', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ data: { image_base64: [] } }))
    const p = createMiniMaxProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ prompt: 'x'.repeat(2000) }))
    expect(JSON.parse(String(calls[0]!.init.body)).prompt).toHaveLength(1500)
  })

  test('parses image_base64 array into bytes', async () => {
    const bytes = Buffer.from([4, 5, 6])
    const { fetchFn } = fakeFetch(() => okJson({ data: { image_base64: [bytes.toString('base64')] } }))
    const p = createMiniMaxProvider({ apiKey: 'k', fetchFn })
    const result = await p.generate(baseRequest())
    if (result.kind === 'completed') expect(result.images[0]!.data).toEqual(bytes)
  })

  test('business error without data becomes PROVIDER_ERROR', async () => {
    const { fetchFn } = fakeFetch(() =>
      okJson({ base_resp: { status_code: 1004, status_msg: 'invalid api key' } }),
    )
    const p = createMiniMaxProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest())).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('invalid api key') })
  })
})
