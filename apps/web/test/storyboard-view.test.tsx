import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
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

  // Scene 003 has no shots: empty hint.
  expect(within(screen.getByTestId('scene-strip-scene_003')).getByText('暂无镜头，点击新增')).toBeInTheDocument()
})

test('add shot opens the drawer for that scene and saves into the CRDT', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const strip = await screen.findByTestId('scene-strip-scene_002')
  fireEvent.click(within(strip).getByRole('button', { name: '新增镜头' }))
  const drawer = await screen.findByTestId('shot-edit-drawer')
  fireEvent.change(within(drawer).getByLabelText('镜头描述'), { target: { value: '新镜头' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存' }))

  await waitFor(() => {
    const shots = runtime.session.getShotsByScene('scene_002')
    expect(shots.some((s) => s.description === '新镜头')).toBe(true)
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

test('delete removes the shot after confirmation', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const a = seedShot(runtime, { sceneId: 'scene_001', order: 0 })
  const strip = await screen.findByTestId('scene-strip-scene_001')
  fireEvent.click(within(strip).getByRole('button', { name: '删除镜头' }))
  fireEvent.click(await screen.findByRole('button', { name: '删除' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  await waitFor(() => {
    expect(runtime.session.getShotsByScene('scene_001')).toHaveLength(0)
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
