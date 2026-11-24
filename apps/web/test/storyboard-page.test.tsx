import '@testing-library/jest-dom/vitest'
import { beforeEach, expect, test } from 'vitest'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { StoryboardPage } from '../src/views/StoryboardPage.js'
import { renderWithRuntime } from './helpers.js'

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
})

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

test('tabs are route-driven: clicking a tab writes the storyboard hash', () => {
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('storyboard-view')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('tab', { name: '镜头表' }))
  expect(screen.getByTestId('shot-table')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/table')
  fireEvent.click(screen.getByRole('tab', { name: '分镜板' }))
  expect(screen.getByTestId('storyboard-view')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/board')
})

test('a storyboard hash deep link opens the matching tab', () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/table'
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('shot-table')).toBeInTheDocument()
})

test('clicking a board shot jumps to the canvas focused on that card', async () => {
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  // The board card is a bare thumbnail: any click opens the canvas focused on it.
  fireEvent.click(screen.getByTestId(`shot-card-${shot.id}`))
  expect(await screen.findByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_001')
  const card = screen.getByTestId(`canvas-card-${shot.id}`)
  expect(card).toHaveTextContent('镜头甲')
  expect(card.className).toContain('ring-primary')
})

test('clicking a table row jumps to the canvas highlighting the shot', () => {
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  fireEvent.click(screen.getByRole('tab', { name: '镜头表' }))
  fireEvent.click(screen.getByText('镜头甲'))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByText('镜头甲')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_001')
})

test('clicking 打开 in a scene header jumps to the canvas with that scene', () => {
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  const strip = screen.getByTestId('scene-strip-scene_002')
  fireEvent.click(within(strip).getByRole('button', { name: '打开' }))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  // Canvas toolbar shows the opened scene: order + set + timeOfDay.
  expect(screen.getByText(/2\. 茶馆后门 日/)).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002')
})

test('素描风格默认开启，分镜板和画布共享同一场次的设置', () => {
  renderWithRuntime(<StoryboardPage episodeId="episode_001" />)
  const sceneOne = within(screen.getByTestId('scene-strip-scene_001'))
  const sceneTwo = within(screen.getByTestId('scene-strip-scene_002'))
  const sketchSwitch = (view: ReturnType<typeof within>) => view.getByRole('switch', { name: '素描风格' })
  expect(sketchSwitch(sceneOne)).toBeChecked()
  expect(sketchSwitch(sceneTwo)).toBeChecked()

  fireEvent.click(sketchSwitch(sceneOne))
  expect(sketchSwitch(sceneOne)).not.toBeChecked()
  expect(sketchSwitch(sceneTwo)).toBeChecked()

  fireEvent.click(sceneOne.getByRole('button', { name: '打开' }))
  const canvas = within(screen.getByTestId('storyboard-canvas'))
  expect(sketchSwitch(canvas)).not.toBeChecked()
  fireEvent.click(sketchSwitch(canvas))
  fireEvent.click(screen.getByRole('tab', { name: '分镜板' }))
  expect(sketchSwitch(within(screen.getByTestId('scene-strip-scene_001')))).toBeChecked()
})

test('a canvas deep link opens the canvas with the URL scene', () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002'
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByText(/2\. 茶馆后门 日/)).toBeInTheDocument()
})

test('entering the canvas without a scene auto-selects the first scene', () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/canvas'
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  // The resolved first scene is written back into the URL.
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_001')
  expect(screen.getByText(/1\. 旧货码头 夜/)).toBeInTheDocument()
})

test('the canvas tab restores the last opened scene across tab flips', () => {
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  const strip = screen.getByTestId('scene-strip-scene_002')
  fireEvent.click(within(strip).getByRole('button', { name: '打开' }))
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002')
  // Flip away and back: the canvas reopens the same scene, not the first.
  fireEvent.click(screen.getByRole('tab', { name: '分镜板' }))
  fireEvent.click(screen.getByRole('tab', { name: '画布' }))
  expect(screen.getByText(/2\. 茶馆后门 日/)).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002')
})
