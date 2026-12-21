import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createFilmPlayer, type FilmManifestV1 } from '@dreamloom/wrangler'
import type { FilmPlayerView, FilmPlayerViewState } from '@dreamloom/wrangler-player'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRuntimeContext, type AppRuntime } from '../runtime.js'
import { InteractivePlayPanel, InteractivePlayStage } from './InteractivePlayPanel.js'

const app = {
  assetStore: { url: (assetId: string) => `/assets/${assetId}` },
} as AppRuntime

const door = { flowId: 'warehouse', nodeId: 'door' }
const pier = { ...door, nodeId: 'pier' }
const manifest: FilmManifestV1 = {
  schemaVersion: 1,
  entry: door,
  variables: [{ id: 'key', name: '有钥匙', type: 'boolean', initial: false }],
  flows: [{
    id: door.flowId,
    name: '旧仓库',
    nodes: [
      { id: 'door', name: '旧仓库', media: { kind: 'video', ref: 'warehouse' } },
      { id: 'pier', name: '对岸', ending: '抵达对岸' },
    ],
    edges: [{ id: 'board', label: '登船', kind: 'choice', from: door, to: pier, order: 0 }],
    variables: [{ id: 'visits', name: '回看次数', type: 'integer', initial: 0 }],
  }],
}
const blocksForNode = ({ nodeId }: typeof door) => nodeId === door.nodeId
  ? [{ type: 'action' as const, blockId: 'door-action', text: '门闩摇晃了一下。' }]
  : [{ type: 'action' as const, blockId: 'pier-action', text: '渡轮驶入雾中。' }]

function PlayTest({ film = manifest }: { film?: FilmManifestV1 }) {
  const player = useRef<FilmPlayerView | null>(null)
  const [snapshot, setSnapshot] = useState<FilmPlayerViewState>()
  const view = snapshot?.film
  return (
    <AppRuntimeContext.Provider value={app}>
      <InteractivePlayStage manifest={film} startAt={door} playerRef={player} onState={setSnapshot} visible />
      {view && <InteractivePlayPanel manifest={film} blocksForNode={blocksForNode} view={view}
        pluginIssue={snapshot?.pluginIssue}
        onChoose={(edgeId, visit) => player.current?.choose(edgeId, visit)}
        onRestart={() => player.current?.restart()} />}
    </AppRuntimeContext.Provider>
  )
}

function currentVideo(container: HTMLElement) {
  const video = container.querySelector('video')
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
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('publishes the player’s first snapshot and routes post-clip choices from the sidebar', async () => {
    const { container } = render(<PlayTest />)
    const sidebar = within(screen.getByRole('region', { name: 'Play' }))
    expect(sidebar.getByText('门闩摇晃了一下。')).toBeInTheDocument()
    expect(sidebar.getByText('等待视频播放结束')).toBeInTheDocument()
    const video = currentVideo(container)
    await waitFor(() => expect(video).toHaveAttribute('src', '/assets/warehouse'))
    expect(video.controls).toBe(false)
    expect(screen.queryByRole('button', { name: '登船' })).toBeNull()

    fireEvent.ended(video)
    expect(currentVideo(container)).toBe(video)
    expect(within(screen.getByRole('region', { name: '旧仓库' })).queryByRole('button', { name: '登船' })).toBeNull()
    fireEvent.click(sidebar.getByRole('button', { name: '登船' }))
    expect(sidebar.getByRole('status')).toHaveTextContent('抵达对岸')

    fireEvent.click(sidebar.getByRole('button', { name: '重新开始' }))
    const restarted = currentVideo(container)
    expect(restarted).not.toBe(video)
    await waitFor(() => expect(restarted).toHaveAttribute('src', '/assets/warehouse'))
    fireEvent.ended(video)
    expect(sidebar.queryByRole('button', { name: '登船' })).toBeNull()
  })

  it('reports an unbound video without exposing post-clip choices', () => {
    const film = structuredClone(manifest)
    film.flows[0]!.nodes[0]!.media = { kind: 'video' }
    const { container } = render(<PlayTest film={film} />)
    expect(screen.getByRole('alert')).toHaveTextContent('还没有绑定视频')
    expect(container.querySelector('video')).toBeNull()
    expect(screen.queryByRole('button', { name: '登船' })).toBeNull()
  })

  it('reports that the viewer must finish the interaction after the video ends', async () => {
    const film = structuredClone(manifest)
    film.flows[0]!.nodes[0]!.choiceWindow = { openAtMs: 500, closeAtMs: 1000 }
    const { container } = render(<PlayTest film={film} />)
    const video = currentVideo(container)
    await waitFor(() => expect(video).toHaveAttribute('src', '/assets/warehouse'))
    video.currentTime = 2
    fireEvent.ended(video)

    const sidebar = within(screen.getByRole('region', { name: 'Play' }))
    expect(sidebar.getByText('等待完成互动')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('region', { name: '旧仓库' })).getByRole('button', { name: '登船' }))
    expect(sidebar.getByRole('status')).toHaveTextContent('抵达对岸')
  })

  it('plays a library video from its original drama asset route', async () => {
    const film = structuredClone(manifest)
    film.flows[0]!.nodes[0]!.media = { kind: 'video', ref: 'drama-asset:shared%20drama/library%2Ftake' }
    const { container } = render(<PlayTest film={film} />)

    await waitFor(() => expect(currentVideo(container))
      .toHaveAttribute('src', '/api/dramas/shared%20drama/assets/library%2Ftake'))
  })

  it('exposes a missing catalog entry and keeps the timed choice playable', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ schemaVersion: 1, plugins: [] }))
    vi.stubGlobal('fetch', fetch)
    const film = structuredClone(manifest)
    Object.assign(film.flows[0]!.nodes[0]!, {
      choiceWindow: { openAtMs: 600, closeAtMs: 2000 },
      interactionPlugin: { id: 'incoming-call', version: '1.0.0', config: {} },
    })
    const { container } = render(<PlayTest film={film} />)
    const video = currentVideo(container)
    await waitFor(() => expect(video).toHaveAttribute('src', '/assets/warehouse'))
    const sidebar = within(screen.getByRole('region', { name: 'Play' }))
    await waitFor(() => expect(sidebar.getByRole('alert')).toHaveTextContent('插件目录中没有此版本'))
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('/api/interaction-plugins/catalog.json?id=incoming-call&version=1.0.0'),
      expect.anything(),
    )

    fireEvent.loadedMetadata(video)
    video.currentTime = 1
    fireEvent.timeUpdate(video)
    const stage = within(screen.getByRole('region', { name: '旧仓库' }))
    fireEvent.click(stage.getByRole('button', { name: '登船' }))
    expect(stage.getByRole('status')).toHaveTextContent('已选择 · 登船')
    fireEvent.ended(video)
    expect(sidebar.getByRole('status')).toHaveTextContent('抵达对岸')
  })
})

