import { describe, expect, test } from 'vitest'
import { HiggsfieldClient } from '../src/higgsfield/client.js'
import { HIGGSFIELD_VIDEO_MODELS } from '../src/higgsfield/models.js'
import { createHiggsfieldVideoProvider } from '../src/videogen/providers/higgsfield.js'
import type { VideoGenRequest } from '../src/videogen/types.js'

function baseRequest(overrides: Partial<VideoGenRequest> = {}): VideoGenRequest {
  return {
    prompt: '海鸥掠过黄昏的海面',
    mode: 'text_to_video',
    aspectRatio: '16:9',
    durationSec: 5,
    resolution: '480p',
    options: {},
    ...overrides,
  }
}

describe('Higgsfield Seedance 2.5 provider', () => {
  test('advertises Draft as a 480p model', () => {
    expect(HIGGSFIELD_VIDEO_MODELS).toContainEqual({
      id: 'seedance-2.5-draft',
      label: 'Seedance 2.5 Draft',
    })
  })

  test('submits Draft through the standard model endpoint with draft:true', async () => {
    const calls: { url: string; body: unknown }[] = []
    const fetchFn = (async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
      return Response.json({ request_id: 'hf-draft', status: 'queued' })
    }) as typeof fetch
    const provider = createHiggsfieldVideoProvider(
      new HiggsfieldClient({ apiKey: 'test-id:test-secret', fetchFn }),
      [],
    )

    expect(provider?.capabilitiesFor?.('seedance-2.5-draft')?.resolutions).toEqual(['480p'])
    await expect(provider!.generate(baseRequest({ model: 'seedance-2.5-draft' })))
      .resolves.toEqual({ kind: 'pending', providerTaskId: 'hf-draft' })
    expect(calls).toEqual([{
      url: 'https://api.higgsfield.ai/bytedance/seedance-2.5/text-to-video',
      body: {
        prompt: '海鸥掠过黄昏的海面',
        duration: 5,
        resolution: '480p',
        draft: true,
        aspect_ratio: '16:9',
      },
    }])
  })
})

describe('Higgsfield MiniMax H3 provider', () => {
  test.each([
    ['minimax-h3-highspeed', 'text-to-video', {}, { aspect_ratio: '16:9' }],
    ['minimax-h3-lite', 'image-to-video', {
      aspectRatio: 'adaptive',
      frameUrls: { last: 'https://assets.example/end.png' },
    }, { aspect_ratio: 'adaptive', end_image_url: 'https://assets.example/end.png' }],
    ['minimax-h3-highspeed', 'reference-to-video', {
      aspectRatio: 'adaptive',
      referenceImageUrls: ['https://assets.example/look.png'],
      referenceVideos: [{ role: 'feature' as const, url: 'https://assets.example/action.mp4' }],
      referenceAudios: [{ url: 'https://assets.example/voice.wav' }],
    }, {
      aspect_ratio: 'adaptive',
      image_urls: ['https://assets.example/look.png'],
      video_urls: ['https://assets.example/action.mp4'],
      audio_urls: ['https://assets.example/voice.wav'],
    }],
    ['minimax-h3-lite', 'reference-to-video', {
      aspectRatio: 'adaptive',
      referenceImageUrls: ['https://assets.example/look.png'],
    }, { aspect_ratio: '16:9', image_urls: ['https://assets.example/look.png'] }],
  ] satisfies [string, string, Partial<VideoGenRequest>, Record<string, unknown>][])('routes %s to %s with its documented payload', async (model, workflow, input, fields) => {
    const calls: { url: string; body: unknown }[] = []
    const fetchFn: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
      return Response.json({ request_id: 'hf-h3', status: 'queued' })
    }
    const provider = createHiggsfieldVideoProvider(
      new HiggsfieldClient({ apiKey: 'test-id:test-secret', fetchFn }), [], model,
    )!

    expect(provider.defaultModel).toBe(model)
    expect(provider.capabilities.resolutions).toEqual(['480p', '768p'])
    await expect(provider.generate(baseRequest({
      model,
      resolution: '768p',
      ...input,
    }))).resolves.toEqual({ kind: 'pending', providerTaskId: 'hf-h3' })
    expect(calls).toEqual([{
      url: `https://api.higgsfield.ai/${model.replace('minimax-', 'minimax/')}/${workflow}`,
      body: { prompt: '海鸥掠过黄昏的海面', duration: 5, resolution: '768P', ...fields },
    }])
  })
})
