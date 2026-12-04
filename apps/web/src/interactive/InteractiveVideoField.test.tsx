import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  createHttpAssetStore, createInitialDramaSession, createMemoryEntityStore, INTERACTIVE_SCRIPT_ID,
} from '@dreamloom/script-core'
import type { InteractiveNode } from '@dreamloom/script-core'
import { getI18n } from '../i18n/index.js'
import { AppRuntimeContext, type AppRuntime } from '../runtime.js'
import { InteractiveVideoField } from './InteractiveVideoField.js'

function setup({ withRolls = true, legacyAssetId, legacyText = false, videoGen }: {
  withRolls?: boolean; legacyAssetId?: string; legacyText?: boolean; videoGen?: AppRuntime['videoGen']
} = {}) {
  const session = createInitialDramaSession({ dramaId: 'ferry', medium: 'interactive', title: 'Ferry' })
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: '仓库', x: 0, y: 0 })
  const other = session.addInteractiveNode(flowId, { name: '码头', x: 200, y: 0 })
  const ref = { flowId, nodeId: node.id }
  const currentNode = () => session.getInteractiveProject()!.flows[0]!.nodes[0]! as InteractiveNode
  if (legacyText) session.updateInteractiveNode(ref, { media: undefined })
  if (legacyAssetId) session.updateInteractiveNode(ref, { media: { kind: 'video', assetId: legacyAssetId } })
  if (withRolls) {
    session.upsertProductionRoll({
      id: 'warehouse_roll', episodeId: INTERACTIVE_SCRIPT_ID, sceneId: node.sceneId, order: 0, createdAt: 0,
      name: '仓库胶卷', videoSelectedAssetId: 'warehouse-video',
      videoNodes: [{ id: 'warehouse_take', name: '仓库夜景', assetId: 'warehouse-video', createdAt: 0 }],
      imageNodes: [{
        id: 'warehouse_image', name: '仓库参考图', prompt: '', imageAssetId: 'warehouse-image', createdAt: 0, updatedAt: 0,
      }],
    })
    session.upsertProductionRoll({
      id: 'dock_roll', episodeId: INTERACTIVE_SCRIPT_ID, sceneId: other.sceneId, order: 0, createdAt: 1,
      name: '码头胶卷',
      videoNodes: [{ id: 'dock_take', name: '渡轮离岸', assetId: 'dock-video', createdAt: 1 }],
    })
  }
  const runtime = {
    dramaId: 'ferry', session, entityStore: createMemoryEntityStore(),
    assetStore: createHttpAssetStore('/api', 'ferry'), videoGen,
  } as AppRuntime

  function InspectorField() {
    const [value, setValue] = useState(currentNode)
    return <InteractiveVideoField node={value} onChange={(media) => {
      session.updateInteractiveNode(ref, { media })
      setValue(currentNode())
    }} />
  }

  const view = render(<AppRuntimeContext.Provider value={runtime}><InspectorField /></AppRuntimeContext.Provider>)
  return { ...view, currentNode, user: userEvent.setup() }
}

function mediaLibraryResponse() {
  return Response.json({ directories: [], entries: [
    { id: 'other-entry', kind: 'video', title: '雨夜素材集', dramaId: 'other-drama', dramaName: '另一个剧目',
      directoryIds: [], members: [{ assetId: 'night-video', role: null }] },
    { id: 'image-entry', kind: 'image', title: '图片', dramaId: 'other-drama', dramaName: '另一个剧目',
      directoryIds: [], members: [{ assetId: 'night-image', role: null }] },
  ] })
}

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  if (getI18n().resolvedLanguage !== 'zh-CN') await getI18n().changeLanguage('zh-CN')
})

