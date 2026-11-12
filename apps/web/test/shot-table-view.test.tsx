import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { ShotTableView } from '../src/views/ShotTableView.js'
import { renderWithRuntime } from './helpers.js'

const seedShot = (
  runtime: ReturnType<typeof import('./helpers.js').createTestRuntime>,
  over: Partial<Shot> & Pick<Shot, 'sceneId' | 'order'>,
) => {
  const shot: Shot = {
    id: createId('shot'),
    episodeId: 'episode_001',
    description: '',
    createdAt: 0,
    ...over,
  }
  act(() => {
    runtime.session.upsertShot(shot)
  })
  return shot
}

test('groups shots by scene with counts and columns', () => {
  const { runtime } = renderWithRuntime(
    <ShotTableView episodeId={'episode_001' as never} onLocateShot={() => {}} />,
  )
  seedShot(runtime, {
    sceneId: 'scene_001' as SceneId,
    order: 0,
    framing: '中近景',
    angle: '平视',
    movement: '固定',
    lens: '50mm',
    durationMs: 4000,
    description: '镜头甲',
  })
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 1, description: '镜头乙' })
  expect(screen.getByTestId('shot-table')).toBeInTheDocument()
  expect(screen.getByText(/\(2\)/)).toBeInTheDocument()
  expect(screen.getByText('01-01')).toBeInTheDocument()
  expect(screen.getByText('01-02')).toBeInTheDocument()
  // 直接写进 session 的存量短名(旧数据/未归一化的写入)在展示层折叠到
  // canonical 选项上渲染,不再是孤立的一行原文。
  expect(screen.getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(screen.getByText('4s')).toBeInTheDocument()
  expect(screen.getByText('镜头乙')).toBeInTheDocument()
})

test('shot descriptions resolve mixed mentions and deleted prop snapshots without ids', () => {
  const { runtime } = renderWithRuntime(
    <ShotTableView episodeId={'episode_001' as never} onLocateShot={() => {}} />,
  )
  seedShot(runtime, {
    sceneId: 'scene_001' as SceneId,
    order: 0,
    description: '拿起,走向。',
    mentions: [
      { propId: 'prop_gone' as never, name: '旧怀表', index: 2 },
      { characterId: 'character_001' as never, index: 5 },
    ],
  })
  const description = screen.getByText('拿起旧怀表,走向林萧。')
  expect(description).toBeInTheDocument()
  expect(description).not.toHaveTextContent('prop_gone')
  expect(description).not.toHaveTextContent('character_001')
})

test('clicking a row locates the shot; group header collapses', () => {
  const onLocateShot = vi.fn()
  const { runtime } = renderWithRuntime(
    <ShotTableView episodeId={'episode_001' as never} onLocateShot={onLocateShot} />,
  )
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  fireEvent.click(screen.getByText('镜头甲'))
  expect(onLocateShot).toHaveBeenCalledWith('scene_001', shot.id)
  // 折叠后行消失
  fireEvent.click(screen.getByTestId(`shot-group-${'scene_001'}`))
  expect(screen.queryByText('镜头甲')).not.toBeInTheDocument()
})

test('empty episode shows the no-scenes hint', () => {
  renderWithRuntime(
    <ShotTableView episodeId={'episode_002' as never} onLocateShot={() => {}} />,
  )
  expect(screen.getByText('当前剧集暂无场次')).toBeInTheDocument()
})
