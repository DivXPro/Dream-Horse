import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, describe, expect, test, vi } from 'vitest'
import type { ReactNode } from 'react'
import { initI18n } from '../i18n/index.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { CharacterVoice } from './CharacterVoice.js'
import type { VideoResourceDto } from '../videogen/resources.js'
import type { CharacterSubjectState, VideoPresetVoiceDto } from '../videogen/resources.js'

vi.mock('./VoiceCaptureDialog.audio.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./VoiceCaptureDialog.audio.js')>(),
  readAudioDuration: vi.fn().mockResolvedValue(10),
}))

beforeAll(async () => {
  await initI18n()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
})

function resource(over: Partial<VideoResourceDto>): VideoResourceDto {
  return {
    id: 'vres_1',
    dramaId: 'ws',
    provider: 'kling-video',
    kind: 'voice',
    name: '林萧音色',
    description: '低沉微哑，适合克制型角色',
    status: 'succeeded',
    externalId: 'voice_1',
    origin: 'custom',
    sampleAssetId: 'asset_audio',
    isDefault: false,
    characterId: 'character_1',
    lookId: null,
    sourceRevision: null,
    attemptCount: 0,
    nextAttemptAt: null,
    sourceAssetIds: ['asset_audio'],
    error: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }
}

function subjectState(over: Partial<CharacterSubjectState> = {}): CharacterSubjectState {
  return {
    state: 'not_registered',
    provider: 'kling-video',
    lookId: null,
    sourceRevision: null,
    resourceId: null,
    externalId: null,
    nextAttemptAt: null,
    error: null,
    ...over,
  }
}

