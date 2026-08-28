import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { act } from '@testing-library/react'
import { createId, createMemoryEntityStore, createWorkspaceSession } from '@dreamloom/script-core'
import type { Shot } from '@dreamloom/script-core'
import { StoryboardView } from '../src/views/StoryboardView.js'
import { AppRuntimeContext } from '../src/runtime.js'
import { renderWithRuntime } from './helpers.js'

const seedShot = (runtime: ReturnType<typeof import('./helpers.js').createTestRuntime>, over: Partial<Shot> & Pick<Shot, 'sceneId' | 'order'>) => {
  const shot: Shot = {
    id: createId('shot'),
    episodeId: 'episode_001',
    description: '',
    createdAt: 0,
    ...over,
  } as Shot
  act(() => runtime.session.upsertShot(shot))
  return shot
}

test('renders scenes vertically with their shots horizontally, derived numbers', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const a = seedShot(runtime, { sceneId: 'scene_001', order: 0, description: '开场' })
  const b = seedShot(runtime, { sceneId: 'scene_001', order: 1 })
  seedShot(runtime, { sceneId: 'scene_002', order: 0 })

  // 3 scenes from the feature-film fixture, each a vertical strip.
  expect(await screen.findByTestId('scene-strip-scene_001')).toBeInTheDocument()
  expect(screen.getByTestId('scene-strip-scene_002')).toBeInTheDocument()
  expect(screen.getByTestId('scene-strip-scene_003')).toBeInTheDocument()

  // Scene 001's two shots are numbered 01-01 / 01-02; scene 002's is 02-01.
  const strip1 = screen.getByTestId('scene-strip-scene_001')
  expect(within(strip1).getByText('SHOT 01-01')).toBeInTheDocument()
  expect(within(strip1).getByText('SHOT 01-02')).toBeInTheDocument()
  expect(within(screen.getByTestId('scene-strip-scene_002')).getByText('SHOT 02-01')).toBeInTheDocument()
  expect(within(strip1).getByText('开场')).toBeInTheDocument()

  // Scene 003 has no shots: empty hint on the add card.
  expect(within(screen.getByTestId('scene-strip-scene_003')).getByText('暂无镜头，点击新增')).toBeInTheDocument()
})

