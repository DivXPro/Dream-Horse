import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createFilmPlayer, parseFilmManifest } from '@dreamloom/wrangler'
import type { FilmPlayerViewOptions, FilmPlayerViewState } from '@dreamloom/wrangler-player'
import { afterEach, describe, expect, it, vi } from 'vitest'
import catalogData from '../../interaction-assets/catalog.json'
import phoneSample from '../../interaction-assets/samples/phone.json'
import { InteractionWorkshopView } from './InteractionWorkshopView.js'

const controls = vi.hoisted(() => ({
  mount: vi.fn<(options: FilmPlayerViewOptions) => void>(),
  dispose: vi.fn(),
  listeners: new Set<(state: FilmPlayerViewState) => void>(),
}))

vi.mock('@dreamloom/wrangler-player', async (importOriginal) => ({
  ...await importOriginal<typeof import('@dreamloom/wrangler-player')>(),
  createFilmPlayerView(options: FilmPlayerViewOptions) {
    controls.mount(options)
    return {
      start() {},
      restart() {},
      subscribe(listener: (state: FilmPlayerViewState) => void) {
        controls.listeners.add(listener)
        return () => controls.listeners.delete(listener)
      },
      dispose: controls.dispose,
    }
  },
}))

const ref = { id: 'incoming-call-3d', version: '1.1.0' }
const registry = '/api/interaction-plugins'
const phone = `${registry}/plugins/incoming-call-3d/1.1.0`
const components = catalogData.plugins.flatMap((plugin) => {
  if (!plugin.authoring) return []
  const root = `${registry}/plugins/${plugin.id}/${plugin.version}`
  const { preview } = plugin.authoring
  const media = Object.entries<string | undefined>(preview.media)
  return [{
    ...plugin,
    moduleUrl: `${root}/plugin.mjs`,
    authoring: {
      ...plugin.authoring,
      preview: {
        ...preview,
        manifestUrl: `${root}/${preview.manifestUrl.slice(2)}`,
        media: Object.fromEntries(media.flatMap(([id, url]) => url === undefined ? [] : [[id, `${root}/${url.slice(2)}`]])),
      },
    },
  }]
})

