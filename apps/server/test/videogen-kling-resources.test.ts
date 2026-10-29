import { describe, expect, test } from 'vitest'
import { createKlingResources } from '../src/videogen/providers/klingResources.js'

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

describe('kling resources (elements / voices)', () => {
  test('createSubject posts the image element payload and returns task_id', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ code: 0, data: { task_id: 'task_el' } }))
    const resources = createKlingResources({ apiKey: 'k', fetchFn })
    const out = await resources.createSubject({
      name: '林萧',
      description: '短发，黑色西装',
      imageUrls: { frontal: 'https://my.host/f.png', refer: ['https://my.host/r1.png', 'https://my.host/r2.png'] },
      voiceId: 'voice_1',
    })
    expect(out).toEqual({ providerTaskId: 'task_el' })
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/v1/general/advanced-custom-elements')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer k')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toEqual({
      element_name: '林萧',
      element_description: '短发，黑色西装',
      reference_type: 'image_refer',
      element_image_list: {
        frontal_image: 'https://my.host/f.png',
        refer_images: [{ image_url: 'https://my.host/r1.png' }, { image_url: 'https://my.host/r2.png' }],
      },
      element_voice_id: 'voice_1',
    })
  })

  test('createSubject supports a video reference', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ code: 0, data: { task_id: 't' } }))
    const resources = createKlingResources({ apiKey: 'k', fetchFn })
    await resources.createSubject({
      name: '林萧',
      description: '视频主体',
      videoUrl: 'https://my.host/ref.mp4',
    })
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.reference_type).toBe('video_refer')
    expect(body.element_video_list).toEqual({ refer_videos: [{ video_url: 'https://my.host/ref.mp4' }] })
    expect(body.element_image_list).toBeUndefined()
  })

  test('checkSubject maps succeed + element_id', async () => {
    const { fetchFn, calls } = fakeFetch(() =>
      okJson({
        code: 0,
        data: {
          task_status: 'succeed',
          task_result: { elements: [{ element_id: 123, element_name: '林萧' }] },
        },
      }),
    )
    const resources = createKlingResources({ apiKey: 'k', fetchFn })
    const out = await resources.checkSubject('task_el')
    expect(out).toEqual({ status: 'succeeded', externalId: '123' })
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/v1/general/advanced-custom-elements/task_el')
  })

  test('checkVoice maps succeed + voice_id', async () => {
    const { fetchFn, calls } = fakeFetch(() =>
      okJson({ code: 0, data: { task_status: 'succeed', task_result: { voices: [{ voice_id: 'voice_9' }] } } }),
    )
    const resources = createKlingResources({ apiKey: 'k', fetchFn })
    const out = await resources.checkVoice('task_v')
    expect(out).toEqual({ status: 'succeeded', externalId: 'voice_9' })
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/v1/general/custom-voices/task_v')
  })

  test('processing and failed statuses are mapped', async () => {
    const processing = createKlingResources({
      apiKey: 'k',
      fetchFn: fakeFetch(() => okJson({ code: 0, data: { task_status: 'processing' } })).fetchFn,
    })
    expect(await processing.checkSubject('t')).toEqual({ status: 'processing' })

    const failed = createKlingResources({
      apiKey: 'k',
      fetchFn: fakeFetch(() =>
        okJson({ code: 0, data: { task_status: 'failed', task_status_msg: 'risk control' } }),
      ).fetchFn,
    })
    expect(await failed.checkSubject('t')).toEqual({ status: 'failed', message: 'risk control' })
  })

  test('createVoice posts voice_url and submit errors carry the provider message', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ code: 0, data: { task_id: 'task_voice' } }))
    const resources = createKlingResources({ apiKey: 'k', fetchFn })
    await resources.createVoice({ name: '林萧音色', audioUrl: 'https://my.host/voice.mp3' })
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/v1/general/custom-voices')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      voice_name: '林萧音色',
      voice_url: 'https://my.host/voice.mp3',
    })

    const failing = createKlingResources({
      apiKey: 'k',
      fetchFn: fakeFetch(() => okJson({ code: 1201, message: 'bad audio' })).fetchFn,
    })
    await expect(
      failing.createVoice({ name: 'x', audioUrl: 'https://my.host/x.mp3' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('bad audio') })
  })
})
