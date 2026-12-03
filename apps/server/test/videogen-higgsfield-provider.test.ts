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