describe('InteractiveVideoField', () => {
  test('sets video playback for a legacy text node only after confirming a selection', async () => {
    const { currentNode, user } = setup({ legacyText: true })

    await user.click(screen.getByRole('button', { name: '选择视频' }))
    const dialog = within(screen.getByRole('dialog', { name: '选择视频' }))
    await user.click(dialog.getByRole('button', { name: '仓库夜景' }))
    expect(currentNode().media).toBeUndefined()
    await user.click(dialog.getByRole('button', { name: '使用此视频' }))

    expect(currentNode().media).toEqual({ kind: 'video', selectedVideo: { assetId: 'warehouse-video', title: '仓库夜景' } })
  })

  test('selects an earlier generated production take with no video node or selected asset on its roll', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ previews: [
      { rollId: 'dock_roll', jobId: 'newest', videoAssetId: 'newest-video', createdAt: 2, lastFrameAssetId: null },
      { rollId: 'dock_roll', jobId: 'earlier', videoAssetId: 'earlier-video', createdAt: 1, lastFrameAssetId: null },
    ] }))
    const { currentNode, user } = setup({ videoGen: { baseUrl: '/api', dramaId: 'ferry', fetchFn } })

    expect(fetchFn).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '选择视频' }))
    const dialog = within(screen.getByRole('dialog', { name: '选择视频' }))
    await user.click(await dialog.findByRole('button', { name: '码头胶卷 · V1' }))
    await user.click(dialog.getByRole('button', { name: '使用此视频' }))

    expect(fetchFn).toHaveBeenCalledWith('/api/dramas/ferry/video-gen/roll-previews?include=history', expect.anything())
    expect(currentNode().media?.selectedVideo).toEqual({ assetId: 'earlier-video', title: '码头胶卷 · V1' })
  })

  test('chooses a project take and restores the scene roll when that selection is cleared', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ directories: [], entries: [] })))
    const { container, currentNode, user } = setup({ legacyAssetId: 'legacy-video' })
    expect(screen.getByText('已选定成片')).toBeInTheDocument()
    expect(container.querySelector('video')).toHaveAttribute('src', '/api/dramas/ferry/assets/warehouse-video#t=0.1')
    expect(container.querySelector('video')).not.toHaveAttribute('controls')

    await user.click(screen.getByRole('button', { name: '选择视频' }))
    const dialog = within(screen.getByRole('dialog', { name: '选择视频' }))
    expect(dialog.getByRole('button', { name: '本项目制片' })).toHaveAttribute('aria-current', 'page')
    expect(dialog.queryByRole('button', { name: /仓库参考图/ })).not.toBeInTheDocument()
    const search = dialog.getByRole('searchbox', { name: '搜索视频' })
    await user.type(search, '码头')
    expect(dialog.queryByRole('button', { name: /仓库夜景/ })).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: /渡轮离岸/ }))
    expect(dialog.getByLabelText('视频预览')).toHaveAttribute('controls')
    expect(currentNode().media).toEqual({ kind: 'video', assetId: 'legacy-video' })
    await user.click(dialog.getByRole('button', { name: '媒体集' }))
    expect(await dialog.findByText('媒体集中暂无视频。')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: '使用此视频' })).toBeEnabled()
    await user.click(dialog.getByRole('button', { name: '本项目制片' }))
    expect(dialog.getByRole('button', { name: /渡轮离岸/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(dialog.getByRole('button', { name: '使用此视频' }))

    expect(currentNode().media).toEqual({
      kind: 'video', assetId: 'legacy-video', selectedVideo: { assetId: 'dock-video', title: '渡轮离岸' },
    })
    expect(container.querySelector('video')).toHaveAttribute('src', '/api/dramas/ferry/assets/dock-video#t=0.1')
    expect(container.querySelector('a')).toBeNull()

    await user.click(screen.getByRole('button', { name: '更换视频' }))
    const reopened = within(screen.getByRole('dialog', { name: '选择视频' }))
    expect(reopened.getByRole('button', { name: /渡轮离岸/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(reopened.getByRole('button', { name: '取消' }))

    await user.click(screen.getByRole('button', { name: '恢复自动选片' }))
    expect(currentNode().media).toEqual({ kind: 'video', assetId: 'legacy-video' })
    expect(container.querySelector('video')).toHaveAttribute('src', '/api/dramas/ferry/assets/warehouse-video#t=0.1')
  })

  test('loads a card thumbnail only after that card enters view', async () => {
    const reveal = new Map<Element, () => void>()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private readonly onIntersect: IntersectionObserverCallback) {}
      observe(target: Element) {
        reveal.set(target, () => {
          const entry = { target, isIntersecting: true } as IntersectionObserverEntry
          this.onIntersect([entry], this as unknown as IntersectionObserver)
        })
      }
      disconnect() {}
    })
    const { user } = setup()

    await user.click(screen.getByRole('button', { name: '选择视频' }))
    const dialog = within(screen.getByRole('dialog', { name: '选择视频' }))
    const warehouse = dialog.getByRole('button', { name: /仓库夜景/ })
    const dock = dialog.getByRole('button', { name: /渡轮离岸/ })
    expect(warehouse.querySelector('video')).toBeNull()
    const visible = Array.from(reveal).find(([target]) => warehouse.contains(target))
    expect(visible).toBeDefined()
    act(() => visible![1]())

    expect(warehouse.querySelector('video')).toHaveAttribute('src', '/api/dramas/ferry/assets/warehouse-video#t=0.1')
    expect(warehouse.querySelector('video')).not.toHaveAttribute('controls')
    expect(dock.querySelector('video')).toBeNull()
  })

  test('only offers playable video members from a media-library set and keeps their source drama', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      switch (input.toString()) {
        case '/api/media-library?kind=video': return mediaLibraryResponse()
        default: return new Response(null, { status: 404 })
      }
    })
    vi.stubGlobal('fetch', fetcher)
    const { container, currentNode, user } = setup()

    await user.click(screen.getByRole('button', { name: '选择视频' }))
    expect(fetcher).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '媒体集' }))
    const dialog = within(screen.getByRole('dialog', { name: '选择视频' }))
    const rows = within(await dialog.findByRole('list', { name: '媒体集' })).getAllByRole('listitem')
    expect(rows).toHaveLength(1)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await user.click(within(rows[0]!).getByRole('button', { name: /雨夜素材集/ }))
    await user.click(dialog.getByRole('button', { name: '使用此视频' }))

    expect(currentNode().media?.selectedVideo).toMatchObject({ assetId: 'night-video', dramaId: 'other-drama' })
    expect(container.querySelector('video')).toHaveAttribute('src', '/api/dramas/other-drama/assets/night-video#t=0.1')
  })

  test('retries a failed library request and aborts when the picker closes', async () => {
    let pendingSignal: AbortSignal | null | undefined
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementationOnce((_url, init) => {
        pendingSignal = init?.signal
        return new Promise(() => {})
      })
    vi.stubGlobal('fetch', fetcher)
    const { currentNode, user } = setup({ withRolls: false })

    await user.click(screen.getByRole('button', { name: '选择视频' }))
    await user.click(screen.getByRole('button', { name: '媒体集' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('无法加载媒体集视频')
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(screen.getByRole('status')).toHaveTextContent('正在加载媒体集视频')
    expect(pendingSignal?.aborted).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(pendingSignal?.aborted).toBe(true)
    expect(currentNode().media).toEqual({ kind: 'video' })
  })

  test('previews the legacy fallback with English controls when no production video exists', async () => {
    await act(() => getI18n().changeLanguage('en'))
    const { container } = setup({ withRolls: false, legacyAssetId: 'legacy-video' })
    expect(screen.getByRole('region', { name: 'Video source' })).toHaveTextContent('Legacy video')
    expect(screen.getByRole('button', { name: 'Choose video' })).toBeEnabled()
    expect(container.querySelector('video')).toHaveAttribute('src', '/api/dramas/ferry/assets/legacy-video#t=0.1')
  })
})
