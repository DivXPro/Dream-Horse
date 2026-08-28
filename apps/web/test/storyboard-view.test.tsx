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

test('add shot card creates the shot immediately and enters inline editing', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const strip = await screen.findByTestId('scene-strip-scene_002')
  fireEvent.click(within(strip).getByTestId('add-shot-scene_002'))

  // No drawer: the shot lands in the CRDT at once.
  expect(screen.queryByTestId('shot-edit-drawer')).not.toBeInTheDocument()
  expect(runtime.session.getShotsByScene('scene_002')).toHaveLength(1)

  // The new card is already in description-editing mode; typing + blur commits.
  const editor = within(strip).getByRole('textbox')
  fireEvent.change(editor, { target: { value: '新镜头' } })
  fireEvent.blur(editor)
  await waitFor(() => {
    expect(runtime.session.getShotsByScene('scene_002')[0]!.description).toBe('新镜头')
  })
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

test('delete removes the shot via the settings popover after confirmation', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const a = seedShot(runtime, { sceneId: 'scene_001', order: 0 })
  const strip = await screen.findByTestId('scene-strip-scene_001')
  const card = within(strip).getByTestId(`shot-card-${a.id}`)
  fireEvent.click(within(card).getByRole('button', { name: '镜头设置' }))
  fireEvent.click(await screen.findByRole('button', { name: '删除镜头' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  await waitFor(() => {
    expect(runtime.session.getShotsByScene('scene_001')).toHaveLength(0)
  })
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
