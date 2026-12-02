import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createFilmPlayer, type FilmManifestV1, type FilmNode } from '@dreamloom/wrangler'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { InteractivePlayPanel, InteractivePlayStage } from './InteractivePlayPanel.js'
import type { InteractivePlayPanelProps, InteractivePlayStageProps } from './InteractivePlayPanel.js'

type InteractivePlayProps = InteractivePlayPanelProps & InteractivePlayStageProps

const app = {
  assetStore: { url: (assetId: string) => `/assets/${assetId}` },
} as AppRuntime

const ref = { flowId: 'warehouse', nodeId: 'door' }
const pier = { ...ref, nodeId: 'pier' }
const node: FilmNode = { id: 'door', name: '旧仓库', media: { kind: 'video', ref: 'warehouse' } }
const manifest: FilmManifestV1 = {
  schemaVersion: 1,
  entry: ref,
  variables: [{ id: 'key', name: '有钥匙', type: 'boolean', initial: false }],
  flows: [{
    id: ref.flowId, name: '旧仓库', nodes: [node, { id: 'pier', name: '对岸' }], edges: [],
    variables: [{ id: 'visits', name: '回看次数', type: 'integer', initial: 0 }],
  }],
}
const initialRun = createFilmPlayer(manifest)
const initialView = initialRun.view()
const visitToken = initialView.visitToken!
const ticket = initialView.pendingMedia!

function playback(): InteractivePlayProps {
  return {
    node,
    manifest,
    blocksForNode: ({ nodeId }) => nodeId === node.id
      ? [{ type: 'action', blockId: 'door-action', text: '门闩摇晃了一下。' }]
      : [{ type: 'action', blockId: 'pier-action', text: '渡轮驶入雾中。' }],
    view: initialRun.view(),
    onChoose: vi.fn(),
    onCompleteMedia: vi.fn(),
    onMediaTime: vi.fn(),
    onChooseMedia: vi.fn(() => true),
    onTriggerAction: vi.fn(() => ({ accepted: true as const })),
    onRestart: vi.fn(),
  }
}

function stage(props: InteractivePlayProps) {
  return <AppRuntimeContext.Provider value={app}><InteractivePlayStage {...props} /></AppRuntimeContext.Provider>
}

function currentVideo(containing: HTMLElement): HTMLVideoElement {
  const video = containing.querySelector('video')
  if (!video) throw new Error('Expected a playable video')
  return video
}

describe('InteractivePlayStage', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('reports completion once and keeps the ended element mounted for the active visit', async () => {
    const props = playback()
    const { container, rerender } = render(stage(props))
    const video = currentVideo(container)
    await waitFor(() => expect(video).toHaveAttribute('src', '/assets/warehouse'))

    fireEvent.ended(video)
    rerender(stage({ ...props, view: { ...props.view, pendingMedia: undefined } }))
    fireEvent.ended(video)

    expect(props.onCompleteMedia).toHaveBeenCalledExactlyOnceWith(ticket)
    expect(currentVideo(container)).toBe(video)
    expect(video).toHaveAttribute('src', '/assets/warehouse')
  })

  it('remounts the same asset for another visit and for another run', async () => {
    const props = playback()
    const { container, rerender } = render(stage(props))
    const first = currentVideo(container)
    const secondView = {
      ...props.view,
      visitToken: { ...visitToken, visit: 2 },
      trail: [...props.view.trail, { ...props.view.trail[0]!, visit: 2 }],
      pendingMedia: { ...ticket, visit: 2 },
    }

    rerender(stage({ ...props, view: secondView }))
    const second = currentVideo(container)
    expect(second).not.toBe(first)
    await waitFor(() => expect(second).toHaveAttribute('src', '/assets/warehouse'))
    fireEvent.ended(first)
    fireEvent.ended(second)

    const restartedRun = Symbol('play')
    const restartedTicket = { ...ticket, visit: 2, runId: restartedRun }
    rerender(stage({ ...props, view: {
      ...secondView, visitToken: { runId: restartedRun, visit: 2 }, pendingMedia: restartedTicket,
    } }))
    const restarted = currentVideo(container)
    expect(restarted).not.toBe(second)
    await waitFor(() => expect(restarted).toHaveAttribute('src', '/assets/warehouse'))
    fireEvent.ended(second)
    fireEvent.ended(restarted)
    expect(vi.mocked(props.onCompleteMedia).mock.calls).toEqual([
      [{ ...ticket, visit: 2 }],
      [restartedTicket],
    ])
  })

  it('offers manual playback when autoplay is blocked', async () => {
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    play.mockRejectedValueOnce(new DOMException('Autoplay is blocked', 'NotAllowedError'))
    const props = playback()
    const { container } = render(stage(props))
    const manualPlay = await screen.findByRole('button', { name: '播放视频' })
    expect(props.onCompleteMedia).not.toHaveBeenCalled()

    fireEvent.click(manualPlay)
    fireEvent.playing(currentVideo(container))
    expect(screen.queryByRole('button', { name: '播放视频' })).toBeNull()
    expect(play).toHaveBeenCalledTimes(2)
  })

  it('offers a clean retry on a media error without completing the visit', async () => {
    const props = playback()
    const { container } = render(stage(props))
    const failed = currentVideo(container)
    await waitFor(() => expect(failed).toHaveAttribute('src', '/assets/warehouse'))
    fireEvent.error(failed)
    fireEvent.ended(failed)
    expect(props.onCompleteMedia).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('无法播放')

    fireEvent.click(screen.getByRole('button', { name: '重试播放' }))
    const retried = currentVideo(container)
    expect(retried).not.toBe(failed)
    await waitFor(() => expect(retried).toHaveAttribute('src', '/assets/warehouse'))
    fireEvent.ended(retried)
    expect(props.onCompleteMedia).toHaveBeenCalledExactlyOnceWith(ticket)
  })

  it('reports a missing video without completing the visit', () => {
    const props = playback()
    const view = {
      ...props.view,
      pendingMedia: { kind: 'video' as const, ref, ...visitToken },
    }
    const { container } = render(stage({ ...props, node: { ...node, media: { kind: 'video' } }, view }))
    expect(screen.getByRole('alert')).toHaveTextContent('还没有绑定视频')
    expect(container.querySelector('video')).toBeNull()
    expect(props.onCompleteMedia).not.toHaveBeenCalled()
  })

  it('ignores a media ticket from another run', () => {
    const props = playback()
    const { container } = render(stage({ ...props, view: {
      ...props.view, visitToken: { ...visitToken, runId: Symbol('play') },
    } }))
    fireEvent.ended(currentVideo(container))
    expect(props.onCompleteMedia).not.toHaveBeenCalled()
  })

  it('reports video time and locks a visible choice without reloading the video', async () => {
    const choice = {
      id: 'take', label: '拿钥匙', kind: 'choice' as const,
      from: ref, to: { ...ref, nodeId: 'hall' }, order: 0,
    }
    const props = {
      ...playback(),
      onMediaTime: vi.fn(),
      onChooseMedia: vi.fn(() => true),
      node: { ...node, choiceWindow: { openAtMs: 1000, closeAtMs: 3000 } },
      view: {
        ...initialView,
        options: [choice],
      },
    }
    const { container, rerender } = render(stage(props))
    const video = currentVideo(container)
    await waitFor(() => expect(video).toHaveAttribute('src', '/assets/warehouse'))
    fireEvent.loadedMetadata(video)
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 1.5 })
    fireEvent.timeUpdate(video)
    expect(props.onMediaTime).toHaveBeenCalledWith(ticket, 1500)
    fireEvent.click(screen.getByRole('button', { name: '拿钥匙' }))
    expect(props.onChooseMedia).toHaveBeenCalledWith('take', ticket, 1500)

    rerender(stage({ ...props, view: { ...props.view, options: [], pendingChoice: choice } }))
    expect(screen.getByText('已选择 · 拿钥匙')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '拿钥匙' })).toBeNull()
    expect(currentVideo(container)).toBe(video)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce()
  })

  it('offers an in-video action without turning it into a branch choice', async () => {
    const action = { id: 'pick-key', label: '拿钥匙', openAtMs: 0, effects: [] }
    const props = {
      ...playback(),
      node: { ...node, action },
      view: { ...initialView, actions: [action] },
    }
    const { container } = render(stage(props))
    const video = currentVideo(container)
    await waitFor(() => expect(video).toHaveAttribute('src', '/assets/warehouse'))
    fireEvent.loadedMetadata(video)
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 0.8 })
    fireEvent.click(screen.getByRole('button', { name: '拿钥匙' }))
    expect(props.onTriggerAction).toHaveBeenCalledWith('pick-key', ticket, 800)
    expect(props.onChooseMedia).not.toHaveBeenCalled()
  })
})

