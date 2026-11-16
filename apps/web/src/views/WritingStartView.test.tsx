import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { createTestRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import { WritingStartView } from './WritingStartView.js'
import { initI18n } from '../i18n/index.js'
import { setWritingEntry } from '../dramas/api.js'

vi.mock('../dramas/api.js', () => ({
  setWritingEntry: vi.fn().mockResolvedValue(undefined),
}))

beforeEach(async () => {
  location.hash = '#/dramas/dreamloom/start'
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
  vi.mocked(setWritingEntry).mockClear()
})

function renderStart(medium: 'film' | 'series') {
  const runtime = { ...createTestRuntime(), medium }
  return render(
    <AppRuntimeContext.Provider value={runtime}>
      <WritingStartView dramaName="暗河" medium={medium} />
    </AppRuntimeContext.Provider>,
  )
}

test('剧集起点提供剧本与分集大纲，直接写剧本进入显式剧本路由', () => {
  renderStart('series')

  expect(screen.getByTestId('start-outline')).toBeInTheDocument()
  expect(screen.queryByTestId('start-blueprint')).not.toBeInTheDocument()

  fireEvent.click(screen.getByTestId('start-script'))
  expect(location.hash).toBe('#/dramas/dreamloom/script')
  expect(setWritingEntry).toHaveBeenCalledWith('dreamloom', 'script')
})

test('剧集起点可以先进分集大纲', () => {
  renderStart('series')

  fireEvent.click(screen.getByTestId('start-outline'))
  expect(location.hash).toBe('#/dramas/dreamloom/outline')
  expect(setWritingEntry).toHaveBeenCalledWith('dreamloom', 'outline')
})

test('电影起点只提供全片蓝图，不出现分集大纲', () => {
  renderStart('film')

  expect(screen.getByTestId('start-blueprint')).toBeInTheDocument()
  expect(screen.queryByTestId('start-outline')).not.toBeInTheDocument()

  fireEvent.click(screen.getByTestId('start-blueprint'))
  expect(location.hash).toBe('#/dramas/dreamloom/blueprint')
  expect(setWritingEntry).toHaveBeenCalledWith('dreamloom', 'blueprint')
})
