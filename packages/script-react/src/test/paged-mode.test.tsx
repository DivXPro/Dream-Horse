import '@testing-library/jest-dom/vitest'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/script-core'
import { ScriptEditor } from '../index.js'

describe('ScriptEditor paged prop', () => {
  it('adds the paged class and enables the pagination extension', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    render(
      <ScriptEditor session={session} episodeId="episode_001" format="hollywood" paged />,
    )
    const root = await screen.findByTestId('dl-script-editor')
    expect(root).toHaveClass('dl-script-paged')
  })

  it('stays unpaged by default', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    render(<ScriptEditor session={session} episodeId="episode_001" format="hollywood" />)
    const root = await screen.findByTestId('dl-script-editor')
    expect(root).not.toHaveClass('dl-script-paged')
  })

  it('flips the paged class when the paged prop toggles on rerender', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const { rerender } = render(
      <ScriptEditor session={session} episodeId="episode_001" format="hollywood" paged />,
    )
    const root = await screen.findByTestId('dl-script-editor')
    expect(root).toHaveClass('dl-script-paged')
    rerender(<ScriptEditor session={session} episodeId="episode_001" format="hollywood" />)
    expect(root).not.toHaveClass('dl-script-paged')
    rerender(<ScriptEditor session={session} episodeId="episode_001" format="hollywood" paged />)
    expect(root).toHaveClass('dl-script-paged')
  })
})
