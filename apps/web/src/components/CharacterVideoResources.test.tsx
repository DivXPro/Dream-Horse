import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import type { ReactNode } from 'react'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { CharacterVideoResources } from './CharacterVideoResources.js'
import type { VideoResourceDto } from '../videogen/resources.js'

function resource(over: Partial<VideoResourceDto>): VideoResourceDto {
  return {
    id: 'vres_1',
    workspaceId: 'ws',
    provider: 'kres',
    kind: 'subject',
    name: '林萧',
    description: null,
    status: 'processing',
    externalId: null,
    characterId: 'character_1',
    sourceAssetIds: ['a1', 'a2'],
    error: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }
}

function harness(
  initial: VideoResourceDto[],
  upload: (file: Blob, type: string) => Promise<{ assetId: string }> = async () => ({ assetId: 'asset_audio' }),
) {
  const calls: { url: string; method: string; body?: unknown }[] = []
  let resources = [...initial]
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url: u, method: init?.method ?? 'GET', ...(body !== undefined ? { body } : {}) })
    if (u.includes('/video-gen/providers')) {
      return new Response(
        JSON.stringify({ providers: [{ id: 'kres', resources: true, capabilities: {} }], defaultProvider: 'kres' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (u.includes('/video-gen/resources?') && (init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ resources }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (u.endsWith('/resources/subjects') && init?.method === 'POST') {
      const created = resource({ id: 'vres_new', name: body.name })
      resources = [created, ...resources]
      return new Response(JSON.stringify({ resource: created }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (u.endsWith('/resources/voices') && init?.method === 'POST') {
      const created = resource({ id: 'vres_voice', kind: 'voice', name: body.name })
      resources = [created, ...resources]
      return new Response(JSON.stringify({ resource: created }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (init?.method === 'DELETE') {
      const id = u.split('/').pop()!
      resources = resources.filter((item) => item.id !== id)
      return new Response(null, { status: 204 })
    }
    throw new Error(`unexpected request: ${u}`)
  }) as unknown as typeof fetch

  const runtime = {
    workspaceId: 'ws',
    session: {} as never,
    entityStore: {} as never,
    assetStore: { upload, url: (id: string) => `/api/assets/${id}` },
    persistence: { flush: async () => {}, getStatus: () => ({}) as never, dispose: () => {} },
    videoGen: { baseUrl: '/api', workspaceId: 'ws', fetchFn },
  } as unknown as AppRuntime

  const wrapper = ({ children }: { children: ReactNode }) => (
    <AppRuntimeContext.Provider value={runtime}>{children}</AppRuntimeContext.Provider>
  )
  return { calls, wrapper }
}

describe('CharacterVideoResources', () => {
  test('disables subject creation without two images', async () => {
    const { wrapper } = harness([])
    render(
      <CharacterVideoResources characterId="character_1" characterName="林萧" avatarAssetId="a1" />,
      { wrapper },
    )
    const button = await screen.findByTestId('create-video-subject')
    expect(button).toBeDisabled()
    expect(screen.getByText(/需要至少 2 张角色图/)).toBeInTheDocument()
  })

  test('creates a subject from avatar + styling and lists the processing row', async () => {
    const { wrapper, calls } = harness([])
    render(
      <CharacterVideoResources
        characterId="character_1"
        characterName="林萧"
        characterDescription="短发，黑色西装"
        avatarAssetId="a1"
        stylingAssetId="a2"
      />,
      { wrapper },
    )
    const button = await screen.findByTestId('create-video-subject')
    expect(button).toBeEnabled()
    fireEvent.click(button)

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/resources/subjects'))).toBe(true))
    const post = calls.find((call) => call.url.endsWith('/resources/subjects'))!
    expect(post.body).toMatchObject({
      provider: 'kres',
      name: '林萧',
      characterId: 'character_1',
      imageAssetIds: ['a1', 'a2'],
    })
    expect(await screen.findByText('生成中…')).toBeInTheDocument()
  })

  test('uploads an audio sample and creates a voice', async () => {
    const uploads: string[] = []
    const { wrapper, calls } = harness([], async (file: Blob, type: string) => {
      uploads.push(type)
      return { assetId: 'asset_audio' }
    })
    render(<CharacterVideoResources characterId="character_1" characterName="林萧" avatarAssetId="a1" />, {
      wrapper,
    })
    const input = await screen.findByTestId('video-voice-file')
    fireEvent.change(input, { target: { files: [new File(['x'], 'voice.mp3', { type: 'audio/mpeg' })] } })

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/resources/voices'))).toBe(true))
    expect(uploads).toEqual(['reference_audio'])
    const post = calls.find((call) => call.url.endsWith('/resources/voices'))!
    expect(post.body).toMatchObject({ characterId: 'character_1', audioAssetId: 'asset_audio' })
  })

  test('lists succeeded resources and deletes them', async () => {
    const { wrapper, calls } = harness([
      resource({ id: 'vres_ok', status: 'succeeded', externalId: 'element_1' }),
    ])
    render(<CharacterVideoResources characterId="character_1" characterName="林萧" avatarAssetId="a1" />, {
      wrapper,
    })
    expect(await screen.findByText('已就绪')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('delete-video-resource-vres_ok'))
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE')).toBe(true))
  })
})