function stubCatalog() {
  const fetch = vi.fn(async (input: string | URL) => {
    const path = new URL(input, window.location.href).pathname
    if (path === `${registry}/catalog.json`) return Response.json({ schemaVersion: 1, plugins: components })
    if (path.endsWith('/install')) return new Response(null, { status: 204 })
    if (path.endsWith('/phone.json')) return Response.json(phoneSample)
    if (path === `${phone}/plugin.mjs`) return new Response('<script>throw Error("source must stay text")</script>')
    throw new Error(`Unexpected request: ${path}`)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

function emitFilm(film: NonNullable<FilmPlayerViewState['film']>, override: Partial<FilmPlayerViewState> = {}) {
  act(() => {
    for (const listener of controls.listeners) {
      listener({
        film, mediaStatus: 'ready', paused: false, mediaTimeMs: 600, durationMs: 6000,
        pluginIssue: undefined, ...override,
      })
    }
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('InteractionWorkshopView', () => {
  it('lists described versions and opens read-only source without instantiating playback', async () => {
    const fetch = stubCatalog()
    const onOpen = vi.fn()
    const onBack = vi.fn()
    const user = userEvent.setup()
    const { rerender, container } = render(<InteractionWorkshopView onOpen={onOpen} onBack={onBack} />)

    await user.click(await screen.findByRole('button', { name: /3D 来电.*1\.1\.0/ }))
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(ref)
    expect(screen.queryByText('1.0.0')).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)

    rerender(<InteractionWorkshopView component={ref} onOpen={onOpen} onBack={onBack} />)
    expect(await screen.findByRole('textbox', { name: '来电人' })).toHaveValue('林遥')
    expect(fetch).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('tab', { name: '代码' }))
    expect(await screen.findByText(/source must stay text/)).toBeInTheDocument()
    expect(container.querySelector('script')).toBeNull()
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`${phone}/plugin.mjs`), expect.anything())
    expect(controls.mount).not.toHaveBeenCalled()
  })

  it('previews valid draft parameters and reports accepted variables and the actual result route', async () => {
    const fetch = stubCatalog()
    const user = userEvent.setup()
    render(<InteractionWorkshopView component={ref} onOpen={vi.fn()} onBack={vi.fn()} />)

    const name = await screen.findByRole('textbox', { name: '来电人' })
    fireEvent.change(name, { target: { value: '' } })
    expect(screen.getByRole('button', { name: '开始预演' })).toBeDisabled()
    fireEvent.change(name, { target: { value: '顾宁' } })
    await user.click(screen.getByRole('button', { name: '开始预演' }))
    await waitFor(() => expect(controls.mount).toHaveBeenCalledTimes(1))
    const options = controls.mount.mock.calls[0]![0]
    expect(options.manifest.flows[0]?.nodes[0]?.interactionPlugin).toMatchObject({
      ...ref, config: { callerName: '顾宁', avatarText: '遥' },
      slotBindings: { answer: 'answer-call', decline: 'decline-call' },
    })
    expect(await options.resolveMedia('call-clip', { signal: new AbortController().signal }))
      .toContain(`${phone}/samples/phone.webm`)
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`${phone}/install`), expect.objectContaining({ method: 'POST' }))
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/samples\/phone\.json$/), expect.anything())

    const film = createFilmPlayer(parseFilmManifest(options.manifest))
    const ticket = film.view().pendingMedia!
    emitFilm(film.view())
    expect(film.chooseMedia('answer-call', ticket, 800)).toBe(true)
    film.openFollowUp(ticket)
    expect(film.dispatch({ type: 'respond', optionId: 'go-to-parking' }, ticket, 800).accepted).toBe(true)
    emitFilm(film.view(), { paused: true, settling: true })

    const report = screen.getByRole('region', { name: '预演记录' })
    expect(within(report).getByText('我去停车场', { exact: true })).toBeInTheDocument()
    expect(within(report).getByText('0 → 1')).toBeInTheDocument()
    expect(within(report).queryByText('停车场', { exact: true })).toBeNull()

    film.completeMedia(ticket)
    emitFilm(film.view(), { paused: true })
    expect(within(report).getByText('我去停车场 → 停车场')).toBeInTheDocument()
    expect(within(report).getByText('0 → 1')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: '参数' }))
    expect(screen.getByRole('textbox', { name: '来电人' })).toHaveValue('顾宁')
    expect(controls.dispose).toHaveBeenCalledTimes(1)
  })

  it('retries a failed catalog request and identifies removed versions', async () => {
    const fetch = stubCatalog()
    fetch.mockResolvedValueOnce(new Response('', { status: 503 }))
    const user = userEvent.setup()
    render(<InteractionWorkshopView component={{ ...ref, version: '3.0.0' }} onOpen={vi.fn()} onBack={vi.fn()} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取组件目录')
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('组件版本不可用')
    expect(controls.mount).not.toHaveBeenCalled()
  })

  it('discovers a new remote plugin on refresh and installs it before preview', async () => {
    const source = components.find(({ id }) => id === 'card-box')!
    const remote = { ...source, id: 'registry-demo', authoring: { ...source.authoring, name: '同步验收组件' } }
    const fetch = stubCatalog()
    const original = fetch.getMockImplementation()!
    fetch.mockImplementation(async (input) => {
      const url = new URL(input, window.location.href)
      if (url.pathname === '/api/interaction-plugins/catalog.json' && url.searchParams.get('refresh') === '1') {
        return Response.json({ schemaVersion: 1, plugins: [...components, remote] })
      }
      if (url.pathname.endsWith('/registry-demo/1.0.0/install')) return new Response(null, { status: 204 })
      return original(input)
    })
    const user = userEvent.setup()
    const props = { onOpen: vi.fn(), onBack: vi.fn() }
    const { rerender } = render(<InteractionWorkshopView {...props} />)

    expect(await screen.findByRole('button', { name: /鎏金花匣/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /同步验收组件/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: '刷新组件' }))
    await user.click(await screen.findByRole('button', { name: /同步验收组件/ }))
    const component = { id: 'registry-demo', version: '1.0.0' }
    expect(props.onOpen).toHaveBeenCalledWith(component)
    rerender(<InteractionWorkshopView component={component} {...props} />)

    expect(await screen.findByRole('textbox', { name: '卡匣名称' })).toHaveValue('鎏金花匣')
    await user.click(screen.getByRole('button', { name: '开始预演' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/registry-demo\/1\.0\.0\/install$/), expect.objectContaining({ method: 'POST' }),
    ))
  })

  it('keeps the cached GitHub catalog when a forced refresh fails', async () => {
    const fetch = stubCatalog()
    const user = userEvent.setup()
    render(<InteractionWorkshopView onOpen={vi.fn()} onBack={vi.fn()} />)

    expect(await screen.findByRole('button', { name: /鎏金花匣/ })).toBeInTheDocument()
    fetch.mockResolvedValueOnce(new Response('', { status: 503 }))
    await user.click(screen.getByRole('button', { name: '刷新组件' }))
    expect(await screen.findByRole('status')).toHaveTextContent('同步')
    expect(screen.getByRole('button', { name: /鎏金花匣/ })).toBeInTheDocument()
    expect(fetch.mock.calls.map(([url]) => new URL(url).pathname))
      .toEqual([`${registry}/catalog.json`, `${registry}/catalog.json`])
  })
})