test('scene header block leads the horizontal shot row (Laper column rotated)', async () => {
  const onOpenScene = vi.fn()
  const { runtime } = renderWithRuntime(
    <StoryboardView episodeId="episode_001" onOpenScene={onOpenScene} />,
  )
  seedShot(runtime, { sceneId: 'scene_001', order: 0, description: '开场' })
  const strip = await screen.findByTestId('scene-strip-scene_001')
  const head = within(strip).getByTestId('scene-head-scene_001')

  // Laper-style label grid inside the head block: SCENE / I/E / LOCATION / D/N.
  expect(within(head).getByText('SCENE')).toBeInTheDocument()
  expect(within(head).getByText('01')).toBeInTheDocument()
  expect(within(head).getByText('I/E')).toBeInTheDocument()
  expect(within(head).getByText('内')).toBeInTheDocument()
  expect(within(head).getByText('LOCATION')).toBeInTheDocument()
  expect(within(head).getByText('旧货码头')).toBeInTheDocument()
  expect(within(head).getByText('D/N')).toBeInTheDocument()
  expect(within(head).getByText('夜')).toBeInTheDocument()

  // 打开 jumps to the canvas for the scene; 自动分镜 is a disabled AI placeholder.
  fireEvent.click(within(head).getByRole('button', { name: '打开' }))
  expect(onOpenScene).toHaveBeenCalledWith('scene_001')
  expect(within(head).getByRole('button', { name: '自动分镜' })).toBeDisabled()

  // The head block is the first item of the row — shot cards and the add card
  // follow it, nothing precedes it.
  const shotCard = within(strip).getByText('开场')
  expect(head.compareDocumentPosition(shotCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  const addCard = within(strip).getByTestId('add-shot-scene_001')
  expect(head.compareDocumentPosition(addCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

  // The head zone is integral to the frame — sibling of the scrollable shots
  // area, not a card nested inside it.
  const shotsArea = addCard.parentElement!
  expect(head.parentElement).toBe(shotsArea.parentElement)
  expect(head.parentElement).not.toBe(shotsArea)
})

test('add shot card creates the shot immediately and jumps to it on the canvas', async () => {
  const onOpenShot = vi.fn()
  const { runtime } = renderWithRuntime(
    <StoryboardView episodeId="episode_001" onOpenShot={onOpenShot} />,
  )
  const strip = await screen.findByTestId('scene-strip-scene_002')
  fireEvent.click(within(strip).getByTestId('add-shot-scene_002'))

  // The shot lands in the CRDT at once and the board hands off to the canvas
  // (where the description textarea lives) focused on the new card.
  const shots = runtime.session.getShotsByScene('scene_002')
  expect(shots).toHaveLength(1)
  expect(onOpenShot).toHaveBeenCalledWith('scene_002', shots[0]!.id)
})

test('clicking a shot card opens the canvas focused on that shot', async () => {
  const onOpenShot = vi.fn()
  const { runtime } = renderWithRuntime(
    <StoryboardView episodeId="episode_001" onOpenShot={onOpenShot} />,
  )
  const a = seedShot(runtime, { sceneId: 'scene_001', order: 0, description: '开场' })
  const strip = await screen.findByTestId('scene-strip-scene_001')
  fireEvent.click(within(strip).getByText('开场'))
  expect(onOpenShot).toHaveBeenCalledWith('scene_001', a.id)
})

test('adjacent cards are joined by an order connector', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  seedShot(runtime, { sceneId: 'scene_001', order: 0 })
  seedShot(runtime, { sceneId: 'scene_001', order: 1 })
  seedShot(runtime, { sceneId: 'scene_001', order: 2 })
  seedShot(runtime, { sceneId: 'scene_002', order: 0 })
  const strip = await screen.findByTestId('scene-strip-scene_001')
  // Three shots → two connectors; the trailing add card gets none.
  expect(within(strip).getAllByTestId('shot-connector')).toHaveLength(2)
  expect(within(screen.getByTestId('scene-strip-scene_002')).queryByTestId('shot-connector')).toBeNull()
})

test('move right reorders shots within the scene', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const a = seedShot(runtime, { sceneId: 'scene_001', order: 0 })
  const b = seedShot(runtime, { sceneId: 'scene_001', order: 1 })
  const strip = await screen.findByTestId('scene-strip-scene_001')
  const cardA = within(strip).getByTestId(`shot-card-${a.id}`)
  fireEvent.click(within(cardA).getByRole('button', { name: '右移镜头' }))
  await waitFor(() => {
    expect(runtime.session.getShotsByScene('scene_001').map((s) => s.id)).toEqual([b.id, a.id])
  })
})

test('shows empty hint when episode has no scenes', async () => {
  const session = createWorkspaceSession({
    workspaceId: 'workspace_empty',
    episodes: {
      episode_empty: { episodeId: 'episode_empty', title: '空剧集', blocks: [] },
    },
  })
  const runtime = {
    session,
    entityStore: createMemoryEntityStore({ characters: {}, locations: {}, props: {} }),
    assetStore: {
      upload: async () => ({ assetId: 'asset_test' }),
      url: (assetId: string) => `/api/assets/${assetId}`,
    },
    persistence: {
      flush: async () => {},
      getStatus: () => ({ state: 'idle' }),
      dispose: () => {},
    },
  }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <StoryboardView episodeId="episode_empty" />
    </AppRuntimeContext.Provider>,
  )
  expect(await screen.findByText('当前剧集暂无场次')).toBeInTheDocument()
})
