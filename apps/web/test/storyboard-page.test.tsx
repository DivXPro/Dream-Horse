import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { StoryboardPage } from '../src/views/StoryboardPage.js'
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

test('defaults to the board; tabs switch to canvas and table', () => {
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('storyboard-view')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '画布' }))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '镜头表' }))
  expect(screen.getByTestId('shot-table')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '分镜板' }))
  expect(screen.getByTestId('storyboard-view')).toBeInTheDocument()
})

test('clicking a board shot jumps to the canvas with that scene', () => {
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  fireEvent.click(screen.getByTestId('shot-card-open'))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByText('镜头甲')).toBeInTheDocument()
})

test('clicking a table row jumps to the canvas highlighting the shot', () => {
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  fireEvent.click(screen.getByRole('button', { name: '镜头表' }))
  fireEvent.click(screen.getByText('镜头甲'))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByText('镜头甲')).toBeInTheDocument()
})

test('clicking 打开 in a scene header jumps to the canvas with that scene', () => {
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  const strip = screen.getByTestId('scene-strip-scene_002')
  fireEvent.click(within(strip).getByRole('button', { name: '打开' }))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  // Canvas toolbar shows the opened scene: order + location + timeOfDay.
  expect(screen.getByText(/2\. 茶馆后门 日/)).toBeInTheDocument()
})