function harness(
  initial: VideoResourceDto[] = [],
  presets: VideoPresetVoiceDto[] = [
    { id: 'voice-preset-1', name: '清亮女声', previewUrl: 'https://cdn.klingai.com/voice.mp3', ownedBy: 'kling' },
  ],
  options: { subject?: CharacterSubjectState } = {},
) {
  const calls: { url: string; method: string; body?: unknown }[] = []
  let rows = [...initial]
  let presetRows = [...presets]
  let subject = options.subject ?? subjectState()
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url: u, method: init?.method ?? 'GET', ...(body !== undefined ? { body } : {}) })
    if (u.includes('/video-gen/subjects/status')) {
      return new Response(JSON.stringify({ status: subject }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (u.includes('/preset-voices?')) {
      return new Response(JSON.stringify({ voices: presetRows }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (u.endsWith('/preset-voices/select') && init?.method === 'POST') {
      presetRows = []
      const created = resource({
        id: 'vres_preset',
        name: body.name,
        description: null,
        origin: 'provider_preset',
        externalId: body.voiceId,
        sampleAssetId: body.previewUrl ? 'asset_cached' : null,
        isDefault: true,
      })
      rows = [
        created,
        ...rows.map((row) => ({ ...row, isDefault: false })),
      ]
      return new Response(JSON.stringify({ resource: created }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (u.includes('/video-gen/resources?') && (init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ resources: rows }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (u.endsWith('/resources/voices') && init?.method === 'POST') {
      const created = resource({
        id: 'vres_custom',
        name: body.name,
        description: body.description,
        status: 'processing',
        externalId: null,
        sampleAssetId: 'asset_uploaded',
      })
      rows = [created, ...rows]
      return new Response(JSON.stringify({ resource: created }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (u.endsWith('/bind') && init?.method === 'POST') {
      const id = u.split('/').at(-2)!
      rows = rows.map((row) => ({ ...row, isDefault: row.id === id }))
      const bound = rows.find((row) => row.id === id)!
      return new Response(JSON.stringify({ resource: bound }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (u.includes('/bind?') && init?.method === 'DELETE') {
      const characterId = new URL(u, 'http://local').searchParams.get('characterId')
      rows = rows.map((row) => row.characterId === characterId
        ? { ...row, isDefault: false }
        : row)
      return new Response(null, { status: 204 })
    }
    if (u.endsWith('/retry') && init?.method === 'POST') {
      subject = subjectState({ state: 'registering', resourceId: 'vres_failed' })
      return new Response(JSON.stringify({ resource: resource({ id: 'vres_failed', kind: 'subject' }) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    throw new Error(`unexpected request: ${u}`)
  }) as unknown as typeof fetch

  const runtime = {
    dramaId: 'ws',
    session: {} as never,
    entityStore: {} as never,
    assetStore: {
      upload: async () => ({ assetId: 'asset_uploaded' }),
      url: (id: string) => `/api/assets/${id}`,
    },
    persistence: { flush: async () => {}, getStatus: () => ({}) as never, dispose: () => {} },
    videoGen: { baseUrl: '/api', dramaId: 'ws', fetchFn },
  } as unknown as AppRuntime

  const wrapper = ({ children }: { children: ReactNode }) => (
    <AppRuntimeContext.Provider value={runtime}>{children}</AppRuntimeContext.Provider>
  )
  return { calls, wrapper }
}

describe('CharacterVoice', () => {
  test('selects a Kling official voice and caches its preview', async () => {
    const { wrapper, calls } = harness()
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })

    await waitFor(() => expect(calls.some((call) => call.url.includes('/preset-voices?'))).toBe(true))
    expect(screen.queryByText('清亮女声')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '音色：尚未选择音色' }))
    fireEvent.click(await screen.findByRole('button', { name: /^清亮女声/ }))

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/preset-voices/select'))).toBe(true))
    expect(calls.find((call) => call.url.endsWith('/preset-voices/select'))!.body).toEqual({
      voiceId: 'voice-preset-1',
      name: '清亮女声',
      previewUrl: 'https://cdn.klingai.com/voice.mp3',
      characterId: 'character_1',
    })
    expect((await screen.findAllByText('官方')).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Seedance/)).not.toBeInTheDocument()
  })

  test('allows selecting a preset without preview', async () => {
    const { wrapper, calls } = harness([], [{ id: 'voice-no-preview', name: '无试听音色' }])
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })
    const trigger = await screen.findByRole('button', { name: '音色：尚未选择音色' })
    await waitFor(() => expect(trigger).toBeEnabled())
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('button', { name: /^无试听音色/ }))

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/preset-voices/select'))).toBe(true))
    expect(calls.find((call) => call.url.endsWith('/preset-voices/select'))!.body).toEqual({
      voiceId: 'voice-no-preview',
      name: '无试听音色',
      characterId: 'character_1',
    })
    expect(screen.queryByText('仅 Kling')).not.toBeInTheDocument()
  })

  test('previews an official voice without selecting it', async () => {
    const { wrapper, calls } = harness()
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })
    const trigger = await screen.findByRole('button', { name: '音色：尚未选择音色' })
    await waitFor(() => expect(trigger).toBeEnabled())
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('button', { name: '试听音色 清亮女声' }))

    await waitFor(() => expect(play).toHaveBeenCalledOnce())
    expect(screen.getByRole('button', { name: '音色：尚未选择音色' })).toBeInTheDocument()
    expect(calls.some((call) => call.url.endsWith('/preset-voices/select'))).toBe(false)
    play.mockRestore()
  })

  test('shows the current voice description and plays its sample without a waveform', async () => {
    const { wrapper } = harness([
      resource({ id: 'vres_current', name: '林萧音色', isDefault: true, sampleAssetId: 'asset_current' }),
    ])
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })

    expect(await screen.findByText('低沉微哑，适合克制型角色')).toBeInTheDocument()
    const player = screen.getByRole('button', { name: '试听音色 林萧音色' })
    fireEvent.click(player)
    await waitFor(() => expect(play).toHaveBeenCalledOnce())
    expect(document.querySelector('audio')).toHaveAttribute('src', '/api/assets/asset_current')
    expect(document.querySelector('[data-slot="voice-note"]')).not.toBeInTheDocument()
    play.mockRestore()
  })

  test('opens the voice library by clicking the field', async () => {
    const { wrapper } = harness([
      resource({ id: 'vres_current', name: '林萧音色', isDefault: true }),
    ])
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })

    fireEvent.click(await screen.findByRole('button', { name: '音色：林萧音色' }))
    expect(await screen.findByRole('tab', { name: /系统内置/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /自定义音色/ })).toBeInTheDocument()
  })

  test('allows clearing the selected voice', async () => {
    const { wrapper, calls } = harness([
      resource({ id: 'vres_current', name: '林萧音色', isDefault: true }),
    ])
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })

    fireEvent.click(await screen.findByRole('button', { name: '音色：林萧音色' }))
    fireEvent.click(await screen.findByRole('button', { name: /不使用音色/ }))

    await waitFor(() => expect(
      calls.some((call) => call.method === 'DELETE' && call.url.includes('/bind?characterId=character_1')),
    ).toBe(true))
    expect(await screen.findByRole('button', { name: '音色：尚未选择音色' })).toBeInTheDocument()
  })

  test('binds an existing custom voice from the custom list', async () => {
    const { wrapper, calls } = harness([
      resource({ id: 'vres_custom', name: '林萧音色', externalId: 'voice_custom' }),
    ])
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })

    fireEvent.click(await screen.findByRole('button', { name: '音色：尚未选择音色' }))
    fireEvent.click(await screen.findByRole('tab', { name: /自定义音色/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^林萧音色/ }))

    await waitFor(() => expect(
      calls.some((call) => call.method === 'POST' && call.url.endsWith('/vres_custom/bind')),
    ).toBe(true))
    expect(calls.find((call) => call.url.endsWith('/vres_custom/bind'))!.body).toEqual({
      characterId: 'character_1',
    })
  })

  test('creates a custom voice from upload with name and description', async () => {
    const { wrapper, calls } = harness()
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })

    fireEvent.click(await screen.findByRole('button', { name: '音色：尚未选择音色' }))
    fireEvent.click(await screen.findByRole('tab', { name: /自定义音色/ }))
    fireEvent.click(await screen.findByRole('button', { name: /添加自定义音色/ }))

    const dialog = await screen.findByTestId('voice-capture-dialog')
    expect(within(dialog).getByRole('button', { name: '保存音色' })).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('音色名称'), {
      target: { value: '林萧旁白' },
    })
    fireEvent.change(within(dialog).getByLabelText('音色描述'), {
      target: { value: '低沉克制，适合成熟角色' },
    })
    fireEvent.click(within(dialog).getByRole('tab', { name: /上传音频/ }))
    fireEvent.change(within(dialog).getByTestId('character-voice-file'), {
      target: { files: [new File(['x'], 'voice.mp3', { type: 'audio/mpeg' })] },
    })

    const save = within(dialog).getByRole('button', { name: '保存音色' })
    await waitFor(() => expect(save).toBeEnabled())
    fireEvent.click(save)

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/resources/voices'))).toBe(true))
    expect(calls.find((call) => call.url.endsWith('/resources/voices'))!.body).toMatchObject({
      provider: 'kling-video',
      name: '林萧旁白',
      description: '低沉克制，适合成熟角色',
      characterId: 'character_1',
      audioAssetId: 'asset_uploaded',
    })
    expect(await screen.findByText('林萧旁白')).toBeInTheDocument()
    expect(screen.getByText('低沉克制，适合成熟角色')).toBeInTheDocument()
  })

  test('shows the derived subject state without a manual create button', async () => {
    const { wrapper } = harness([], undefined, {
      subject: subjectState({ state: 'not_registered' }),
    })
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })
    expect(await screen.findByTestId('character-subject-status')).toHaveTextContent('未注册')
    expect(screen.queryByTestId('create-video-subject')).not.toBeInTheDocument()
    expect(screen.getByText(/按默认造型/)).toBeInTheDocument()
  })

  test('shows registering and polls the derived subject status', async () => {
    const { wrapper, calls } = harness([], undefined, {
      subject: subjectState({ state: 'registering', resourceId: 'vres_q' }),
    })
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })
    expect(await screen.findByTestId('character-subject-status')).toHaveTextContent('注册中')
    expect(calls.some((call) => call.url.includes('/subjects/status'))).toBe(true)
  })

  test('failed subject registration offers a manual retry', async () => {
    const { wrapper, calls } = harness([], undefined, {
      subject: subjectState({
        state: 'failed',
        resourceId: 'vres_failed',
        error: { code: 'PROVIDER_ERROR', message: 'boom' },
      }),
    })
    render(<CharacterVoice characterId="character_1" characterName="林萧" />, { wrapper })
    expect(await screen.findByTestId('character-subject-status')).toHaveTextContent('注册失败')
    fireEvent.click(screen.getByTestId('retry-video-subject'))
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/retry'))).toBe(true))
  })
})