describe('InteractivePlayPanel', () => {
  it.each(['list', 'subtitle', 'cards'] as const)('presents %s choices for the active visit', (choiceStyle) => {
    const props = playback()
    const view = {
      ...props.view,
      pendingMedia: undefined,
      options: [
        { id: 'side-door', label: '走侧门', kind: 'choice' as const, from: ref, to: ref, order: 0 },
        { id: 'desk', label: '检查办公桌', kind: 'choice' as const, from: ref, to: ref, order: 1 },
      ],
    }
    const styledManifest = structuredClone(manifest)
    styledManifest.flows[0]!.nodes[0]!.choiceStyle = choiceStyle
    render(<InteractivePlayPanel {...props} manifest={styledManifest} view={view} />)
    const group = screen.getByRole('group', { name: '可选行动' })
    expect(group).toHaveAttribute('data-choice-style', choiceStyle)
    fireEvent.click(screen.getByRole('button', { name: '走侧门' }))
    expect(props.onChoose).toHaveBeenCalledExactlyOnceWith('side-door', visitToken)
  })

  it('shows the accumulated script, current variables, and the ending', () => {
    const props = playback()
    const view = {
      ...props.view,
      current: pier,
      visitToken: { ...visitToken, visit: 2 },
      trail: [...props.view.trail, { ref: pier, visit: 2 }],
      pendingMedia: undefined,
      globalValues: { key: true },
      flowValues: { visits: 2 },
      ending: '抵达对岸',
    }
    render(<InteractivePlayPanel {...props} view={view} />)
    expect(screen.getByText('门闩摇晃了一下。')).toBeInTheDocument()
    expect(screen.getByText('渡轮驶入雾中。')).toBeInTheDocument()
    expect(screen.getByText('有钥匙')).toBeInTheDocument()
    expect(screen.getByText('回看次数')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('结局')
    fireEvent.click(screen.getByRole('button', { name: '重新开始' }))
    expect(props.onRestart).toHaveBeenCalledOnce()
  })

  it.each([
    ['missingEntry', '请设置一个有效的入口节点。'],
    ['missingTarget', '连线指向一个不存在的节点。'],
    ['noAvailableExit', '当前节点没有可用的出口。'],
    ['automaticStepLimit', '已达到自动继续的步数上限。'],
  ] as const)('explains a %s stop', (code, message) => {
    const props = playback()
    const diagnostic = { code, source: ref, target: ref, edgeId: 'edge' }
    render(<InteractivePlayPanel {...props} view={{ ...props.view, pendingMedia: undefined, diagnostic }} />)
    expect(screen.getByRole('alert')).toHaveTextContent(message)
  })
})
