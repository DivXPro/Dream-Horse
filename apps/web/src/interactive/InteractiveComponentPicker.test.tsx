import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import catalogData from '../../interaction-assets/catalog.json'
import { InteractiveComponentPicker, InteractiveComponentPreview } from './InteractiveComponentPicker.js'

afterEach(() => vi.unstubAllGlobals())

describe('InteractiveComponentPicker', () => {
  it('offers only standard choice as a built-in and keeps compatible workshop options', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    const onSelect = vi.fn()
    render(<InteractiveComponentPicker allowedTemplates={['choice', 'choice-with-follow-up', 'action', 'unlock', 'draw']}
      onSelect={onSelect} />)

    expect(onSelect).not.toHaveBeenCalled()
    const workshop = await screen.findByRole('button', { name: '3D 来电 · 1.1.0' })
    const cardBox = screen.getByRole('button', { name: '鎏金花匣 · 1.0.0' })
    const drawBox = screen.getByRole('button', { name: '3D 抽牌卡匣 · 1.1.0' })
    const standard = screen.getByRole('button', { name: '标准选择' })
    expect(screen.getAllByRole('button')).toEqual([standard, workshop, cardBox, drawBox])
    fireEvent.click(standard)
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ template: 'choice' })
  })

  it('installs the newest compatible remote version before selecting it', async () => {
    const local = catalogData.plugins.find(({ id }) => id === 'card-box')!
    const newest = { ...local, version: '1.10.0', moduleUrl: '/api/interaction-plugins/plugins/card-box/1.10.0/plugin.mjs' }
    let finishInstall!: (response: Response) => void
    const install = new Promise<Response>((resolve) => { finishInstall = resolve })
    const fetch = vi.fn(async (input: string) => {
      const path = new URL(input, window.location.href).pathname
      if (path.endsWith('/install')) return install
      if (path.startsWith('/api/')) return Response.json({ schemaVersion: 1, plugins: [
        { ...newest, version: '1.9.0' }, newest,
      ] })
      return Response.json(catalogData)
    })
    vi.stubGlobal('fetch', fetch)
    const onSelect = vi.fn()
    render(<InteractiveComponentPicker allowedTemplates={['choice-with-follow-up']} onSelect={onSelect} />)

    fireEvent.click(await screen.findByRole('button', { name: '鎏金花匣 · 1.10.0' }))
    expect(screen.queryByRole('button', { name: '鎏金花匣 · 1.9.0' })).toBeNull()
    expect(await screen.findByRole('status')).toHaveTextContent('正在安装组件')
    expect(onSelect).not.toHaveBeenCalled()
    await act(async () => finishInstall(new Response(null, { status: 204 })))
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      definition: expect.objectContaining({ id: 'card-box', version: '1.10.0' }),
    }))
  })

  it('offers path choice only from the compatible workshop release', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string) =>
      input.endsWith('/install') ? new Response(null, { status: 204 }) : Response.json(catalogData)))
    const onSelect = vi.fn()
    render(<InteractiveComponentPicker allowedTemplates={['path-choice']} onSelect={onSelect} />)

    const card = await screen.findByRole('button', { name: '3D 来电 · 1.2.0' })
    expect(screen.getAllByRole('button')).toEqual([card])
    expect(onSelect).not.toHaveBeenCalled()
    fireEvent.click(card)
    await waitFor(() => expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      template: 'path-choice', definition: expect.objectContaining({
        id: 'incoming-call-3d', version: '1.2.0',
        authoring: expect.objectContaining({ interactionPaths: expect.any(Array) }),
      }),
    }))
  })
})

describe('InteractiveComponentPreview', () => {
  it('shows the pinned release name and labels the top-level scalar config', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    render(<InteractiveComponentPreview template="path-choice" value={{
      id: 'incoming-call-3d', version: '1.2.0', config: { callerName: '顾宁', avatarText: '宁' },
    }} />)

    expect(await screen.findByText('3D 来电')).toBeInTheDocument()
    expect(screen.getByText('1.2.0')).toBeInTheDocument()
    expect(screen.getByText('来电人')).toBeInTheDocument()
    expect(screen.getByText('顾宁')).toBeInTheDocument()
    const image = screen.getByAltText('')
    expect(image).toHaveAttribute('src', expect.stringContaining('/interaction-thumbnails/incoming-call-3d.webp'))
    fireEvent.error(image)
    expect(screen.queryByAltText('')).toBeNull()
  })

  it('summarizes an unavailable release without dumping nested JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalogData)))
    await act(async () => {
      render(<InteractiveComponentPreview template="action" value={{
        id: 'retired', version: '1.0.0', config: { visible: false, count: 0, nested: { value: 'hidden' } },
      }} />)
    })

    expect(screen.getByText('retired')).toBeInTheDocument()
    expect(screen.getByText('否')).toBeInTheDocument()
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(screen.queryByText('nested')).toBeNull()
    expect(screen.queryByAltText('')).toBeNull()
  })
})