describe('InteractivePlayPanel', () => {
  it.each(['list', 'subtitle', 'cards'] as const)('presents %s choices for the active visit', (choiceStyle) => {
    const run = createFilmPlayer(manifest)
    const ticket = run.view().pendingMedia!
    run.completeMedia(ticket)
    const styledManifest = structuredClone(manifest)
    styledManifest.flows[0]!.nodes[0]!.choiceStyle = choiceStyle
    const view = run.view()
    const onChoose = vi.fn()
    render(<InteractivePlayPanel manifest={styledManifest} blocksForNode={blocksForNode} view={view}
      onChoose={onChoose} onRestart={vi.fn()} />)
    const group = screen.getByRole('group', { name: '可选行动' })
    expect(group).toHaveAttribute('data-choice-style', choiceStyle)
    fireEvent.click(within(group).getByRole('button', { name: '登船' }))
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('board', view.visitToken)
  })

  it('shows the accumulated script, current variables, and the ending', () => {
    const run = createFilmPlayer(manifest)
    const initialView = run.view()
    run.completeMedia(initialView.pendingMedia!)
    run.choose('board', initialView.visitToken!)
    render(<InteractivePlayPanel manifest={manifest} blocksForNode={blocksForNode} view={run.view()}
      onChoose={vi.fn()} onRestart={vi.fn()} />)
    expect(screen.getByText('门闩摇晃了一下。')).toBeInTheDocument()
    expect(screen.getByText('渡轮驶入雾中。')).toBeInTheDocument()
    expect(screen.getByText('有钥匙')).toBeInTheDocument()
    expect(screen.getByText('回看次数')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('结局 · 抵达对岸')
  })

  it('shows normal playback completion for a node without a named ending', () => {
    const film = structuredClone(manifest)
    delete film.flows[0]!.nodes[1]!.ending
    const run = createFilmPlayer(film)
    run.completeMedia(run.view().pendingMedia!)
    run.choose('board', run.view().visitToken!)
    render(<InteractivePlayPanel manifest={film} blocksForNode={blocksForNode} view={run.view()}
      onChoose={vi.fn()} onRestart={vi.fn()} />)
    expect(screen.getByRole('status')).toHaveTextContent('播放结束')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    ['missingEntry', '请设置一个有效的入口节点。'],
    ['missingTarget', '连线指向一个不存在的节点。'],
    ['noAvailableExit', '当前节点没有可用的出口。'],
    ['automaticStepLimit', '已达到自动继续的步数上限。'],
  ] as const)('explains a %s stop', (code, message) => {
    const view = createFilmPlayer(manifest).view()
    const diagnostic = { code, source: door, target: pier, edgeId: 'edge' }
    render(<InteractivePlayPanel manifest={manifest} blocksForNode={blocksForNode}
      view={{ ...view, pendingMedia: undefined, diagnostic }} onChoose={vi.fn()} onRestart={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent(message)
  })
})
