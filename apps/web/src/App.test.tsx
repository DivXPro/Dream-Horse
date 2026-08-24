import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import {
  createMemoryEntityStore,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { App } from './App.js'

vi.mock('./boot.js', () => ({
  bootApp: async () => ({
    session: createWorkspaceSession({ ...seedFeatureFilm(), workspaceId: 'workspace_dreamloom' }),
    entityStore: createMemoryEntityStore(seedFeatureFilmEntities()),
    assetStore: {
      upload: async () => ({ assetId: 'asset_test' }),
      url: (assetId: string) => `/api/assets/${assetId}`,
    },
    persistence: {
      flush: async () => {},
      getStatus: () => ({ state: 'idle' }),
      dispose: () => {},
    },
  }),
}))

beforeEach(() => {
  location.hash = ''
})

test('渲染图标轨道三项并默认进入写作区', async () => {
  render(<App />)
  expect(await screen.findByRole('button', { name: '写作' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^人物/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^场地/ })).toBeInTheDocument()
})

test('点击人物切换到人物区', async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: /^人物/ }))
  expect(await screen.findByTestId('characters-view')).toBeInTheDocument()
  expect(await screen.findByText('林萧')).toBeInTheDocument()
  expect(location.hash).toBe('#/characters')
})
